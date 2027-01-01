/**
 * Proveedor local de Nubes de Puntos LiDAR (.las binario v1.0–v1.4 y .xyz/.csv/.txt).
 * Procesamiento 100% en el navegador con filtro ASPRS Clase 2 (Suelo), filtro de outliers (>3σ),
 * índice espacial en celdas e interpolación IDW (p=2) de huecos.
 * TypeScript puro — CERO imports de React, Leaflet o Three.js.
 */

import { computeBoundingBox, polygonArea } from '../geometry';
import { gpsToLocal, localToGps } from '../projection';
import type { LocalFrame, Point2D } from '../types';
import { formatEpsgLabel, transformPoint } from './crsRegistry';
import { computeElevationMetrics } from './tileMath';
import type { ElevationProvider, ElevationResult, LatLngPoint } from './types';

export type LidarCrsMode =
  | 'auto'
  | 'local-p1'
  | 'EPSG:4326'
  | 'EPSG:9377'
  | 'EPSG:3115'
  | 'EPSG:3116'
  | 'EPSG:32618'
  | 'EPSG:32617'
  | 'EPSG:3857';

export interface ParsedLidarPoint {
  x: number;
  y: number;
  z: number;
  /** Clase ASPRS (ej. 2 = Suelo, 5 = Vegetación alta), null si el archivo no tiene clasificación */
  classification: number | null;
}

export interface LocalLidarFileData {
  fileName: string;
  fileSizeBytes: number;
  format: 'las' | 'text';
  lasVersion?: string;
  totalPointsInFile: number;
  hasClassification: boolean;
  /** Puntos brutos (submuestreados si el archivo superaba límites de RAM) en su CRS original */
  rawPoints: ParsedLidarPoint[];
}

export interface LocalLidarOptions {
  crsMode?: LidarCrsMode;
  groundOnly?: boolean;
  filterOutliers?: boolean;
  onProgress?: (pct: number, stage: string) => void;
  signal?: AbortSignal;
}

export interface LocalLidarMetadata {
  fileName: string;
  fileSizeBytes: number;
  format: 'las' | 'text';
  lasVersion?: string;
  totalPointsRead: number;
  pointsInPlot: number;
  pointsUsed: number;
  densityPtsPerM2: number;
  hasClassification: boolean;
  groundFilterActive: boolean;
  groundFilterFallbackUsed: boolean;
  outlierFilterActive: boolean;
  outliersRemoved: number;
  resolvedCrsLabel: string;
  resolvedCrsCode: string;
}

let cachedLidarData: LocalLidarFileData | null = null;
let cachedLidarMeta: LocalLidarMetadata | null = null;
let cachedLidarOptions: { crsMode: LidarCrsMode; groundOnly: boolean; filterOutliers: boolean } = {
  crsMode: 'auto',
  groundOnly: true,
  filterOutliers: true,
};

export function getActiveLocalLidarData(): LocalLidarFileData | null {
  return cachedLidarData;
}

export function getActiveLocalLidarMetadata(): LocalLidarMetadata | null {
  return cachedLidarMeta;
}

export function clearActiveLocalLidar(): void {
  cachedLidarData = null;
  cachedLidarMeta = null;
}

const yieldToEventLoop = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * Parsea un archivo binario LAS v1.0–v1.4 (formatos de registro 0–10) usando DataView.
 * Detecta archivos .laz comprimidos (extensión o bit de compresión en PDRF >= 128).
 */
export async function parseLasBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  options?: {
    onProgress?: (pct: number, stage: string) => void;
    signal?: AbortSignal;
  },
): Promise<LocalLidarFileData> {
  const { onProgress, signal } = options ?? {};

  if (fileName.toLowerCase().endsWith('.laz')) {
    throw new Error(
      'El archivo está comprimido en formato .laz. Descomprímelo primero a .las sin comprimir o conviértelo a GeoTIFF (.tif) usando CloudCompare, QGIS o PDAL antes de cargarlo en el navegador.',
    );
  }

  if (buffer.byteLength < 227) {
    throw new Error('Archivo LAS demasiado pequeño o cabecera corrupta.');
  }

  const view = new DataView(buffer);
  const sig =
    String.fromCharCode(view.getUint8(0)) +
    String.fromCharCode(view.getUint8(1)) +
    String.fromCharCode(view.getUint8(2)) +
    String.fromCharCode(view.getUint8(3));

  if (sig !== 'LASF') {
    throw new Error('Firma LAS inválida (se esperaba cabecera "LASF").');
  }

  const versionMajor = view.getUint8(24);
  const versionMinor = view.getUint8(25);
  const offsetToPointData = view.getUint32(96, true);
  const rawFormat = view.getUint8(104);

  // Bit 7 (128) o bit 6 (64) activado indica compresión LASzip (.laz)
  if ((rawFormat & 0x80) !== 0 || (rawFormat & 0x40) !== 0) {
    throw new Error(
      'Se detectó compresión LASzip (.laz) dentro del archivo. Descomprímelo previamente a .las o raster .tif (CloudCompare / QGIS / PDAL) para procesarlo en el navegador.',
    );
  }

  const pointFormat = rawFormat & 0x3f;
  if (pointFormat > 10) {
    throw new Error(`Formato de punto LAS (${pointFormat}) no soportado (soportados: 0–10).`);
  }

  const recordLength = view.getUint16(105, true);
  if (recordLength < 20) {
    throw new Error(`Longitud de registro LAS inválida (${recordLength} bytes).`);
  }

  // Número de puntos: legacy uint32 en offset 107; LAS 1.4 usa uint64 en offset 247 si legacy === 0
  let totalPoints = view.getUint32(107, true);
  if (totalPoints === 0 && versionMajor === 1 && versionMinor >= 4 && buffer.byteLength >= 255) {
    const low = view.getUint32(247, true);
    const high = view.getUint32(251, true);
    totalPoints = high * 4294967296 + low;
  }

  const maxRecordsBySize = Math.floor((buffer.byteLength - offsetToPointData) / recordLength);
  const actualCount = Math.min(totalPoints || maxRecordsBySize, maxRecordsBySize);
  if (actualCount <= 0) {
    throw new Error('El archivo LAS no contiene registros de puntos válidos.');
  }

  const scaleX = view.getFloat64(131, true);
  const scaleY = view.getFloat64(139, true);
  const scaleZ = view.getFloat64(147, true);
  const offsetX = view.getFloat64(155, true);
  const offsetY = view.getFloat64(163, true);
  const offsetZ = view.getFloat64(171, true);

  // Offset del byte de clasificación ASPRS según versión de formato:
  // Formatos 0–5: byte 15 (bits 0..4 -> & 0x1F)
  // Formatos 6–10: byte 16 (uint8 completo)
  const classOffset = pointFormat >= 6 ? 16 : 15;
  const classMask = pointFormat >= 6 ? 0xff : 0x1f;
  const canReadClass = recordLength > classOffset;

  // Submuestreo preventivo uniforme si el archivo bruto supera 150.000 puntos para mantener RAM y FPS fluidos
  const stride = actualCount > 150_000 ? Math.max(1, Math.floor(actualCount / 120_000)) : 1;
  const rawPoints: ParsedLidarPoint[] = [];
  let nonZeroClassSeen = false;

  for (let i = 0; i < actualCount; i += stride) {
    if (i % 50_000 === 0 && i > 0) {
      if (signal?.aborted) {
        throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
      }
      onProgress?.(Math.min(75, Math.round((i / actualCount) * 75)), 'Leyendo puntos LAS...');
      await yieldToEventLoop();
    }

    const base = offsetToPointData + i * recordLength;
    const x = view.getInt32(base, true) * scaleX + offsetX;
    const y = view.getInt32(base + 4, true) * scaleY + offsetY;
    const z = view.getInt32(base + 8, true) * scaleZ + offsetZ;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    let cls: number | null = null;
    if (canReadClass) {
      cls = view.getUint8(base + classOffset) & classMask;
      if (cls > 0) nonZeroClassSeen = true;
    }

    rawPoints.push({ x, y, z, classification: cls });
  }

  return {
    fileName,
    fileSizeBytes: buffer.byteLength,
    format: 'las',
    lasVersion: `${versionMajor}.${versionMinor} (PDRF ${pointFormat})`,
    totalPointsInFile: actualCount,
    hasClassification: nonZeroClassSeen,
    rawPoints,
  };
}

/**
 * Parsea texto estructurado `.xyz`, `.csv` o `.txt` con 3 o 4 columnas (`X, Y, Z [, Clase ASPRS]`).
 */
export async function parseTextLidarPoints(
  text: string,
  fileName: string,
  fileSizeBytes: number,
  options?: {
    onProgress?: (pct: number, stage: string) => void;
    signal?: AbortSignal;
  },
): Promise<LocalLidarFileData> {
  const { onProgress, signal } = options ?? {};
  const lines = text.split(/\r?\n/);
  const totalLines = lines.length;
  const stride = totalLines > 150_000 ? Math.max(1, Math.floor(totalLines / 120_000)) : 1;

  // Detectar si la primera línea es encabezado con orden invertido lat,lng
  let swapXYFromHeader = false;
  let startIdx = 0;
  for (let i = 0; i < Math.min(5, totalLines); i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) {
      startIdx = i + 1;
      continue;
    }
    if (/[a-zA-Z]/.test(trimmed)) {
      const cols = trimmed
        .toLowerCase()
        .split(/[,;\t\s]+/)
        .filter(Boolean);
      if (cols[0]?.startsWith('lat') && (cols[1]?.startsWith('lon') || cols[1]?.startsWith('lng'))) {
        swapXYFromHeader = true;
      }
      startIdx = i + 1;
    }
    break;
  }

  const rawPoints: ParsedLidarPoint[] = [];
  let hasClassification = false;
  let totalParsedLines = 0;

  for (let i = startIdx; i < totalLines; i += stride) {
    if (i % 50_000 === 0 && i > startIdx) {
      if (signal?.aborted) {
        throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
      }
      onProgress?.(Math.min(75, Math.round((i / totalLines) * 75)), 'Parseando puntos XYZ/CSV...');
      await yieldToEventLoop();
    }

    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/[,;\t\s]+/).filter(Boolean);
    if (parts.length < 3) continue;

    const c0 = Number(parts[0]);
    const c1 = Number(parts[1]);
    const z = Number(parts[2]);
    if (!Number.isFinite(c0) || !Number.isFinite(c1) || !Number.isFinite(z)) continue;

    const x = swapXYFromHeader ? c1 : c0;
    const y = swapXYFromHeader ? c0 : c1;
    let cls: number | null = null;
    if (parts.length >= 4) {
      const cVal = Number(parts[3]);
      if (Number.isInteger(cVal) && cVal >= 0 && cVal <= 255) {
        cls = cVal;
        hasClassification = true;
      }
    }

    totalParsedLines++;
    rawPoints.push({ x, y, z, classification: cls });
  }

  if (rawPoints.length === 0) {
    throw new Error(
      `No se encontraron puntos 3D válidos (X, Y, Z) en "${fileName}". Verifica que tenga al menos 3 columnas numéricas.`,
    );
  }

  return {
    fileName,
    fileSizeBytes,
    format: 'text',
    totalPointsInFile: stride > 1 ? totalParsedLines * stride : totalParsedLines,
    hasClassification,
    rawPoints,
  };
}

/**
 * Carga desde disco/Blob un archivo LiDAR (`.las`, `.xyz`, `.csv`, `.txt`) y lo deja en caché en memoria.
 */
export async function loadLocalLidarFile(
  file: File,
  options?: { onProgress?: (pct: number, stage: string) => void; signal?: AbortSignal },
): Promise<LocalLidarFileData> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.laz')) {
    throw new Error(
      'El archivo está comprimido en formato .laz. Descomprímelo primero a .las sin comprimir o conviértelo a GeoTIFF (.tif) con CloudCompare, QGIS o PDAL antes de cargarlo en el navegador.',
    );
  }

  options?.onProgress?.(5, 'Abriendo archivo LiDAR...');
  let parsed: LocalLidarFileData;
  if (lower.endsWith('.las')) {
    const buffer = await file.arrayBuffer();
    parsed = await parseLasBuffer(buffer, file.name, options);
  } else {
    const text = await file.text();
    parsed = await parseTextLidarPoints(text, file.name, file.size, options);
  }

  cachedLidarData = parsed;
  cachedLidarOptions = {
    ...cachedLidarOptions,
    groundOnly: parsed.hasClassification,
  };
  return parsed;
}

/**
 * Detecta el CRS más probable para una nube de puntos cuando `crsMode === 'auto'`.
 */
function inferLidarCrs(
  points: ParsedLidarPoint[],
  plotBoundsLocal: { minX: number; maxX: number; minY: number; maxY: number },
): { crsCode: string; swapGeographicLatLng: boolean } {
  const sample = points.slice(0, Math.min(200, points.length));
  let maxAbsX = 0;
  let maxAbsY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of sample) {
    if (Math.abs(p.x) > maxAbsX) maxAbsX = Math.abs(p.x);
    if (Math.abs(p.y) > maxAbsY) maxAbsY = Math.abs(p.y);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  // Coordenadas geográficas en grados (EPSG:4326)
  if (maxAbsX <= 180 && maxAbsY <= 90 && (maxX - minX) < 10 && (maxY - minY) < 10) {
    // Distinguir si viene como local en metros (ej. 0..30m cerca del lote) vs lat/lng
    const overlapsLocal =
      maxX >= plotBoundsLocal.minX - 5 &&
      minX <= plotBoundsLocal.maxX + 5 &&
      maxY >= plotBoundsLocal.minY - 5 &&
      minY <= plotBoundsLocal.maxY + 5 &&
      maxX - minX > 1.5;
    if (overlapsLocal) {
      return { crsCode: 'local-p1', swapGeographicLatLng: false };
    }
    return { crsCode: 'EPSG:4326', swapGeographicLatLng: false };
  }

  // Geográficas invertidas como (lat, lng) donde |lat| <= 90 y |lng| <= 180
  if (maxAbsX <= 90 && maxAbsY <= 180 && maxAbsY > 90) {
    return { crsCode: 'EPSG:4326', swapGeographicLatLng: true };
  }

  // Coordenadas proyectadas grandes: detectar heurísticamente MAGNA-SIRGAS Origen Nacional (EPSG:9377)
  if (minX > 4_000_000 && maxX < 6_000_000 && minY > 1_000_000 && maxY < 3_500_000) {
    return { crsCode: 'EPSG:9377', swapGeographicLatLng: false };
  }
  // MAGNA-SIRGAS antiguas planchas Bogotá/Oeste (~1.000.000)
  if (minX > 500_000 && maxX < 1_600_000 && minY > 500_000 && maxY < 2_000_000) {
    return { crsCode: 'EPSG:3115', swapGeographicLatLng: false };
  }

  // Por defecto UTM 18N (Colombia / drones DJI)
  return { crsCode: 'EPSG:32618', swapGeographicLatLng: false };
}

/**
 * Rasteriza los puntos LiDAR cacheados en memoria sobre una grilla de muestreo `(lat, lng)`
 * usando índice espacial en celdas + IDW (p = 2) para huecos, sin releer el archivo del disco.
 */
export function rasterizeLidarToGrid(
  data: LocalLidarFileData,
  samplePointsLatLng: LatLngPoint[],
  polygonLocal: Point2D[],
  frame: LocalFrame,
  options: LocalLidarOptions = {},
): { result: ElevationResult; metadata: LocalLidarMetadata } {
  const crsMode: LidarCrsMode = options.crsMode ?? 'auto';
  const requestedGroundOnly = options.groundOnly ?? data.hasClassification;
  const filterOutliers = options.filterOutliers ?? true;

  const plotBounds = computeBoundingBox(polygonLocal);
  const plotAreaM2 = Math.max(1, polygonArea(polygonLocal));
  const padM = Math.min(6, Math.max(2, Math.max(plotBounds.width, plotBounds.height) * 0.1));
  const minLocalX = plotBounds.minX - padM;
  const maxLocalX = plotBounds.maxX + padM;
  const minLocalY = plotBounds.minY - padM;
  const maxLocalY = plotBounds.maxY + padM;

  const inferred =
    crsMode === 'auto'
      ? inferLidarCrs(data.rawPoints, plotBounds)
      : { crsCode: crsMode, swapGeographicLatLng: false };

  const resolvedCrsCode = inferred.crsCode;
  const resolvedCrsLabel =
    resolvedCrsCode === 'local-p1'
      ? 'Local en metros desde P1'
      : formatEpsgLabel(Number(resolvedCrsCode.replace('EPSG:', '')) || null);

  // 1. Proyectar y filtrar espacialmente por el bounding box del lote (máx. 80.000 puntos)
  const localPointsInPlot: { x: number; y: number; z: number; cls: number | null }[] = [];

  for (let i = 0; i < data.rawPoints.length; i++) {
    const pt = data.rawPoints[i];
    let lx: number;
    let ly: number;

    if (resolvedCrsCode === 'local-p1') {
      lx = pt.x;
      ly = pt.y;
    } else if (resolvedCrsCode === 'EPSG:4326') {
      const lng = inferred.swapGeographicLatLng ? pt.y : pt.x;
      const lat = inferred.swapGeographicLatLng ? pt.x : pt.y;
      const local = gpsToLocal({ lat, lng }, frame);
      lx = local.x;
      ly = local.y;
    } else {
      const wgs = transformPoint(resolvedCrsCode, 4326, [pt.x, pt.y]);
      if (!wgs) continue;
      const local = gpsToLocal({ lat: wgs[1], lng: wgs[0] }, frame);
      lx = local.x;
      ly = local.y;
    }

    if (lx >= minLocalX && lx <= maxLocalX && ly >= minLocalY && ly <= maxLocalY) {
      localPointsInPlot.push({ x: lx, y: ly, z: pt.z, cls: pt.classification });
    }
  }

  if (localPointsInPlot.length === 0) {
    throw new Error(
      `Ningún punto de "${data.fileName}" cayó dentro del lote actual usando ${resolvedCrsLabel}. Prueba cambiar el CRS (ej. EPSG:9377, UTM 18N o "Local en metros desde P1").`,
    );
  }

  // Submuestreo uniforme si dentro del lote hay > 80.000 puntos
  const boundedPoints =
    localPointsInPlot.length > 80_000
      ? localPointsInPlot.filter((_, idx) => idx % Math.ceil(localPointsInPlot.length / 80_000) === 0)
      : localPointsInPlot;

  // 2. Filtro agronómico: Solo puntos de suelo (Clase ASPRS 2)
  let groundFilterActive = false;
  let groundFilterFallbackUsed = false;
  let filtered = boundedPoints;

  if (requestedGroundOnly && data.hasClassification) {
    const class2 = boundedPoints.filter((p) => p.cls === 2);
    if (class2.length > 0) {
      filtered = class2;
      groundFilterActive = true;
    } else {
      groundFilterFallbackUsed = true;
    }
  }

  // 3. Filtro de atípicos (> 3 desviaciones estándar)
  let outliersRemoved = 0;
  if (filterOutliers && filtered.length >= 10) {
    const meanZ = filtered.reduce((s, p) => s + p.z, 0) / filtered.length;
    const variance =
      filtered.reduce((s, p) => s + (p.z - meanZ) * (p.z - meanZ), 0) / filtered.length;
    const std = Math.sqrt(variance);
    if (std > 0.05) {
      const clean = filtered.filter((p) => Math.abs(p.z - meanZ) <= 3 * std);
      if (clean.length >= 3) {
        outliersRemoved = filtered.length - clean.length;
        filtered = clean;
      }
    }
  }

  // 4. Índice espacial en celdas (spatial hash grid) alineado a los nodos de muestreo
  const sampleLocal = samplePointsLatLng.map((g) => gpsToLocal(g, frame));
  const cellSize = Math.max(
    1.2,
    Math.min(6, Math.max(plotBounds.width, plotBounds.height) / Math.sqrt(Math.max(4, sampleLocal.length))),
  );
  const buckets = new Map<string, number[]>();
  const keyOf = (cx: number, cy: number) => `${cx},${cy}`;

  for (const p of filtered) {
    const cx = Math.floor(p.x / cellSize);
    const cy = Math.floor(p.y / cellSize);
    const k = keyOf(cx, cy);
    const arr = buckets.get(k);
    if (arr) {
      arr.push(p.z);
    } else {
      buckets.set(k, [p.z]);
    }
  }

  // Estimar elevación por nodo de muestreo: promedio si ya hay filtro Clase 2,
  // o percentil bajo (20%) para aproximar suelo si el archivo no tiene clasificación ASPRS.
  const useLowerPercentile = !groundFilterActive && !data.hasClassification;
  const nodeElevs: (number | null)[] = sampleLocal.map((pt) => {
    const cx = Math.floor(pt.x / cellSize);
    const cy = Math.floor(pt.y / cellSize);
    const zList: number[] = [];

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const list = buckets.get(keyOf(cx + dx, cy + dy));
        if (list) {
          for (let i = 0; i < list.length; i++) zList.push(list[i]);
        }
      }
    }

    if (zList.length === 0) return null;
    if (useLowerPercentile && zList.length >= 4) {
      zList.sort((a, b) => a - b);
      const pIdx = Math.floor(zList.length * 0.2);
      return zList[pIdx];
    }
    return zList.reduce((s, v) => s + v, 0) / zList.length;
  });

  // 5. Rellenar cualquier nodo vacío con IDW (p = 2) desde los nodos válidos
  const validNodes: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < sampleLocal.length; i++) {
    const z = nodeElevs[i];
    if (z !== null) {
      validNodes.push({ x: sampleLocal[i].x, y: sampleLocal[i].y, z });
    }
  }

  const globalFallbackZ =
    validNodes.length > 0
      ? validNodes.reduce((s, n) => s + n.z, 0) / validNodes.length
      : filtered.reduce((s, p) => s + p.z, 0) / filtered.length;

  const elevations = sampleLocal.map((pt, idx) => {
    const direct = nodeElevs[idx];
    if (direct !== null) return direct;
    if (validNodes.length === 0) return globalFallbackZ;

    let sumW = 0;
    let sumV = 0;
    for (const vn of validNodes) {
      const dSq = (pt.x - vn.x) * (pt.x - vn.x) + (pt.y - vn.y) * (pt.y - vn.y);
      if (dSq < 1e-6) return vn.z;
      const w = 1 / dSq;
      sumW += w;
      sumV += vn.z * w;
    }
    return sumW > 0 ? sumV / sumW : globalFallbackZ;
  });

  const stats = computeElevationMetrics(samplePointsLatLng, elevations);
  const densityPtsPerM2 = Number((filtered.length / plotAreaM2).toFixed(2));

  const metadata: LocalLidarMetadata = {
    fileName: data.fileName,
    fileSizeBytes: data.fileSizeBytes,
    format: data.format,
    lasVersion: data.lasVersion,
    totalPointsRead: data.totalPointsInFile,
    pointsInPlot: localPointsInPlot.length,
    pointsUsed: filtered.length,
    densityPtsPerM2,
    hasClassification: data.hasClassification,
    groundFilterActive,
    groundFilterFallbackUsed,
    outlierFilterActive: filterOutliers,
    outliersRemoved,
    resolvedCrsLabel,
    resolvedCrsCode,
  };

  cachedLidarMeta = metadata;
  cachedLidarOptions = {
    crsMode,
    groundOnly: requestedGroundOnly,
    filterOutliers,
  };

  const warningMsg = groundFilterFallbackUsed
    ? 'El archivo tiene clasificación pero 0 puntos de Clase ASPRS 2 (Suelo); se usaron todos los puntos disponibles.'
    : undefined;

  const result: ElevationResult = {
    elevations,
    ...stats,
    sourceId: 'local-lidar',
    sourceName: `LiDAR: ${data.fileName}`,
    resolutionLabel: `LiDAR Local · ${densityPtsPerM2.toFixed(1)} pts/m² (${groundFilterActive ? 'Solo suelo C2' : 'Todos los pts'})`,
    attribution: 'Nube de puntos LiDAR local (Usuario / Dron / Escáner)',
    warning: warningMsg,
  };

  return { result, metadata };
}

/**
 * Generador de archivo de prueba integrado: crea un archivo `.xyz` realista sobre las
 * coordenadas exactas del lote activo con micro-relieve suave (~1.1 m), puntos de suelo
 * (Clase ASPRS 2), algunos puntos simulados de copas de árboles (Clase ASPRS 5, +4.5 m)
 * y 4 atípicos (outliers) para demostrar el importador y los filtros en 5 segundos.
 */
export function generateSampleLidarXyzForPlot(
  polygonLocal: Point2D[],
  frame: LocalFrame,
  baseAltitudeMsnm = 2280,
): string {
  const bounds = computeBoundingBox(polygonLocal);
  const pad = 1.5;
  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad;
  const maxY = bounds.maxY + pad;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);

  const lines: string[] = [
    '# Muestra sintetica LiDAR generada por Agro Terrain 3D (EPSG:4326)',
    '# Clase ASPRS 2 = Suelo | Clase ASPRS 5 = Copa de arboles (+4.5 m)',
    'lng,lat,z,class',
  ];

  // 1. Malla densa de suelo (24×24 = 576 puntos Clase 2) con micro-relieve agronómico suave (~1.1 m)
  const steps = 24;
  for (let r = 0; r < steps; r++) {
    const ty = r / (steps - 1);
    const py = minY + ty * spanY;
    for (let c = 0; c < steps; c++) {
      const tx = c / (steps - 1);
      const px = minX + tx * spanX;
      const gps = localToGps({ x: px, y: py }, frame);

      // Suave pendiente + micro-vaguada natural (~1.1 m de desnivel total)
      const gentleSlope = -0.85 * ty + 0.25 * tx;
      const microSwale = -0.22 * Math.exp(-((tx - 0.55) ** 2 + (ty - 0.45) ** 2) / 0.08);
      const microNoise = Math.sin(c * 1.7 + r * 2.3) * 0.03;
      const zGround = baseAltitudeMsnm + gentleSlope + microSwale + microNoise;

      lines.push(`${gps.lng.toFixed(7)},${gps.lat.toFixed(7)},${zGround.toFixed(3)},2`);

      // 2. Simular ~120 puntos de copas de árboles (Clase 5, +4.2 a +5.2 m) en dos parches del lote
      const inTreeA = Math.hypot(tx - 0.25, ty - 0.35) < 0.16;
      const inTreeB = Math.hypot(tx - 0.72, ty - 0.68) < 0.15;
      if (inTreeA || inTreeB) {
        const canopyH = 4.2 + Math.abs(Math.cos(c * 1.1 + r * 0.9)) * 1.0;
        lines.push(`${gps.lng.toFixed(7)},${gps.lat.toFixed(7)},${(zGround + canopyH).toFixed(3)},5`);
      }
    }
  }

  // 3. Inyectar 3 picos atípicos (outliers en Clase 2) para demostrar el filtro > 3σ
  const outlierFracs: [number, number, number][] = [
    [0.3, 0.5, 11.5],
    [0.6, 0.3, -9.8],
    [0.5, 0.7, 13.2],
  ];
  for (const [fx, fy, spike] of outlierFracs) {
    const gps = localToGps({ x: minX + fx * spanX, y: minY + fy * spanY }, frame);
    lines.push(`${gps.lng.toFixed(7)},${gps.lat.toFixed(7)},${(baseAltitudeMsnm + spike).toFixed(3)},2`);
  }

  return lines.join('\n');
}

export const localLidarProvider: ElevationProvider = {
  id: 'local-lidar',
  name: 'LiDAR Local (.las / .xyz)',
  resolutionLabel: 'Nube de puntos LiDAR',
  attribution: 'Nube de puntos LiDAR local (Usuario / Dron / Escáner)',
  requiresApiKey: false,
  isAvailable: () => cachedLidarData !== null,
  async sampleGrid(points): Promise<ElevationResult> {
    if (!cachedLidarData) {
      throw new Error('No hay ninguna nube de puntos LiDAR local cargada.');
    }
    // Fallback genérico del contrato ElevationProvider si se llama sin polígono local
    const elevations = points.map(() => 0);
    const stats = computeElevationMetrics(points, elevations);
    return {
      elevations,
      ...stats,
      sourceId: this.id,
      sourceName: `LiDAR: ${cachedLidarData.fileName}`,
      resolutionLabel: this.resolutionLabel,
      attribution: this.attribution,
    };
  },
};

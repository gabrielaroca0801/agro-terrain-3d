/**
 * Proveedor local de GeoTIFF (.tif / .tiff del IGAC, OpenTopography o vuelos de dron).
 * Lectura eficiente por bloques mediante `fromBlob(file)` y `readRasters({ window })`.
 * TypeScript puro — CERO imports de React, Leaflet o Three.js.
 */

import { fromBlob } from 'geotiff';
import {
  detectGeoTiffEpsg,
  ensureEpsgRegistered,
  formatEpsgLabel,
  isGeographicEpsg,
  transformPoint,
} from './crsRegistry';
import { computeElevationMetrics } from './tileMath';
import type { ElevationProvider, ElevationResult, LatLngPoint } from './types';

export interface LocalGeoTiffMetadata {
  fileName: string;
  fileSizeBytes: number;
  width: number;
  height: number;
  detectedEpsg: number | null;
  usedEpsg: number;
  crsLabel: string;
  resolutionMPerPx: number;
  resolutionLabel: string;
  validCoveragePct: number;
  minElevation: number;
  maxElevation: number;
  noDataValue: number | null;
}

export interface LocalGeoTiffSampleOptions {
  crsOverrideEpsg?: number | null;
  signal?: AbortSignal;
  onProgress?: (pct: number, stage: string) => void;
}

let activeGeoTiffFile: File | null = null;
let activeGeoTiffCrsOverride: number | null = null;
let activeGeoTiffMeta: LocalGeoTiffMetadata | null = null;

export function setActiveLocalGeoTiff(file: File | null, crsOverrideEpsg?: number | null): void {
  activeGeoTiffFile = file;
  activeGeoTiffCrsOverride = crsOverrideEpsg ?? null;
  if (!file) {
    activeGeoTiffMeta = null;
  }
}

export function getActiveLocalGeoTiffMetadata(): LocalGeoTiffMetadata | null {
  return activeGeoTiffMeta;
}

export function clearActiveLocalGeoTiff(): void {
  activeGeoTiffFile = null;
  activeGeoTiffCrsOverride = null;
  activeGeoTiffMeta = null;
}

function isValidRasterValue(val: number, noData: number | null): boolean {
  if (!Number.isFinite(val)) return false;
  if (noData !== null && Math.abs(val - noData) < 1e-4) return false;
  if (Math.abs(val + 9999) < 1e-3 || Math.abs(val + 32768) < 1e-3) return false;
  if (val < -500 || val > 9000) return false;
  return true;
}

function looksLikeGeographicBbox(bbox: [number, number, number, number]): boolean {
  return (
    bbox[0] >= -180.5 &&
    bbox[2] <= 180.5 &&
    bbox[1] >= -90.5 &&
    bbox[3] <= 90.5 &&
    bbox[2] - bbox[0] < 120 &&
    bbox[3] - bbox[1] < 90
  );
}

/**
 * Busca el píxel válido más cercano dentro de una ventana cuando la interpolación bilineal
 * cae sobre borde NoData.
 */
function findNearestValidInWindow(
  values: ArrayLike<number>,
  winW: number,
  winH: number,
  cx: number,
  cy: number,
  noData: number | null,
): number | null {
  const maxRadius = Math.min(8, Math.max(winW, winH));
  const ix = Math.round(cx);
  const iy = Math.round(cy);

  for (let rad = 1; rad <= maxRadius; rad++) {
    let bestVal: number | null = null;
    let bestDistSq = Infinity;
    for (let dy = -rad; dy <= rad; dy++) {
      const y = iy + dy;
      if (y < 0 || y >= winH) continue;
      for (let dx = -rad; dx <= rad; dx++) {
        if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
        const x = ix + dx;
        if (x < 0 || x >= winW) continue;
        const v = Number(values[y * winW + x]);
        if (isValidRasterValue(v, noData)) {
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestVal = v;
          }
        }
      }
    }
    if (bestVal !== null) return bestVal;
  }
  return null;
}

/**
 * Lee y muestrea un archivo GeoTIFF local por ventana (`window`) usando `fromBlob(file)`,
 * reproyectando los puntos del lote desde WGS84 al CRS del GeoTIFF.
 */
export async function sampleLocalGeoTiffFile(
  file: File,
  points: LatLngPoint[],
  options: LocalGeoTiffSampleOptions = {},
): Promise<{ result: ElevationResult; metadata: LocalGeoTiffMetadata }> {
  const { crsOverrideEpsg = null, signal, onProgress } = options;
  if (signal?.aborted) {
    throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
  }

  onProgress?.(10, 'Leyendo cabecera GeoTIFF...');
  const tiff = await fromBlob(file);
  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const rawBbox = image.getBoundingBox();

  if (
    !Array.isArray(rawBbox) ||
    rawBbox.length !== 4 ||
    !rawBbox.every((n) => Number.isFinite(n))
  ) {
    throw new Error('El archivo GeoTIFF no contiene información georreferenciada (bounding box).');
  }

  const bbox: [number, number, number, number] = [rawBbox[0], rawBbox[1], rawBbox[2], rawBbox[3]];
  const detectedEpsg = detectGeoTiffEpsg(image);
  const inferredEpsg = detectedEpsg ?? (looksLikeGeographicBbox(bbox) ? 4326 : null);
  const usedEpsg = crsOverrideEpsg ?? inferredEpsg;

  if (!usedEpsg) {
    throw new Error(
      'El GeoTIFF no incluye etiqueta EPSG en sus GeoKeys. Selecciona manualmente su CRS (ej. EPSG:9377 IGAC o UTM 18N) en el selector y reintenta.',
    );
  }

  if (!ensureEpsgRegistered(usedEpsg)) {
    throw new Error(
      `El código CRS EPSG:${usedEpsg} no está soportado directamente. Cambia el CRS manualmente o reproyecta a EPSG:4326 / EPSG:9377.`,
    );
  }

  onProgress?.(30, `Proyectando lote a EPSG:${usedEpsg}...`);

  // Proyectar todos los puntos (lat, lng) del lote al CRS del GeoTIFF
  const projectedPoints: [number, number][] = [];
  let plotMinX = Infinity;
  let plotMaxX = -Infinity;
  let plotMinY = Infinity;
  let plotMaxY = -Infinity;

  for (const p of points) {
    const proj = transformPoint(4326, usedEpsg, [p.lng, p.lat]);
    if (!proj) {
      throw new Error(`No se pudo reproyectar el lote hacia EPSG:${usedEpsg}.`);
    }
    projectedPoints.push(proj);
    if (proj[0] < plotMinX) plotMinX = proj[0];
    if (proj[0] > plotMaxX) plotMaxX = proj[0];
    if (proj[1] < plotMinY) plotMinY = proj[1];
    if (proj[1] > plotMaxY) plotMaxY = proj[1];
  }

  // Validar intersección espacial real entre el archivo y el lote
  const [tifMinX, tifMinY, tifMaxX, tifMaxY] = bbox;
  const intersects =
    plotMaxX >= tifMinX && plotMinX <= tifMaxX && plotMaxY >= tifMinY && plotMinY <= tifMaxY;

  if (!intersects) {
    const swWgs = transformPoint(usedEpsg, 4326, [tifMinX, tifMinY]);
    const neWgs = transformPoint(usedEpsg, 4326, [tifMaxX, tifMaxY]);
    const tifDesc =
      swWgs && neWgs
        ? `Lat ${swWgs[1].toFixed(4)}..${neWgs[1].toFixed(4)}, Lng ${swWgs[0].toFixed(4)}..${neWgs[0].toFixed(4)}`
        : `X ${tifMinX.toFixed(0)}..${tifMaxX.toFixed(0)}, Y ${tifMinY.toFixed(0)}..${tifMaxY.toFixed(0)} (EPSG:${usedEpsg})`;
    const pCenter = points[Math.floor(points.length / 2)];
    throw new Error(
      `El GeoTIFF "${file.name}" no cubre el lote actual (${pCenter.lat.toFixed(4)}, ${pCenter.lng.toFixed(4)}). Zona del archivo: ${tifDesc}. Verifica el CRS seleccionado (actual: EPSG:${usedEpsg}).`,
    );
  }

  // Convertir bbox proyectado del lote a ventana de píxeles [pxMin, pyMin, pxMax, pyMax] con margen de 2 px
  const tifSpanX = Math.max(1e-9, tifMaxX - tifMinX);
  const tifSpanY = Math.max(1e-9, tifMaxY - tifMinY);

  const rawPxMin = ((plotMinX - tifMinX) / tifSpanX) * width;
  const rawPxMax = ((plotMaxX - tifMinX) / tifSpanX) * width;
  // En GeoTIFF Norte-Arriba: fila 0 = tifMaxY, fila height = tifMinY
  const rawPyMin = ((tifMaxY - plotMaxY) / tifSpanY) * height;
  const rawPyMax = ((tifMaxY - plotMinY) / tifSpanY) * height;

  const pxMin = Math.max(0, Math.min(width - 1, Math.floor(rawPxMin) - 2));
  const pyMin = Math.max(0, Math.min(height - 1, Math.floor(rawPyMin) - 2));
  const pxMax = Math.max(pxMin + 1, Math.min(width, Math.ceil(rawPxMax) + 2));
  const pyMax = Math.max(pyMin + 1, Math.min(height, Math.ceil(rawPyMax) + 2));

  const winW = pxMax - pxMin;
  const winH = pyMax - pyMin;

  onProgress?.(60, `Leyendo ventana ${winW}×${winH} px del GeoTIFF...`);
  if (signal?.aborted) {
    throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
  }

  const raster = await image.readRasters({
    window: [pxMin, pyMin, pxMax, pyMax],
    samples: [0],
    interleave: true,
  });
  const values = raster as unknown as ArrayLike<number>;

  const rawNoData = image.getGDALNoData();
  const noDataValue =
    rawNoData !== null && rawNoData !== undefined && Number.isFinite(Number(rawNoData))
      ? Number(rawNoData)
      : null;

  // Media válida global de la ventana como último respaldo
  let winValidSum = 0;
  let winValidCount = 0;
  for (let i = 0; i < winW * winH; i++) {
    const v = Number(values[i]);
    if (isValidRasterValue(v, noDataValue)) {
      winValidSum += v;
      winValidCount++;
    }
  }
  if (winValidCount === 0) {
    throw new Error(
      `La región del lote dentro de "${file.name}" solo contiene valores NoData/vacíos.`,
    );
  }
  const winMean = winValidSum / winValidCount;

  onProgress?.(85, 'Interpolando malla 3D bilinealmente...');

  let validSampledPoints = 0;
  const elevations = projectedPoints.map(([pxCoord, pyCoord]) => {
    const fullPx = ((pxCoord - tifMinX) / tifSpanX) * width - 0.5;
    const fullPy = ((tifMaxY - pyCoord) / tifSpanY) * height - 0.5;
    const localX = Math.max(0, Math.min(winW - 1, fullPx - pxMin));
    const localY = Math.max(0, Math.min(winH - 1, fullPy - pyMin));

    const x0 = Math.floor(localX);
    const y0 = Math.floor(localY);
    const x1 = Math.min(winW - 1, x0 + 1);
    const y1 = Math.min(winH - 1, y0 + 1);
    const fx = localX - x0;
    const fy = localY - y0;

    const corners = [
      { v: Number(values[y0 * winW + x0]), w: (1 - fx) * (1 - fy) },
      { v: Number(values[y0 * winW + x1]), w: fx * (1 - fy) },
      { v: Number(values[y1 * winW + x0]), w: (1 - fx) * fy },
      { v: Number(values[y1 * winW + x1]), w: fx * fy },
    ];

    let sumV = 0;
    let sumW = 0;
    for (const c of corners) {
      if (isValidRasterValue(c.v, noDataValue)) {
        sumV += c.v * c.w;
        sumW += c.w;
      }
    }

    if (sumW > 1e-6) {
      validSampledPoints++;
      return sumV / sumW;
    }

    const nearest = findNearestValidInWindow(values, winW, winH, localX, localY, noDataValue);
    if (nearest !== null) {
      validSampledPoints++;
      return nearest;
    }
    return winMean;
  });

  // Calcular resolución real en metros/píxel
  const avgLatRad =
    ((points.reduce((s, p) => s + p.lat, 0) / Math.max(1, points.length)) * Math.PI) / 180;
  const pixelWidthUnits = tifSpanX / Math.max(1, width);
  const pixelHeightUnits = tifSpanY / Math.max(1, height);
  const resMPerPx = isGeographicEpsg(usedEpsg)
    ? ((pixelWidthUnits * 111320 * Math.cos(avgLatRad) + pixelHeightUnits * 111132) * 0.5)
    : ((pixelWidthUnits + pixelHeightUnits) * 0.5);

  const resLabelStr =
    resMPerPx < 1
      ? `MDE Local · ${resMPerPx.toFixed(2)} m/px`
      : `MDE Local · ${resMPerPx.toFixed(1)} m/px`;

  const stats = computeElevationMetrics(points, elevations);
  const validCoveragePct = Number(((validSampledPoints / Math.max(1, points.length)) * 100).toFixed(0));

  const metadata: LocalGeoTiffMetadata = {
    fileName: file.name,
    fileSizeBytes: file.size,
    width,
    height,
    detectedEpsg,
    usedEpsg,
    crsLabel: formatEpsgLabel(usedEpsg),
    resolutionMPerPx: Number(resMPerPx.toFixed(2)),
    resolutionLabel: resLabelStr,
    validCoveragePct,
    minElevation: stats.minElevation,
    maxElevation: stats.maxElevation,
    noDataValue,
  };

  activeGeoTiffFile = file;
  activeGeoTiffCrsOverride = crsOverrideEpsg;
  activeGeoTiffMeta = metadata;

  onProgress?.(100, 'GeoTIFF cargado');

  const result: ElevationResult = {
    elevations,
    ...stats,
    sourceId: 'local-geotiff',
    sourceName: `GeoTIFF: ${file.name}`,
    resolutionLabel: `${resLabelStr} (EPSG:${usedEpsg})`,
    attribution: 'Archivo local GeoTIFF (IGAC / Dron / Usuario)',
    warning:
      validCoveragePct < 80
        ? `Cobertura válida parcial (${validCoveragePct}%) en los bordes del lote; huecos rellenados por vecino válido.`
        : undefined,
  };

  return { result, metadata };
}

export const localGeoTiffProvider: ElevationProvider = {
  id: 'local-geotiff',
  name: 'GeoTIFF Local (.tif)',
  resolutionLabel: 'MDE Local (Alta resolución)',
  attribution: 'Archivo local GeoTIFF (IGAC / Dron / Usuario)',
  requiresApiKey: false,
  isAvailable: () => activeGeoTiffFile !== null,
  async sampleGrid(points, options): Promise<ElevationResult> {
    if (!activeGeoTiffFile) {
      throw new Error('No hay ningún archivo GeoTIFF local cargado.');
    }
    const { result } = await sampleLocalGeoTiffFile(activeGeoTiffFile, points, {
      crsOverrideEpsg: activeGeoTiffCrsOverride,
      signal: options?.signal,
    });
    return result;
  },
};

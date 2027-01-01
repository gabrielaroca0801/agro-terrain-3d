import {
  applyElevationGridSmoothing,
  rasterizeLidarToGrid,
  sampleElevationGrid,
  sampleLocalGeoTiffFile,
  sampleOpenTopoDemOnDemand,
  usgs3depProvider,
  type ElevationSourceId,
  type LatLngPoint,
  type LidarCrsMode,
  type LocalGeoTiffMetadata,
  type LocalLidarFileData,
  type LocalLidarMetadata,
  type OpenTopoDatasetType,
} from './elevation';
import { computeBoundingBox, polygonArea } from './geometry';
import { getLocalVectorAzimuthDeg, localToGps } from './projection';
import type { BoundingBox2D, LocalFrame, Point2D } from './types';

export const SMALL_PLOT_MAX_SIDE_M = 60;
export const SMALL_PLOT_MIN_AREA_M2 = 2500;
export const SMALL_PLOT_DEM_WARNING =
  "Lote pequeño (< 60 m): los píxeles satelitales de ~30 m pueden arrastrar pendientes de laderas o quebradas vecinas. Usa 'Plano 0%' o 'Manual' para precisión real.";

export interface DemElevationGrid {
  cols: number;
  rows: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Altitudes reales sobre el nivel del mar (msnm), ordenadas fila por fila (row * cols + col) */
  elevationsMsnm: number[];
  /** Muestra cruda antes de aplicar suavizado (permite mover slider Suavizado DEM sin re-descargar) */
  rawElevationsMsnm?: number[];
  /** Altitud de referencia (msnm) en el centroide del lote (= 0 m relativo en 3D) */
  refElevationMsnm: number;
  minMsnm: number;
  maxMsnm: number;
  reliefM: number;
  /** Pendiente promedio estimada por ajuste de plano por mínimos cuadrados (grados y %) */
  estimatedSlopeDeg: number;
  estimatedSlopePct: number;
  /** Dirección geográfica (azimut 0-360°) de la escorrentía cuesta abajo */
  estimatedFallAzimuthDeg: number;
  fetchedAt: string;
  /** Metadatos del motor multi-fuente (Bloque 1) */
  sourceId?: ElevationSourceId;
  sourceName?: string;
  resolutionLabel?: string;
  attribution?: string;
  warning?: string;
  fallbackUsed?: boolean;
  smoothing?: number;
  isSmallPlot?: boolean;
}

/**
 * Regla inteligente para lotes pequeños:
 * Si el lado mayor del bounding box < 60 m o el área total < 2500 m²,
 * se recomienda iniciar en 'flat' (0%) y mostrar aviso discreto si el usuario activa DEM satelital.
 */
export function isSmallPlotForDem(bounds: BoundingBox2D, areaM2: number): boolean {
  const maxSide = Math.max(bounds.width, bounds.height);
  return maxSide < SMALL_PLOT_MAX_SIDE_M || areaM2 < SMALL_PLOT_MIN_AREA_M2;
}

/**
 * Interpolación bilineal suave sobre la cuadrícula DEM descargada (escala vertical estricta 1:1 en metros).
 * Devuelve la elevación relativa (en metros) respecto al centroide del lote.
 */
export function sampleDemRelativeElevation(point: Point2D, dem: DemElevationGrid): number {
  const spanX = Math.max(1e-4, dem.maxX - dem.minX);
  const spanY = Math.max(1e-4, dem.maxY - dem.minY);
  const fx = Math.max(0, Math.min(1, (point.x - dem.minX) / spanX)) * (dem.cols - 1);
  const fy = Math.max(0, Math.min(1, (point.y - dem.minY) / spanY)) * (dem.rows - 1);

  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(dem.cols - 1, c0 + 1);
  const r1 = Math.min(dem.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const z00 = dem.elevationsMsnm[r0 * dem.cols + c0] ?? dem.refElevationMsnm;
  const z10 = dem.elevationsMsnm[r0 * dem.cols + c1] ?? dem.refElevationMsnm;
  const z01 = dem.elevationsMsnm[r1 * dem.cols + c0] ?? dem.refElevationMsnm;
  const z11 = dem.elevationsMsnm[r1 * dem.cols + c1] ?? dem.refElevationMsnm;

  const top = z00 + (z10 - z00) * tx;
  const bot = z01 + (z11 - z01) * tx;
  const msnm = top + (bot - top) * ty;
  return msnm - dem.refElevationMsnm;
}

/**
 * Ajusta un plano z = a*x + b*y + c por mínimos cuadrados sobre las muestras DEM
 * para derivar la pendiente promedio (%) y la dirección de escorrentía real en escala 1:1.
 */
export function buildDemGridFromSamples(
  cols: number,
  rows: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  elevationsMsnm: number[],
  centroid: Point2D,
  frame: LocalFrame,
  meta?: Partial<
    Pick<
      DemElevationGrid,
      | 'rawElevationsMsnm'
      | 'sourceId'
      | 'sourceName'
      | 'resolutionLabel'
      | 'attribution'
      | 'warning'
      | 'fallbackUsed'
      | 'smoothing'
      | 'isSmallPlot'
    >
  >,
): DemElevationGrid {
  const n = elevationsMsnm.length;
  let minMsnm = Infinity;
  let maxMsnm = -Infinity;
  for (const e of elevationsMsnm) {
    if (e < minMsnm) minMsnm = e;
    if (e > maxMsnm) maxMsnm = e;
  }
  if (!Number.isFinite(minMsnm)) {
    minMsnm = 0;
    maxMsnm = 0;
  }

  // Regresión lineal z = a*dx + b*dy + c alrededor de la media
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  const pts: { x: number; y: number; z: number }[] = [];

  for (let r = 0; r < rows; r++) {
    const ty = rows > 1 ? r / (rows - 1) : 0.5;
    const py = minY + ty * (maxY - minY);
    for (let c = 0; c < cols; c++) {
      const tx = cols > 1 ? c / (cols - 1) : 0.5;
      const px = minX + tx * (maxX - minX);
      const z = elevationsMsnm[r * cols + c] ?? 0;
      pts.push({ x: px, y: py, z });
      sumX += px;
      sumY += py;
      sumZ += z;
    }
  }

  const meanX = n > 0 ? sumX / n : 0;
  const meanY = n > 0 ? sumY / n : 0;
  const meanZ = n > 0 ? sumZ / n : 0;

  let sXX = 0;
  let sYY = 0;
  let sXY = 0;
  let sXZ = 0;
  let sYZ = 0;

  for (const p of pts) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    const dz = p.z - meanZ;
    sXX += dx * dx;
    sYY += dy * dy;
    sXY += dx * dy;
    sXZ += dx * dz;
    sYZ += dy * dz;
  }

  const det = sXX * sYY - sXY * sXY;
  let gradX = 0;
  let gradY = 0;
  if (Math.abs(det) > 1e-9) {
    gradX = (sYY * sXZ - sXY * sYZ) / det;
    gradY = (sXX * sYZ - sXY * sXZ) / det;
  }

  // Escorrentía corre cuesta abajo (-gradX, -gradY)
  const gradMag = Math.hypot(gradX, gradY);
  const estimatedSlopeDeg = Number(((Math.atan(gradMag) * 180) / Math.PI).toFixed(1));
  const estimatedSlopePct = Number((gradMag * 100).toFixed(1));
  const estimatedFallAzimuthDeg =
    gradMag > 1e-4 ? Math.round(getLocalVectorAzimuthDeg(-gradX, -gradY, frame)) : 180;

  const tempDem: DemElevationGrid = {
    cols,
    rows,
    minX,
    maxX,
    minY,
    maxY,
    elevationsMsnm,
    rawElevationsMsnm: meta?.rawElevationsMsnm ?? elevationsMsnm,
    refElevationMsnm: meanZ,
    minMsnm: Number(minMsnm.toFixed(2)),
    maxMsnm: Number(maxMsnm.toFixed(2)),
    reliefM: Number(Math.max(0, maxMsnm - minMsnm).toFixed(2)),
    estimatedSlopeDeg,
    estimatedSlopePct,
    estimatedFallAzimuthDeg,
    fetchedAt: new Date().toISOString(),
    sourceId: meta?.sourceId,
    sourceName: meta?.sourceName,
    resolutionLabel: meta?.resolutionLabel,
    attribution: meta?.attribution,
    warning: meta?.warning,
    fallbackUsed: meta?.fallbackUsed,
    smoothing: meta?.smoothing ?? 0,
    isSmallPlot: meta?.isSmallPlot,
  };

  // Centrar elevación de referencia exactamente en el centroide del lote
  const centroidOffset = sampleDemRelativeElevation(centroid, tempDem);
  tempDem.refElevationMsnm = Number((meanZ + centroidOffset).toFixed(2));
  return tempDem;
}

/**
 * Re-aplica suavizado gaussiano (0–100%) sobre una cuadrícula DEM ya descargada,
 * en memoria local y sin realizar ninguna petición de red.
 */
export function resmoothDemGrid(
  dem: DemElevationGrid,
  smoothingPercent: number,
  centroid: Point2D,
  frame: LocalFrame,
): DemElevationGrid {
  const raw = dem.rawElevationsMsnm ?? dem.elevationsMsnm;
  const smoothed = applyElevationGridSmoothing(raw, dem.cols, dem.rows, smoothingPercent);
  return buildDemGridFromSamples(
    dem.cols,
    dem.rows,
    dem.minX,
    dem.maxX,
    dem.minY,
    dem.maxY,
    smoothed,
    centroid,
    frame,
    {
      rawElevationsMsnm: raw,
      sourceId: dem.sourceId,
      sourceName: dem.sourceName,
      resolutionLabel: dem.resolutionLabel,
      attribution: dem.attribution,
      warning: dem.warning,
      fallbackUsed: dem.fallbackUsed,
      smoothing: smoothingPercent,
      isSmallPlot: dem.isSmallPlot,
    },
  );
}

/**
 * Muestrea el relieve real exclusivamente dentro del bounding box del polígono
 * (con un margen ajustado <= 2 m, nunca padding exagerado que capture barrancos vecinos).
 */
export async function fetchDemGridForPlot(
  sourceId: ElevationSourceId,
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
  options?: {
    signal?: AbortSignal;
    smoothing?: number;
    openTopoDataset?: OpenTopoDatasetType;
  },
): Promise<DemElevationGrid> {
  const bounds = computeBoundingBox(polygon);
  const areaM2 = polygonArea(polygon);
  const maxDim = Math.max(bounds.width, bounds.height);
  const smallPlot = isSmallPlotForDem(bounds, areaM2);

  // Grilla 9×9 (81 puntos: <= límite 100 de respaldo Open-Meteo y alta suavidad bilineal en tiles)
  const gridSize = maxDim > 80 ? 11 : 9;
  // Margen estricto de máximo 2.0 m alrededor del polígono real
  const pad = Math.min(2.0, Math.max(0.5, maxDim * 0.04));

  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad;
  const maxY = bounds.maxY + pad;

  const points: LatLngPoint[] = [];
  for (let r = 0; r < gridSize; r++) {
    const ty = r / (gridSize - 1);
    const py = minY + ty * (maxY - minY);
    for (let c = 0; c < gridSize; c++) {
      const tx = c / (gridSize - 1);
      const px = minX + tx * (maxX - minX);
      points.push(localToGps({ x: px, y: py }, frame));
    }
  }

  // Muestrear primero en crudo (smoothing: 0) para conservar rawElevationsMsnm y permitir
  // ajustar el slider de suavizado al instante sin re-descargar tiles.
  const rawResult =
    sourceId === 'opentopo-dem'
      ? await sampleOpenTopoDemOnDemand(points, {
          dataset: options?.openTopoDataset ?? 'COP30',
          signal: options?.signal,
        })
      : sourceId === 'usgs-3dep'
        ? await usgs3depProvider.sampleGrid(points, { signal: options?.signal })
        : await sampleElevationGrid(sourceId, points, {
            signal: options?.signal,
            smoothing: 0,
            cols: gridSize,
            rows: gridSize,
          });

  const smoothing = Math.max(0, Math.min(100, options?.smoothing ?? 0));
  const finalElevations =
    smoothing > 0
      ? applyElevationGridSmoothing(rawResult.elevations, gridSize, gridSize, smoothing)
      : rawResult.elevations;

  const isSatelliteResult =
    rawResult.sourceId !== 'flat' &&
    rawResult.sourceId !== 'manual' &&
    rawResult.sourceId !== 'usgs-3dep';

  const warningParts: string[] = [];
  if (rawResult.warning) warningParts.push(rawResult.warning);
  if (smallPlot && isSatelliteResult) warningParts.push(SMALL_PLOT_DEM_WARNING);

  return buildDemGridFromSamples(
    gridSize,
    gridSize,
    minX,
    maxX,
    minY,
    maxY,
    finalElevations,
    centroid,
    frame,
    {
      rawElevationsMsnm: rawResult.elevations,
      sourceId: rawResult.sourceId,
      sourceName: rawResult.sourceName,
      resolutionLabel: rawResult.resolutionLabel,
      attribution: rawResult.attribution,
      warning: warningParts.length > 0 ? warningParts.join(' ') : undefined,
      fallbackUsed: rawResult.fallbackUsed,
      smoothing,
      isSmallPlot: smallPlot,
    },
  );
}

/**
 * Construye una cuadrícula DEM de alta densidad (15×15) sobre el bounding box exacto del lote
 * a partir de un archivo GeoTIFF local (.tif/.tiff) leído por ventana (`window`).
 */
export async function buildDemGridFromLocalGeoTiff(
  file: File,
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
  options?: {
    crsOverrideEpsg?: number | null;
    smoothing?: number;
    signal?: AbortSignal;
    onProgress?: (pct: number, stage: string) => void;
  },
): Promise<{ grid: DemElevationGrid; metadata: LocalGeoTiffMetadata }> {
  const bounds = computeBoundingBox(polygon);
  const maxDim = Math.max(bounds.width, bounds.height);
  const gridSize = 15;
  const pad = Math.min(2.0, Math.max(0.5, maxDim * 0.04));

  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad;
  const maxY = bounds.maxY + pad;

  const points: LatLngPoint[] = [];
  for (let r = 0; r < gridSize; r++) {
    const ty = r / (gridSize - 1);
    const py = minY + ty * (maxY - minY);
    for (let c = 0; c < gridSize; c++) {
      const tx = c / (gridSize - 1);
      const px = minX + tx * (maxX - minX);
      points.push(localToGps({ x: px, y: py }, frame));
    }
  }

  const { result, metadata } = await sampleLocalGeoTiffFile(file, points, {
    crsOverrideEpsg: options?.crsOverrideEpsg ?? null,
    signal: options?.signal,
    onProgress: options?.onProgress,
  });

  const smoothing = Math.max(0, Math.min(100, options?.smoothing ?? 0));
  const finalElevs =
    smoothing > 0
      ? applyElevationGridSmoothing(result.elevations, gridSize, gridSize, smoothing)
      : result.elevations;

  const grid = buildDemGridFromSamples(
    gridSize,
    gridSize,
    minX,
    maxX,
    minY,
    maxY,
    finalElevs,
    centroid,
    frame,
    {
      rawElevationsMsnm: result.elevations,
      sourceId: 'local-geotiff',
      sourceName: result.sourceName,
      resolutionLabel: result.resolutionLabel,
      attribution: result.attribution,
      warning: result.warning,
      fallbackUsed: false,
      smoothing,
      isSmallPlot: false,
    },
  );

  return { grid, metadata };
}

/**
 * Rasteriza los puntos LiDAR ya cacheados en memoria sobre una cuadrícula DEM (15×15)
 * ajustada al lote, sin releer el disco al cambiar filtros o CRS.
 */
export function buildDemGridFromLocalLidar(
  lidarData: LocalLidarFileData,
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
  options?: {
    crsMode?: LidarCrsMode;
    groundOnly?: boolean;
    filterOutliers?: boolean;
    smoothing?: number;
  },
): { grid: DemElevationGrid; metadata: LocalLidarMetadata } {
  const bounds = computeBoundingBox(polygon);
  const maxDim = Math.max(bounds.width, bounds.height);
  const gridSize = 15;
  const pad = Math.min(2.0, Math.max(0.5, maxDim * 0.04));

  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad;
  const maxY = bounds.maxY + pad;

  const points: LatLngPoint[] = [];
  for (let r = 0; r < gridSize; r++) {
    const ty = r / (gridSize - 1);
    const py = minY + ty * (maxY - minY);
    for (let c = 0; c < gridSize; c++) {
      const tx = c / (gridSize - 1);
      const px = minX + tx * (maxX - minX);
      points.push(localToGps({ x: px, y: py }, frame));
    }
  }

  const { result, metadata } = rasterizeLidarToGrid(lidarData, points, polygon, frame, {
    crsMode: options?.crsMode ?? 'auto',
    groundOnly: options?.groundOnly,
    filterOutliers: options?.filterOutliers,
  });

  const smoothing = Math.max(0, Math.min(100, options?.smoothing ?? 0));
  const finalElevs =
    smoothing > 0
      ? applyElevationGridSmoothing(result.elevations, gridSize, gridSize, smoothing)
      : result.elevations;

  const grid = buildDemGridFromSamples(
    gridSize,
    gridSize,
    minX,
    maxX,
    minY,
    maxY,
    finalElevs,
    centroid,
    frame,
    {
      rawElevationsMsnm: result.elevations,
      sourceId: 'local-lidar',
      sourceName: result.sourceName,
      resolutionLabel: result.resolutionLabel,
      attribution: result.attribution,
      warning: result.warning,
      fallbackUsed: false,
      smoothing,
      isSmallPlot: false,
    },
  );

  return { grid, metadata };
}

/**
 * Alias de compatibilidad retroactiva: consulta ahora el motor multi-fuente usando AWS Terrarium
 * (con respaldo automático Open-Meteo).
 */
export async function fetchOpenMeteoDemGrid(
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
  options?: { signal?: AbortSignal; smoothing?: number },
): Promise<DemElevationGrid> {
  return fetchDemGridForPlot('aws-terrarium', polygon, centroid, frame, options);
}

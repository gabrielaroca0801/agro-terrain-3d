import { getLocalVectorAzimuthDeg, localToGps } from './projection';
import { computeBoundingBox } from './geometry';
import type { LocalFrame, Point2D } from './types';

export interface DemElevationGrid {
  cols: number;
  rows: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Altitudes reales sobre el nivel del mar (msnm), ordenadas fila por fila (row * cols + col) */
  elevationsMsnm: number[];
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
}

/**
 * Interpolación bilineal suave sobre la cuadrícula DEM descargada.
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
 * para derivar la pendiente promedio (%) y la dirección de escorrentía real.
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
    refElevationMsnm: meanZ,
    minMsnm: Number(minMsnm.toFixed(1)),
    maxMsnm: Number(maxMsnm.toFixed(1)),
    reliefM: Number((maxMsnm - minMsnm).toFixed(1)),
    estimatedSlopeDeg,
    estimatedSlopePct,
    estimatedFallAzimuthDeg,
    fetchedAt: new Date().toISOString(),
  };

  // Centrar elevación de referencia exactamente en el centroide del lote
  const centroidOffset = sampleDemRelativeElevation(centroid, tempDem);
  tempDem.refElevationMsnm = Number((meanZ + centroidOffset).toFixed(2));
  return tempDem;
}

/**
 * Consulta la API gratuita y sin API key de Open-Meteo Elevation (SRTM/Copernicus ~30 m)
 * sobre una cuadrícula de muestreo de 5x5 o 7x7 puntos alrededor del lote.
 */
export async function fetchOpenMeteoDemGrid(
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
): Promise<DemElevationGrid> {
  const bounds = computeBoundingBox(polygon);
  const maxDim = Math.max(bounds.width, bounds.height);
  // 5x5 para lotes pequeños/medianos, 7x7 para lotes grandes (> 60 m)
  const gridSize = maxDim > 60 ? 7 : 5;
  // Margen mínimo de 25 m para capturar tendencia de ladera incluso en lotes < 1 ha (resolución DEM ~30 m)
  const pad = Math.max(25, maxDim * 0.35);

  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad;
  const maxY = bounds.maxY + pad;

  const lats: string[] = [];
  const lngs: string[] = [];

  for (let r = 0; r < gridSize; r++) {
    const ty = r / (gridSize - 1);
    const py = minY + ty * (maxY - minY);
    for (let c = 0; c < gridSize; c++) {
      const tx = c / (gridSize - 1);
      const px = minX + tx * (maxX - minX);
      const gps = localToGps({ x: px, y: py }, frame);
      lats.push(gps.lat.toFixed(6));
      lngs.push(gps.lng.toFixed(6));
    }
  }

  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lngs.join(',')}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Open-Meteo respondió con estado ${response.status}`);
    }
    const json = (await response.json()) as { elevation?: number[] };
    if (!Array.isArray(json.elevation) || json.elevation.length !== gridSize * gridSize) {
      throw new Error('Respuesta inesperada de altitudes en Open-Meteo.');
    }

    return buildDemGridFromSamples(
      gridSize,
      gridSize,
      minX,
      maxX,
      minY,
      maxY,
      json.elevation,
      centroid,
      frame,
    );
  } finally {
    window.clearTimeout(timer);
  }
}

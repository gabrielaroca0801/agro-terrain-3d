/**
 * Constructor de grilla topográfica unificada para el Motor Hidrológico (Bloque 6).
 * Soporta todas las fuentes activas: Plano 0%, Calibración de Campo (IDW),
 * Pendiente Manual, AWS 30m, MapTiler RGB, OpenTopography, USGS 3DEP, GeoTIFF y LiDAR local.
 * CERO imports de React, Leaflet o Three.js.
 */

import { computeBoundingBox } from '../geometry';
import { localToGps } from '../projection';
import {
  getTerrainElevation,
  isFieldCalibrationActive,
  isSatelliteElevationSource,
  resolveElevationSourceId,
} from '../terrain';
import type { LocalFrame, Point2D, TerrainSlopeConfig } from '../types';
import type { HydroElevationGrid } from './types';

/**
 * Prueba rápida ray-casting de punto en polígono 2D (puro TS).
 */
export function isPointInPolygon2D(point: Point2D, polygon: Point2D[]): boolean {
  const n = polygon.length;
  if (n < 3) return true;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Distancia mínima de un punto al borde del polígono (permite incluir un margen de 1 celda
 * en la máscara para que las curvas de nivel lleguen limpiamente hasta el borde del lote).
 */
function distSqToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return (p.x - px) ** 2 + (p.y - py) ** 2;
}

function isPointNearPolygon(point: Point2D, polygon: Point2D[], marginM: number): boolean {
  if (isPointInPolygon2D(point, polygon)) return true;
  if (marginM <= 0 || polygon.length < 3) return false;
  const mSq = marginM * marginM;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (distSqToSegment(point, a, b) <= mSq) return true;
  }
  return false;
}

/**
 * Construye una grilla topográfica limpia (por defecto 23×23 = 529 celdas) sobre el lote activo.
 * Memoizable en React; toma < 1 ms en tiempo de ejecución.
 */
export function buildActiveHydroElevationGrid(
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
  slopeConfig: TerrainSlopeConfig,
  resolution = 23,
): HydroElevationGrid {
  const bounds = computeBoundingBox(polygon);
  const maxDim = Math.max(bounds.width, bounds.height, 4);
  const pad = Math.min(1.5, Math.max(0.4, maxDim * 0.03));

  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minY = bounds.minY - pad;
  const maxY = bounds.maxY + pad;

  const cols = Math.max(5, Math.min(35, Math.round(resolution)));
  const rows = Math.max(5, Math.min(35, Math.round(resolution)));
  const cellWidthM = (maxX - minX) / Math.max(1, cols - 1);
  const cellHeightM = (maxY - minY) / Math.max(1, rows - 1);

  const activeSource = resolveElevationSourceId(slopeConfig);
  const isDem = isSatelliteElevationSource(activeSource) && Boolean(slopeConfig.demGrid);
  const isField = isFieldCalibrationActive(slopeConfig);
  const refElevationMsnm = isDem && slopeConfig.demGrid ? slopeConfig.demGrid.refElevationMsnm : null;
  const isAbsoluteMsnm = refElevationMsnm !== null;

  const sourceLabel =
    activeSource === 'flat'
      ? 'Terreno Plano 0%'
      : isDem && slopeConfig.demGrid
        ? slopeConfig.demGrid.sourceName ?? 'DEM Satelital'
        : isField
          ? 'Calibración de Campo (IDW)'
          : `Pendiente Manual (${slopeConfig.slopeDeg}°)`;

  const elevations: number[] = new Array(rows * cols);
  const relativeElevations: number[] = new Array(rows * cols);
  const localCoords: { x: number; z: number }[] = new Array(rows * cols);
  const gpsCoords = new Array(rows * cols);
  const inPlotMask: boolean[] = new Array(rows * cols);

  let minElev = Infinity;
  let maxElev = -Infinity;
  const borderTolerance = Math.max(cellWidthM, cellHeightM) * 0.35;

  for (let r = 0; r < rows; r++) {
    const ty = r / Math.max(1, rows - 1);
    const py = minY + ty * (maxY - minY);
    for (let c = 0; c < cols; c++) {
      const tx = c / Math.max(1, cols - 1);
      const px = minX + tx * (maxX - minX);
      const idx = r * cols + c;
      const pt: Point2D = { x: px, y: py };

      const relY = getTerrainElevation(pt, centroid, frame, slopeConfig);
      const absElev = isAbsoluteMsnm ? refElevationMsnm + relY : relY;

      relativeElevations[idx] = relY;
      elevations[idx] = absElev;
      localCoords[idx] = { x: px, z: py };
      gpsCoords[idx] = localToGps(pt, frame);
      inPlotMask[idx] = isPointNearPolygon(pt, polygon, borderTolerance);

      if (absElev < minElev) minElev = absElev;
      if (absElev > maxElev) maxElev = absElev;
    }
  }

  if (!Number.isFinite(minElev)) {
    minElev = 0;
    maxElev = 0;
  }

  const reliefM = Math.max(0, maxElev - minElev);
  const isFlatTerrain = activeSource === 'flat' || reliefM < 0.015;

  return {
    rows,
    cols,
    minX,
    maxX,
    minY,
    maxY,
    cellWidthM,
    cellHeightM,
    elevations,
    relativeElevations,
    localCoords,
    gpsCoords,
    inPlotMask,
    isAbsoluteMsnm,
    refElevationMsnm,
    minElevation: Number(minElev.toFixed(3)),
    maxElevation: Number(maxElev.toFixed(3)),
    reliefM: Number(reliefM.toFixed(3)),
    isFlatTerrain,
    sourceLabel,
  };
}

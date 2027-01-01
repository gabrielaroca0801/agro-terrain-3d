/**
 * Decodificador GeoTIFF puro en memoria (usando `geotiff`) + muestreo bilineal georreferenciado.
 * Compartido por OpenTopography DEM, USGS 3DEP 1m y preparado para importador local GeoTIFF (Bloque 4).
 * CERO imports de React, Leaflet o Three.js.
 */

import { fromArrayBuffer } from 'geotiff';
import type { LatLngPoint } from './types';

export interface DecodedGeoTiffGrid {
  width: number;
  height: number;
  /** [minLng, minLat, maxLng, maxLat] */
  bbox: [number, number, number, number];
  values: ArrayLike<number>;
  noDataValue: number | null;
}

function isValidElevationValue(val: number, noDataValue: number | null): boolean {
  if (!Number.isFinite(val)) return false;
  if (noDataValue !== null && Math.abs(val - noDataValue) < 1e-4) return false;
  // Descartar valores centinela típicos de rasters DEM (-9999, -32768, -3.4e38, > 9000 m)
  if (val < -500 || val > 9000) return false;
  return true;
}

/**
 * Decodifica un `ArrayBuffer` GeoTIFF y extrae su banda 0 (elevación en metros) y bounding box.
 */
export async function decodeGeoTiffArrayBuffer(
  buffer: ArrayBuffer,
  fallbackBbox?: [number, number, number, number],
): Promise<DecodedGeoTiffGrid> {
  const tiff = await fromArrayBuffer(buffer);
  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const rasters = await image.readRasters({ samples: [0], interleave: true });
  const values = rasters as unknown as ArrayLike<number>;

  let bbox: [number, number, number, number];
  try {
    const rawBox = image.getBoundingBox();
    if (
      Array.isArray(rawBox) &&
      rawBox.length === 4 &&
      rawBox.every((n) => Number.isFinite(n)) &&
      rawBox[2] > rawBox[0] &&
      rawBox[3] > rawBox[1]
    ) {
      bbox = [rawBox[0], rawBox[1], rawBox[2], rawBox[3]];
    } else if (fallbackBbox) {
      bbox = fallbackBbox;
    } else {
      throw new Error('GeoTIFF sin bounding box georreferenciado válido.');
    }
  } catch {
    if (!fallbackBbox) {
      throw new Error('No se pudo leer el bounding box del GeoTIFF.');
    }
    bbox = fallbackBbox;
  }

  const rawNoData = image.getGDALNoData();
  const noDataValue =
    rawNoData !== null && rawNoData !== undefined && Number.isFinite(Number(rawNoData))
      ? Number(rawNoData)
      : null;

  return { width, height, bbox, values, noDataValue };
}

/**
 * Interpola bilinealmente una lista de puntos `(lat, lng)` sobre una grilla GeoTIFF decodificada,
 * ignorando píxeles NaN / NoData de forma segura.
 */
export function sampleGeoTiffBilinear(
  grid: DecodedGeoTiffGrid,
  points: LatLngPoint[],
): number[] {
  const [minLng, minLat, maxLng, maxLat] = grid.bbox;
  const spanLng = Math.max(1e-9, maxLng - minLng);
  const spanLat = Math.max(1e-9, maxLat - minLat);

  // Calcular media válida global como respaldo ante huecos aislados NoData
  let validSum = 0;
  let validCount = 0;
  const totalPixels = grid.width * grid.height;
  for (let i = 0; i < totalPixels; i++) {
    const v = Number(grid.values[i]);
    if (isValidElevationValue(v, grid.noDataValue)) {
      validSum += v;
      validCount++;
    }
  }
  const globalMean = validCount > 0 ? validSum / validCount : 0;

  const maxX = Math.max(0, grid.width - 1);
  const maxY = Math.max(0, grid.height - 1);

  return points.map((p) => {
    // En GeoTIFF Norte-Arriba: fila 0 = maxLat (Norte), fila height-1 = minLat (Sur)
    const u = Math.max(0, Math.min(1, (p.lng - minLng) / spanLng)) * maxX;
    const v = Math.max(0, Math.min(1, (maxLat - p.lat) / spanLat)) * maxY;

    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const x1 = Math.min(maxX, x0 + 1);
    const y1 = Math.min(maxY, y0 + 1);
    const fx = u - x0;
    const fy = v - y0;

    const corners = [
      { val: Number(grid.values[y0 * grid.width + x0]), w: (1 - fx) * (1 - fy) },
      { val: Number(grid.values[y0 * grid.width + x1]), w: fx * (1 - fy) },
      { val: Number(grid.values[y1 * grid.width + x0]), w: (1 - fx) * fy },
      { val: Number(grid.values[y1 * grid.width + x1]), w: fx * fy },
    ];

    let sumVal = 0;
    let sumW = 0;
    for (const c of corners) {
      if (isValidElevationValue(c.val, grid.noDataValue)) {
        sumVal += c.val * c.w;
        sumW += c.w;
      }
    }

    return sumW > 1e-6 ? sumVal / sumW : globalMean;
  });
}

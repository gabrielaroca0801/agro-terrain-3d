/**
 * Matemática Web Mercator (EPSG:3857), caché LRU de tiles DEM en memoria (máx. 64 tiles),
 * descarga en canvas offscreen con AbortSignal e interpolación bilineal de 4 píxeles vecinos.
 * CERO imports de React, Leaflet o Three.js.
 */

import type { LatLngPoint } from './types';

export interface TilePixelCoord {
  tx: number;
  ty: number;
  px: number;
  py: number;
}

export interface DecodedTileRaster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export class TileHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TileHttpError';
    this.status = status;
  }
}

const MAX_LAT_MERCATOR = 85.05112878;
const MAX_TILE_CACHE_SIZE = 64;

/** Caché LRU en memoria por sesión (Map mantiene orden de inserción) */
const tileCache = new Map<string, DecodedTileRaster>();

export function clearElevationTileCache(): void {
  tileCache.clear();
}

export function getElevationTileCacheSize(): number {
  return tileCache.size;
}

function getCachedTile(key: string): DecodedTileRaster | null {
  const existing = tileCache.get(key);
  if (!existing) return null;
  // Renovar posición como más reciente (LRU)
  tileCache.delete(key);
  tileCache.set(key, existing);
  return existing;
}

function putCachedTile(key: string, raster: DecodedTileRaster): void {
  if (tileCache.has(key)) {
    tileCache.delete(key);
  } else if (tileCache.size >= MAX_TILE_CACHE_SIZE) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey !== undefined) {
      tileCache.delete(oldestKey);
    }
  }
  tileCache.set(key, raster);
}

/**
 * Convierte (lat, lng) WGS84 a coordenadas de tile Web Mercator + posición sub-píxel
 * exacta (px, py) dentro del tile para interpolación bilineal.
 */
export function latLngToTilePixel(
  lat: number,
  lng: number,
  zoom: number,
  tileSize = 256,
): TilePixelCoord {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-MAX_LAT_MERCATOR, Math.min(MAX_LAT_MERCATOR, lat));
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;

  const xFloat = ((wrappedLng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const maxIndex = Math.max(0, n - 1);
  const tx = Math.max(0, Math.min(maxIndex, Math.floor(xFloat)));
  const ty = Math.max(0, Math.min(maxIndex, Math.floor(yFloat)));

  const fracX = Math.max(0, Math.min(1, xFloat - tx));
  const fracY = Math.max(0, Math.min(1, yFloat - ty));

  return {
    tx,
    ty,
    px: fracX * tileSize,
    py: fracY * tileSize,
  };
}

/**
 * Interpola bilinealmente el valor decodificado sobre los 4 píxeles vecinos de `imageData`,
 * aplicando clamp seguro en los bordes del tile.
 */
export function sampleBilinear(
  imageData: Pick<DecodedTileRaster, 'width' | 'height' | 'data'>,
  px: number,
  py: number,
  decodeFn: (r: number, g: number, b: number) => number,
): number {
  const maxX = Math.max(0, imageData.width - 1);
  const maxY = Math.max(0, imageData.height - 1);
  const cx = Math.max(0, Math.min(maxX, px));
  const cy = Math.max(0, Math.min(maxY, py));

  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(maxX, x0 + 1);
  const y1 = Math.min(maxY, y0 + 1);

  const fx = cx - x0;
  const fy = cy - y0;

  const readAt = (x: number, y: number): number => {
    const idx = (y * imageData.width + x) * 4;
    return decodeFn(imageData.data[idx], imageData.data[idx + 1], imageData.data[idx + 2]);
  };

  const v00 = readAt(x0, y0);
  const v10 = readAt(x1, y0);
  const v01 = readAt(x0, y1);
  const v11 = readAt(x1, y1);

  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  return top + (bot - top) * fy;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Consulta de elevación cancelada.');
    err.name = 'AbortError';
    throw err;
  }
}

async function decodeBlobToRaster(blob: Blob, signal?: AbortSignal): Promise<DecodedTileRaster> {
  throwIfAborted(signal);

  // Ruta rápida estándar con createImageBitmap + canvas offscreen
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      throwIfAborted(signal);
      const width = bitmap.width;
      const height = bitmap.height;

      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('No se pudo inicializar contexto 2D OffscreenCanvas.');
        ctx.drawImage(bitmap, 0, 0);
        const imgData = ctx.getImageData(0, 0, width, height);
        return { width, height, data: imgData.data };
      }

      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('No se pudo inicializar contexto 2D Canvas.');
        ctx.drawImage(bitmap, 0, 0);
        const imgData = ctx.getImageData(0, 0, width, height);
        return { width, height, data: imgData.data };
      }
    } finally {
      bitmap.close?.();
    }
  }

  // Fallback universal con HTMLImageElement (crossOrigin = "anonymous") + Canvas
  if (typeof document === 'undefined') {
    throw new Error('Entorno sin soporte de Canvas para decodificar tiles de elevación.');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      const onAbort = () => reject(Object.assign(new Error('Cancelado'), { name: 'AbortError' }));
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      el.onload = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve(el);
      };
      el.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('No se pudo decodificar la imagen del tile DEM.'));
      };
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No se pudo inicializar contexto 2D Canvas.');
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { width, height, data: imgData.data };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Descarga un tile raster de elevación con CORS, caché LRU (máx. 64 tiles) y soporte AbortSignal.
 * `cacheKey` permite omitir API keys de la clave de caché en memoria.
 */
export async function fetchElevationTileRaster(
  url: string,
  cacheKey: string,
  signal?: AbortSignal,
): Promise<DecodedTileRaster> {
  throwIfAborted(signal);
  const cached = getCachedTile(cacheKey);
  if (cached) return cached;

  const response = await fetch(url, { mode: 'cors', signal });
  if (!response.ok) {
    throw new TileHttpError(response.status, `Tile DEM HTTP ${response.status}`);
  }

  const blob = await response.blob();
  const raster = await decodeBlobToRaster(blob, signal);
  putCachedTile(cacheKey, raster);
  return raster;
}

/**
 * Calcula estadísticas resumidas (mín, máx, desnivel Δ y pendiente media %) a partir de
 * una lista de puntos geográficos y sus elevaciones en metros sobre el nivel del mar.
 */
export function computeElevationMetrics(
  points: LatLngPoint[],
  elevations: number[],
): {
  minElevation: number;
  maxElevation: number;
  deltaElevation: number;
  avgSlopePercent: number;
} {
  if (elevations.length === 0) {
    return { minElevation: 0, maxElevation: 0, deltaElevation: 0, avgSlopePercent: 0 };
  }

  let minE = Infinity;
  let maxE = -Infinity;
  for (const e of elevations) {
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
  }
  if (!Number.isFinite(minE) || !Number.isFinite(maxE)) {
    return { minElevation: 0, maxElevation: 0, deltaElevation: 0, avgSlopePercent: 0 };
  }

  const deltaElevation = Math.max(0, maxE - minE);

  // Ajuste de plano por mínimos cuadrados sobre coordenadas ENU locales (metros reales)
  // para obtener la pendiente media (%) sin depender de orientación ni diagonal del grid.
  let avgSlopePercent = 0;
  if (points.length >= 3 && points.length === elevations.length) {
    const refLat = points.reduce((s, p) => s + p.lat, 0) / points.length;
    const refLng = points.reduce((s, p) => s + p.lng, 0) / points.length;
    const metersPerDegLat = 111132.92 - 559.82 * Math.cos((2 * refLat * Math.PI) / 180);
    const metersPerDegLng = 111412.84 * Math.cos((refLat * Math.PI) / 180);

    const meanZ = elevations.reduce((s, z) => s + z, 0) / elevations.length;
    let sXX = 0;
    let sYY = 0;
    let sXY = 0;
    let sXZ = 0;
    let sYZ = 0;

    for (let i = 0; i < points.length; i++) {
      const dx = (points[i].lng - refLng) * metersPerDegLng;
      const dy = (points[i].lat - refLat) * metersPerDegLat;
      const dz = elevations[i] - meanZ;
      sXX += dx * dx;
      sYY += dy * dy;
      sXY += dx * dy;
      sXZ += dx * dz;
      sYZ += dy * dz;
    }

    const det = sXX * sYY - sXY * sXY;
    if (Math.abs(det) > 1e-6) {
      const gradX = (sYY * sXZ - sXY * sYZ) / det;
      const gradY = (sXX * sYZ - sXY * sXZ) / det;
      avgSlopePercent = Math.hypot(gradX, gradY) * 100;
    }
  }

  return {
    minElevation: Number(minE.toFixed(2)),
    maxElevation: Number(maxE.toFixed(2)),
    deltaElevation: Number(deltaElevation.toFixed(2)),
    avgSlopePercent: Number(avgSlopePercent.toFixed(1)),
  };
}

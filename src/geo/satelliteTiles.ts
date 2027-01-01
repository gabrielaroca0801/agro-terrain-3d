import { IMAGERY_LAYERS, type SatelliteImageryId } from './imagery/layers';
import type { GpsCoord, LocalFrame } from './types';

export type SatelliteBaseLayerId = 'esri' | 'opentopomap' | 'osm';

export interface SatelliteAlignmentOffset {
  /** Desfase Este-Oeste para calibrar ortorrectificación del fondo satelital (-10 a +10 m) */
  eastM: number;
  /** Desfase Norte-Sur para calibrar ortorrectificación del fondo satelital (-10 a +10 m) */
  northM: number;
}

export const DEFAULT_SATELLITE_ALIGNMENT: SatelliteAlignmentOffset = {
  eastM: 0,
  northM: 0,
};

export interface BaseLayerConfig {
  id: SatelliteBaseLayerId;
  label: string;
  url: string;
  attribution: string;
  maxNativeZoom: number;
  maxZoom: number;
}

/** Compatibilidad retroactiva con capas 2D anteriores */
export const SATELLITE_BASE_LAYERS: Record<SatelliteBaseLayerId, BaseLayerConfig> = {
  esri: {
    id: 'esri',
    label: 'Satélite (Esri)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: IMAGERY_LAYERS['esri-hd'].attribution,
    maxNativeZoom: 18,
    maxZoom: 22,
  },
  opentopomap: {
    id: 'opentopomap',
    label: 'Topográfico',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: IMAGERY_LAYERS.opentopomap.attribution,
    maxNativeZoom: 17,
    maxZoom: 22,
  },
  osm: {
    id: 'osm',
    label: 'Calles (OSM)',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: IMAGERY_LAYERS.osm.attribution,
    maxNativeZoom: 19,
    maxZoom: 22,
  },
};

/**
 * Aplica un desplazamiento visual en metros (Este, Norte) a una coordenada GPS para alinear
 * el lote con el fondo satelital ortorrectificado sin modificar las medidas reales del lote.
 */
export function shiftGpsByMeters(
  gps: GpsCoord,
  offset: SatelliteAlignmentOffset,
  frame: LocalFrame,
): GpsCoord {
  if (Math.abs(offset.eastM) < 1e-6 && Math.abs(offset.northM) < 1e-6) {
    return gps;
  }
  return {
    lat: gps.lat + offset.northM / frame.metersPerDegLat,
    lng: gps.lng + offset.eastM / frame.metersPerDegLng,
  };
}

/**
 * Invierte el desplazamiento de alineación satelital al arrastrar un vértice sobre el mapa.
 */
export function unshiftGpsByMeters(
  gps: GpsCoord,
  offset: SatelliteAlignmentOffset,
  frame: LocalFrame,
): GpsCoord {
  return shiftGpsByMeters(gps, { eastM: -offset.eastM, northM: -offset.northM }, frame);
}

/**
 * Convierte una coordenada GPS (lat, lng) a coordenadas fraccionales de tile Web Mercator (EPSG:3857).
 */
export function gpsToWebMercatorTile(gps: GpsCoord, zoom: number): { fx: number; fy: number } {
  const n = Math.pow(2, zoom);
  const latRad = (gps.lat * Math.PI) / 180;
  const fx = ((gps.lng + 180) / 360) * n;
  const fy =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { fx, fy };
}

export interface TileGridSpec {
  zoom: number;
  txMin: number;
  txMax: number;
  tyMin: number;
  tyMax: number;
  numTilesX: number;
  numTilesY: number;
}

/**
 * Calcula la cuadrícula mínima de tiles Web Mercator que cubre un conjunto de puntos GPS.
 */
export function computeTileGridForGpsPoints(points: GpsCoord[], zoom = 19): TileGridSpec {
  let minFx = Infinity;
  let maxFx = -Infinity;
  let minFy = Infinity;
  let maxFy = -Infinity;

  for (const pt of points) {
    const { fx, fy } = gpsToWebMercatorTile(pt, zoom);
    if (fx < minFx) minFx = fx;
    if (fx > maxFx) maxFx = fx;
    if (fy < minFy) minFy = fy;
    if (fy > maxFy) maxFy = fy;
  }

  const txMin = Math.floor(minFx);
  const txMax = Math.floor(maxFx);
  const tyMin = Math.floor(minFy);
  const tyMax = Math.floor(maxFy);

  return {
    zoom,
    txMin,
    txMax,
    tyMin,
    tyMax,
    numTilesX: Math.max(1, txMax - txMin + 1),
    numTilesY: Math.max(1, tyMax - tyMin + 1),
  };
}

/**
 * Calcula las coordenadas UV exactas (0..1, flipY = true de Three.js) para un punto GPS
 * sobre el canvas ensamblado de `grid`.
 */
export function computeVertexUvOnTileGrid(
  gps: GpsCoord,
  grid: TileGridSpec,
): { u: number; v: number } {
  const { fx, fy } = gpsToWebMercatorTile(gps, grid.zoom);
  const u = (fx - grid.txMin) / grid.numTilesX;
  const v = 1 - (fy - grid.tyMin) / grid.numTilesY;
  return { u, v };
}

/** Caché LRU en memoria de tiles satelitales decodificados por fuente (máx. 120 tiles) */
const MAX_IMAGERY_TILE_CACHE = 120;
const imageryTileCache = new Map<string, HTMLImageElement>();

function getCachedImageryTile(cacheKey: string): HTMLImageElement | null {
  const hit = imageryTileCache.get(cacheKey);
  if (!hit) return null;
  imageryTileCache.delete(cacheKey);
  imageryTileCache.set(cacheKey, hit);
  return hit;
}

function putCachedImageryTile(cacheKey: string, img: HTMLImageElement): void {
  if (imageryTileCache.has(cacheKey)) {
    imageryTileCache.delete(cacheKey);
  } else if (imageryTileCache.size >= MAX_IMAGERY_TILE_CACHE) {
    const oldest = imageryTileCache.keys().next().value;
    if (oldest !== undefined) imageryTileCache.delete(oldest);
  }
  imageryTileCache.set(cacheKey, img);
}

function loadCorsImage(
  url: string,
  cacheKey: string,
  timeoutMs = 8000,
): Promise<HTMLImageElement> {
  const cached = getCachedImageryTile(cacheKey);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => {
      reject(new Error(`Timeout cargando tile ${cacheKey}`));
    }, timeoutMs);

    img.onload = () => {
      window.clearTimeout(timer);
      putCachedImageryTile(cacheKey, img);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error(`Error de red/CORS cargando tile ${cacheKey}`));
    };
    img.src = url;
  });
}

export interface StitchedSatelliteTexture {
  canvas: HTMLCanvasElement;
  grid: TileGridSpec;
  sourceId: SatelliteImageryId;
  attribution: string;
  usedFallbackYear?: boolean;
}

/**
 * Detecta el tile gris "Map data not yet available" de Esri (casi 100% píxeles grises/blancos sin saturación).
 */
function isLikelyEsriPlaceholder(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const stepX = Math.max(4, Math.floor(width / 24));
  const stepY = Math.max(4, Math.floor(height / 24));
  let total = 0;
  let greyCount = 0;

  const data = ctx.getImageData(0, 0, width, height).data;
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const chroma = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
      if (chroma < 8 && r > 175 && g > 175 && b > 175) {
        greyCount++;
      }
      total++;
    }
  }
  return total > 0 && greyCount / total > 0.78;
}

async function fetchSourceCanvasAtZoom(
  sourceId: SatelliteImageryId,
  gpsCorners: GpsCoord[],
  zoom: number,
  useFallback = false,
): Promise<{ result: StitchedSatelliteTexture; isPlaceholder: boolean } | null> {
  const layer = IMAGERY_LAYERS[sourceId];
  const grid = computeTileGridForGpsPoints(gpsCorners, zoom);
  if (grid.numTilesX * grid.numTilesY > 25) {
    return null;
  }

  const tileSize = sourceId === 'maptiler-sat' ? 512 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = grid.numTilesX * tileSize;
  canvas.height = grid.numTilesY * tileSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#6d9258';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let usedFallbackYear = useFallback;
  const jobs: Promise<boolean>[] = [];

  for (let tx = grid.txMin; tx <= grid.txMax; tx++) {
    for (let ty = grid.tyMin; ty <= grid.tyMax; ty++) {
      const primaryUrl = layer.getTileUrl(grid.zoom, tx, ty, useFallback);
      if (!primaryUrl) return null;
      const cacheKey = `${sourceId}:${useFallback ? 'fb' : 'p'}:${grid.zoom}/${tx}/${ty}`;
      const drawX = (tx - grid.txMin) * tileSize;
      const drawY = (ty - grid.tyMin) * tileSize;

      jobs.push(
        loadCorsImage(primaryUrl, cacheKey)
          .catch(async () => {
            // Fallback automático 2025 -> 2024 para Sentinel-2 si responde 404
            if (!useFallback && layer.hasFallbackUrl) {
              const fbUrl = layer.getTileUrl(grid.zoom, tx, ty, true);
              if (fbUrl) {
                usedFallbackYear = true;
                return loadCorsImage(fbUrl, `${sourceId}:fb:${grid.zoom}/${tx}/${ty}`);
              }
            }
            throw new Error('Tile no disponible');
          })
          .then((img) => {
            ctx.drawImage(img, drawX, drawY, tileSize, tileSize);
            return true;
          })
          .catch(() => false),
      );
    }
  }

  const results = await Promise.all(jobs);
  if (results.filter(Boolean).length === 0) {
    return null;
  }

  // Verificar que el canvas no haya quedado taint por CORS antes de pasarlo a WebGL
  try {
    const isPlaceholder =
      sourceId === 'esri-hd' ? isLikelyEsriPlaceholder(ctx, canvas.width, canvas.height) : false;
    return {
      result: {
        canvas,
        grid,
        sourceId,
        attribution: layer.attribution,
        usedFallbackYear,
      },
      isPlaceholder,
    };
  } catch {
    return null;
  }
}

/**
 * Descarga y ensambla en un canvas offscreen la textura satelital 3D para cualquiera
 * de las 3 fuentes soportadas (`esri-hd`, `maptiler-sat`, `sentinel2-recent`),
 * con caché LRU por fuente, CORS anónimo y fallback automático.
 */
export async function fetchSatelliteTextureCanvas(
  sourceId: SatelliteImageryId,
  gpsCorners: GpsCoord[],
): Promise<StitchedSatelliteTexture | null> {
  if (typeof document === 'undefined' || gpsCorners.length === 0) return null;

  if (sourceId === 'sentinel2-recent') {
    for (let z = 14; z >= 12; z--) {
      const attempt = await fetchSourceCanvasAtZoom('sentinel2-recent', gpsCorners, z, false);
      if (attempt) return attempt.result;
    }
    return null;
  }

  if (sourceId === 'maptiler-sat') {
    for (let z = 18; z >= 15; z--) {
      const attempt = await fetchSourceCanvasAtZoom('maptiler-sat', gpsCorners, z, false);
      if (attempt) return attempt.result;
    }
    return null;
  }

  // Esri HD: desciende automáticamente si el zoom más alto devuelve placeholder gris
  let fallbackResult: StitchedSatelliteTexture | null = null;
  for (let z = 18; z >= 15; z--) {
    const attempt = await fetchSourceCanvasAtZoom('esri-hd', gpsCorners, z, false);
    if (!attempt) continue;
    if (!attempt.isPlaceholder) {
      return attempt.result;
    }
    fallbackResult = attempt.result;
  }

  return fallbackResult;
}

/** Alias retrocompatible para consumidores existentes */
export async function fetchEsriSatelliteCanvas(
  gpsCorners: GpsCoord[],
  preferredZoom = 18,
): Promise<StitchedSatelliteTexture | null> {
  if (typeof document === 'undefined' || gpsCorners.length === 0) return null;
  let fallbackResult: StitchedSatelliteTexture | null = null;
  for (let z = preferredZoom; z >= 15; z--) {
    const attempt = await fetchSourceCanvasAtZoom('esri-hd', gpsCorners, z, false);
    if (!attempt) continue;
    if (!attempt.isPlaceholder) return attempt.result;
    fallbackResult = attempt.result;
  }
  return fallbackResult;
}

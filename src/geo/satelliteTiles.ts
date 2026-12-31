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

export const SATELLITE_BASE_LAYERS: Record<SatelliteBaseLayerId, BaseLayerConfig> = {
  esri: {
    id: 'esri',
    label: 'Satélite (Esri)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution:
      'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    maxNativeZoom: 18,
    maxZoom: 22,
  },
  opentopomap: {
    id: 'opentopomap',
    label: 'Topográfico',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution:
      'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
    maxNativeZoom: 17,
    maxZoom: 22,
  },
  osm: {
    id: 'osm',
    label: 'Calles (OSM)',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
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

function loadCorsImage(url: string, timeoutMs = 8000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => {
      reject(new Error(`Timeout cargando tile ${url}`));
    }, timeoutMs);

    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error(`Error de red/CORS cargando tile ${url}`));
    };
    img.src = url;
  });
}

export interface StitchedSatelliteTexture {
  canvas: HTMLCanvasElement;
  grid: TileGridSpec;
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

async function fetchEsriCanvasAtZoom(
  gpsCorners: GpsCoord[],
  zoom: number,
): Promise<{ result: StitchedSatelliteTexture; isPlaceholder: boolean } | null> {
  const grid = computeTileGridForGpsPoints(gpsCorners, zoom);
  if (grid.numTilesX * grid.numTilesY > 25) {
    return null;
  }

  const tileSize = 256;
  const canvas = document.createElement('canvas');
  canvas.width = grid.numTilesX * tileSize;
  canvas.height = grid.numTilesY * tileSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#6d9258';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const jobs: Promise<boolean>[] = [];
  for (let tx = grid.txMin; tx <= grid.txMax; tx++) {
    for (let ty = grid.tyMin; ty <= grid.tyMax; ty++) {
      const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${grid.zoom}/${ty}/${tx}`;
      const drawX = (tx - grid.txMin) * tileSize;
      const drawY = (ty - grid.tyMin) * tileSize;

      jobs.push(
        loadCorsImage(url)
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
    const isPlaceholder = isLikelyEsriPlaceholder(ctx, canvas.width, canvas.height);
    return { result: { canvas, grid }, isPlaceholder };
  } catch {
    return null;
  }
}

/**
 * Descarga los tiles de Esri World Imagery para el bounding box del lote en un canvas offscreen
 * para usarlo como CanvasTexture en Three.js. Si el zoom solicitado devuelve el placeholder gris
 * de Esri, desciende automáticamente (18 -> 17 -> 16) hasta encontrar imagen satelital real.
 */
export async function fetchEsriSatelliteCanvas(
  gpsCorners: GpsCoord[],
  preferredZoom = 18,
): Promise<StitchedSatelliteTexture | null> {
  if (typeof document === 'undefined' || gpsCorners.length === 0) return null;

  let fallbackResult: StitchedSatelliteTexture | null = null;
  for (let z = preferredZoom; z >= 15; z--) {
    const attempt = await fetchEsriCanvasAtZoom(gpsCorners, z);
    if (!attempt) continue;
    if (!attempt.isPlaceholder) {
      return attempt.result;
    }
    fallbackResult = attempt.result;
  }

  return fallbackResult;
}

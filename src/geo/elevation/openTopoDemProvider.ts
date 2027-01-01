/**
 * Proveedor DEM bajo demanda OpenTopography (TypeScript puro — CERO imports de React/Leaflet/Three).
 * IMPORTANTE: NUNCA se dispara automáticamente al mover vértices o el mapa.
 * Incluye control de cuota deslizante de 24 h (límite oficial: 50 jobs / 24h) en localStorage,
 * decodificación GeoTIFF en memoria, caché por bounding box y enlace directo de descarga
 * si el navegador bloquea CORS.
 */

import { getApiKey } from './apiKeys';
import {
  decodeGeoTiffArrayBuffer,
  sampleGeoTiffBilinear,
  type DecodedGeoTiffGrid,
} from './geotiffSampler';
import { computeElevationMetrics } from './tileMath';
import type { ElevationProvider, ElevationResult, LatLngPoint } from './types';

export type OpenTopoDatasetType = 'COP30' | 'USGS10m';

export const OPENTOPO_DAILY_LIMIT = 50;
export const OPENTOPO_WARN_THRESHOLD = 48;
const QUOTA_STORAGE_KEY = 'agro_opentopo_quota_timestamps';
const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface OpenTopoQuotaStatus {
  used: number;
  limit: number;
  remaining: number;
  isNearLimit: boolean;
  isBlocked: boolean;
}

export class OpenTopoFetchError extends Error {
  readonly downloadUrl?: string;
  readonly isCorsOrNetwork: boolean;

  constructor(message: string, opts?: { downloadUrl?: string; isCorsOrNetwork?: boolean }) {
    super(message);
    this.name = 'OpenTopoFetchError';
    this.downloadUrl = opts?.downloadUrl;
    this.isCorsOrNetwork = Boolean(opts?.isCorsOrNetwork);
  }
}

function readQuotaTimestamps(now = Date.now()): number[] {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = now - WINDOW_MS;
    return parsed.filter((ts): ts is number => typeof ts === 'number' && ts >= cutoff && ts <= now + 60000);
  } catch {
    return [];
  }
}

function writeQuotaTimestamps(timestamps: number[]): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(timestamps));
  } catch {
    // Ignorar cuota de storage
  }
}

export function getOpenTopoQuotaStatus(now = Date.now()): OpenTopoQuotaStatus {
  const valid = readQuotaTimestamps(now);
  const used = valid.length;
  return {
    used,
    limit: OPENTOPO_DAILY_LIMIT,
    remaining: Math.max(0, OPENTOPO_DAILY_LIMIT - used),
    isNearLimit: used >= OPENTOPO_WARN_THRESHOLD,
    isBlocked: used >= OPENTOPO_DAILY_LIMIT,
  };
}

export function recordOpenTopoQuotaUse(now = Date.now()): OpenTopoQuotaStatus {
  const valid = readQuotaTimestamps(now);
  valid.push(now);
  writeQuotaTimestamps(valid);
  return getOpenTopoQuotaStatus(now);
}

export function clearOpenTopoQuotaHistory(): void {
  writeQuotaTimestamps([]);
}

/**
 * Construye la URL oficial de OpenTopography para un dataset (`COP30` global o `USGS10m` EE. UU.).
 * Expande ligeramente el bbox si el lote es muy pequeño para que el GeoTIFF tenga suficientes píxeles.
 */
export function buildOpenTopoGeoTiffUrl(
  dataset: OpenTopoDatasetType,
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  apiKey: string,
): { url: string; paddedBbox: [number, number, number, number] } {
  // OpenTopography requiere un área mínima razonable (~0.002° ~ 220m) para devolver un GeoTIFF válido
  const minSpan = dataset === 'USGS10m' ? 0.0012 : 0.0025;
  const centerLat = (bbox.minLat + bbox.maxLat) * 0.5;
  const centerLng = (bbox.minLng + bbox.maxLng) * 0.5;
  const halfLat = Math.max((bbox.maxLat - bbox.minLat) * 0.55, minSpan * 0.5);
  const halfLng = Math.max((bbox.maxLng - bbox.minLng) * 0.55, minSpan * 0.5);

  const south = Number((centerLat - halfLat).toFixed(6));
  const north = Number((centerLat + halfLat).toFixed(6));
  const west = Number((centerLng - halfLng).toFixed(6));
  const east = Number((centerLng + halfLng).toFixed(6));

  const encodedKey = encodeURIComponent(apiKey);
  const url =
    dataset === 'USGS10m'
      ? `https://portal.opentopography.org/API/usgsdem?datasetName=USGS10m&south=${south}&north=${north}&west=${west}&east=${east}&outputFormat=GTiff&API_Key=${encodedKey}`
      : `https://portal.opentopography.org/API/globaldem?demtype=COP30&south=${south}&north=${north}&west=${west}&east=${east}&outputFormat=GTiff&API_Key=${encodedKey}`;

  return { url, paddedBbox: [west, south, east, north] };
}

/** Caché en memoria por dataset + bbox para evitar gastar jobs duplicados en la misma sesión */
const openTopoRasterCache = new Map<string, DecodedGeoTiffGrid>();

export function clearOpenTopoCache(): void {
  openTopoRasterCache.clear();
}

function computePointsBbox(points: LatLngPoint[]): {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
} {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  return { minLat, maxLat, minLng, maxLng };
}

/**
 * Consulta explícita (bajo demanda) a OpenTopography DEM (`COP30` o `USGS10m`).
 */
export async function sampleOpenTopoDemOnDemand(
  points: LatLngPoint[],
  options?: {
    dataset?: OpenTopoDatasetType;
    signal?: AbortSignal;
  },
): Promise<ElevationResult> {
  const dataset: OpenTopoDatasetType = options?.dataset ?? 'COP30';
  const apiKey = getApiKey('opentopography');
  if (!apiKey) {
    throw new OpenTopoFetchError(
      'OpenTopography requiere una API key gratuita ($0). Configúrala en "API Keys ($0)".',
      { isCorsOrNetwork: false },
    );
  }

  if (points.length === 0) {
    return {
      elevations: [],
      minElevation: 0,
      maxElevation: 0,
      deltaElevation: 0,
      avgSlopePercent: 0,
      sourceId: 'opentopo-dem',
      sourceName: `OpenTopography ${dataset}`,
      resolutionLabel: dataset === 'USGS10m' ? '10 m (USGS 3DEP)' : '30 m (Copernicus GLO-30)',
      attribution: 'OpenTopography / Copernicus GLO-30 (ESA) o USGS 3DEP',
    };
  }

  const bbox = computePointsBbox(points);
  const { url, paddedBbox } = buildOpenTopoGeoTiffUrl(dataset, bbox, apiKey);
  const cacheKey = `${dataset}:${paddedBbox.map((v) => v.toFixed(4)).join(',')}`;

  let decoded = openTopoRasterCache.get(cacheKey) ?? null;

  if (!decoded) {
    const quota = getOpenTopoQuotaStatus();
    if (quota.isBlocked) {
      throw new OpenTopoFetchError(
        `Alcanzaste el límite gratuito de OpenTopography (${quota.used}/${quota.limit} jobs en 24 h).`,
        { downloadUrl: url, isCorsOrNetwork: false },
      );
    }

    let response: Response;
    try {
      response = await fetch(url, { mode: 'cors', signal: options?.signal });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new OpenTopoFetchError(
        'El navegador bloqueó la descarga directa desde OpenTopography (CORS/red). Puedes descargar el .tif manualmente en una nueva pestaña.',
        { downloadUrl: url, isCorsOrNetwork: true },
      );
    }

    if (!response.ok) {
      throw new OpenTopoFetchError(
        `OpenTopography respondió HTTP ${response.status}. Verifica tu API key o cuota diaria.`,
        { downloadUrl: url, isCorsOrNetwork: false },
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/html') || contentType.includes('application/json') || contentType.includes('text/plain')) {
      const errText = (await response.text()).slice(0, 180);
      throw new OpenTopoFetchError(
        `OpenTopography no devolvió un GeoTIFF válido (${errText || 'respuesta de texto'}).`,
        { downloadUrl: url, isCorsOrNetwork: false },
      );
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength < 64) {
      throw new OpenTopoFetchError('El archivo GeoTIFF recibido de OpenTopography está vacío.', {
        downloadUrl: url,
        isCorsOrNetwork: false,
      });
    }

    decoded = await decodeGeoTiffArrayBuffer(buffer, paddedBbox);
    openTopoRasterCache.set(cacheKey, decoded);
    recordOpenTopoQuotaUse();
  }

  const elevations = sampleGeoTiffBilinear(decoded, points);
  const stats = computeElevationMetrics(points, elevations);

  return {
    elevations,
    ...stats,
    sourceId: 'opentopo-dem',
    sourceName: `OpenTopography ${dataset}`,
    resolutionLabel: dataset === 'USGS10m' ? '10 m (USGS 3DEP)' : '30 m (Copernicus GLO-30)',
    attribution: 'OpenTopography / Copernicus GLO-30 (ESA) o USGS 3DEP',
  };
}

export const openTopoDemProvider: ElevationProvider = {
  id: 'opentopo-dem',
  name: 'OpenTopography DEM (Bajo demanda)',
  resolutionLabel: '30 m COP30 / 10 m USGS',
  attribution: 'OpenTopography / Copernicus GLO-30 (ESA) o USGS 3DEP',
  requiresApiKey: true,
  isAvailable: () => Boolean(getApiKey('opentopography')),
  sampleGrid: (points, options) =>
    sampleOpenTopoDemOnDemand(points, { dataset: 'COP30', signal: options?.signal }),
};

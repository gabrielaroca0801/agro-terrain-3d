import { ProbeTimeoutError, fetchJsonWithTimeout, isCallerAbortError } from '../http';
import type { GeoBbox, Usgs3depProductItem, Usgs3depResult } from '../types';

/**
 * Comprueba si el centroide cae en EE. UU. (CONUS, Alaska, Hawái o Puerto Rico).
 */
export function isInUnitedStates(lat: number, lng: number): boolean {
  const isConus = lat >= 24 && lat <= 50 && lng >= -125 && lng <= -66;
  const isAlaska = lat >= 51 && lat <= 72 && lng >= -179 && lng <= -129;
  const isHawaii = lat >= 18.5 && lat <= 22.5 && lng >= -161 && lng <= -154.5;
  const isPuertoRico = lat >= 17.8 && lat <= 18.6 && lng >= -67.4 && lng <= -65.2;
  return isConus || isAlaska || isHawaii || isPuertoRico;
}

interface TnmProductsResponse {
  total?: number;
  items?: Array<{
    title?: string;
    format?: string;
    publicationDate?: string;
    downloadURL?: string;
    moreInfo?: string;
  }>;
}

/**
 * Sonda 4: Detector oficial USGS 3DEP (< 1 m LiDAR / DEM 1m en AWS Open Data)
 * vía The National Map API ($0 sin API key). No hace fetch fuera de EE. UU.
 */
export async function probeUsgs3dep(
  centroid: { lat: number; lng: number },
  bbox: GeoBbox,
  signal?: AbortSignal,
): Promise<Usgs3depResult> {
  if (!isInUnitedStates(centroid.lat, centroid.lng)) {
    return {
      status: 'out-of-coverage',
      totalProducts: 0,
      lidarCount: 0,
      dem1mCount: 0,
      products: [],
      message: 'Solo cobertura EE. UU. (CONUS, AK, HI, PR).',
    };
  }

  const pad = 0.0005;
  const bboxParam = [
    (bbox.minLng - pad).toFixed(6),
    (bbox.minLat - pad).toFixed(6),
    (bbox.maxLng + pad).toFixed(6),
    (bbox.maxLat + pad).toFixed(6),
  ].join(',');

  const url =
    `https://tnmaccess.nationalmap.gov/api/v1/products` +
    `?datasets=Lidar%20Point%20Cloud%20(LPC),Digital%20Elevation%20Model%20(DEM)%201%20meter` +
    `&bbox=${bboxParam}&max=6&outputFormat=JSON`;

  try {
    const json = await fetchJsonWithTimeout<TnmProductsResponse>(url, signal);
    const items = Array.isArray(json.items) ? json.items : [];
    const total = typeof json.total === 'number' ? json.total : items.length;

    if (total === 0 && items.length === 0) {
      return {
        status: 'none-found',
        totalProducts: 0,
        lidarCount: 0,
        dem1mCount: 0,
        products: [],
        message: 'Sin productos USGS 3DEP (LiDAR / DEM 1m) indexados en este cuadrante.',
      };
    }

    const products: Usgs3depProductItem[] = items.map((it) => ({
      title: String(it.title ?? 'Producto USGS 3DEP').trim(),
      format: it.format ? String(it.format) : undefined,
      publicationDate: it.publicationDate ? String(it.publicationDate).slice(0, 10) : undefined,
      url: it.moreInfo ?? it.downloadURL,
    }));

    const lidarCount = products.filter((p) =>
      `${p.title} ${p.format ?? ''}`.toLowerCase().match(/lidar|lpc|laz|las/),
    ).length;
    const dem1mCount = Math.max(0, products.length - lidarCount);

    return {
      status: 'ok',
      totalProducts: total,
      lidarCount,
      dem1mCount,
      products,
    };
  } catch (err) {
    if (isCallerAbortError(err, signal)) throw err;
    if (err instanceof ProbeTimeoutError) {
      return {
        status: 'timeout',
        totalProducts: 0,
        lidarCount: 0,
        dem1mCount: 0,
        products: [],
        message: 'USGS The National Map tardó demasiado en responder.',
      };
    }
    return {
      status: 'error',
      totalProducts: 0,
      lidarCount: 0,
      dem1mCount: 0,
      products: [],
      message: 'No se pudo consultar la API de USGS 3DEP.',
    };
  }
}

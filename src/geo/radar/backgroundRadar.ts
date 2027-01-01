/**
 * Motor de Radar Automático en Segundo Plano (TypeScript puro — CERO imports de React/Leaflet/Three).
 * - Ejecuta las 4 sondas en paralelo con Promise.allSettled y timeout estricto de 6.5 s por sonda.
 * - Caché espacial en memoria (Map) + sessionStorage agrupada por zona (~110 m, 3 decimales).
 * - Soporta cancelación inmediata vía AbortSignal y re-escaneo manual ignorando caché.
 */

import { isCallerAbortError } from './http';
import { probeEsriImageryDate } from './probes/esriImageryDateProbe';
import { probeIgacColombia } from './probes/igacColombiaProbe';
import { probeOpenTopographyCatalog } from './probes/openTopographyCatalogProbe';
import { probeUsgs3dep } from './probes/usgs3depProbe';
import type { GeoBbox, RadarScanReport } from './types';

export * from './types';
export { parseEsriCaptureDate, selectBestEsriImageryRecord } from './probes/esriImageryDateProbe';
export { isInColombia } from './probes/igacColombiaProbe';
export { isInUnitedStates } from './probes/usgs3depProbe';

const SESSION_PREFIX = 'agro_radar_zone_v1:';
const memoryCache = new Map<string, RadarScanReport>();

/**
 * Clave espacial agrupada a 3 decimales (~110 m) para evitar peticiones repetitivas
 * cuando el usuario ajusta pequeños centímetros o cambia controles de siembra/estructura.
 */
export function buildRadarZoneKey(lat: number, lng: number): string {
  return `${lat.toFixed(3)},${lng.toFixed(3)}`;
}

function readZoneCache(zoneKey: string): RadarScanReport | null {
  const mem = memoryCache.get(zoneKey);
  if (mem) return { ...mem, fromCache: true };

  if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${zoneKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RadarScanReport;
    if (parsed && parsed.zoneKey === zoneKey && parsed.esri && parsed.igac) {
      memoryCache.set(zoneKey, parsed);
      return { ...parsed, fromCache: true };
    }
  } catch {
    // Ignorar caché corrupta
  }
  return null;
}

function writeZoneCache(report: RadarScanReport): void {
  memoryCache.set(report.zoneKey, report);
  if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(`${SESSION_PREFIX}${report.zoneKey}`, JSON.stringify(report));
  } catch {
    // Ignorar límite de cuota de sessionStorage
  }
}

export function invalidateRadarZoneCache(zoneKey?: string): void {
  if (zoneKey) {
    memoryCache.delete(zoneKey);
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      try {
        window.sessionStorage.removeItem(`${SESSION_PREFIX}${zoneKey}`);
      } catch {
        // ignore
      }
    }
    return;
  }
  memoryCache.clear();
}

export interface RadarScanOptions {
  signal?: AbortSignal;
  forceRefresh?: boolean;
}

/**
 * Ejecuta un escaneo de cobertura y precisión en segundo plano sin bloquear el hilo principal.
 */
export async function scanCoverageRadar(
  centroid: { lat: number; lng: number },
  bbox: GeoBbox,
  options: RadarScanOptions = {},
): Promise<RadarScanReport> {
  const { signal, forceRefresh = false } = options;
  const zoneKey = buildRadarZoneKey(centroid.lat, centroid.lng);

  if (forceRefresh) {
    invalidateRadarZoneCache(zoneKey);
  } else {
    const cached = readZoneCache(zoneKey);
    if (cached) return cached;
  }

  if (signal?.aborted) {
    throw Object.assign(new Error('Radar cancelado'), { name: 'AbortError' });
  }

  const [esriRes, igacRes, otRes, usgsRes] = await Promise.allSettled([
    probeEsriImageryDate(centroid, bbox, signal),
    probeIgacColombia(centroid, signal),
    probeOpenTopographyCatalog(bbox, signal),
    probeUsgs3dep(centroid, bbox, signal),
  ]);

  if (signal?.aborted) {
    throw Object.assign(new Error('Radar cancelado'), { name: 'AbortError' });
  }

  // Si alguna sonda se rechazó por cancelación del llamador, propagar AbortError limpiamente
  for (const res of [esriRes, igacRes, otRes, usgsRes]) {
    if (res.status === 'rejected' && isCallerAbortError(res.reason, signal)) {
      throw res.reason;
    }
  }

  const report: RadarScanReport = {
    zoneKey,
    scannedAt: new Date().toISOString(),
    centroid,
    bbox,
    esri:
      esriRes.status === 'fulfilled'
        ? esriRes.value
        : { status: 'error', isOutdated: false, message: 'No disponible.' },
    igac:
      igacRes.status === 'fulfilled'
        ? igacRes.value
        : { status: 'cors-blocked', products: [], message: 'No disponible.' },
    opentopo:
      otRes.status === 'fulfilled'
        ? otRes.value
        : { status: 'error', datasets: [], lidarCount: 0, rasterCount: 0, message: 'No disponible.' },
    usgs3dep:
      usgsRes.status === 'fulfilled'
        ? usgsRes.value
        : {
            status: 'error',
            totalProducts: 0,
            lidarCount: 0,
            dem1mCount: 0,
            products: [],
            message: 'No disponible.',
          },
    fromCache: false,
  };

  writeZoneCache(report);
  return report;
}

/**
 * Genera una recomendación agronómica/topográfica inteligente según tamaño del lote
 * y cobertura encontrada por el radar.
 */
export function buildRadarRecommendation(
  report: RadarScanReport | null,
  isSmallPlot: boolean,
): string {
  if (!report) {
    return 'Escaneando cobertura satelital y altimétrica de la zona en segundo plano...';
  }

  const hasUsgs = report.usgs3dep.status === 'ok' && report.usgs3dep.totalProducts > 0;
  const hasLidar = report.opentopo.status === 'ok' && report.opentopo.lidarCount > 0;
  const hasIgac = report.igac.status === 'ok' && report.igac.products.length > 0;

  if (hasUsgs) {
    return `Cobertura USGS 3DEP (< 1 m) disponible (${report.usgs3dep.totalProducts} productos en AWS Open Data): ideal para micro-relieve de alta precisión en el Bloque 3.`;
  }
  if (hasLidar) {
    return `Se detectaron ${report.opentopo.lidarCount} vuelos LiDAR abiertos en OpenTopography: puedes descargar el DEM fino para máxima fidelidad 3D.`;
  }
  if (isSmallPlot) {
    if (hasIgac) {
      return "Lote pequeño (< 60 m) con productos IGAC disponibles en Colombia en Mapas. Para replanteo inmediato al centímetro, usa 'Terreno Plano 0%' o Calibración de Campo.";
    }
    return "Lote pequeño sin LiDAR abierto en esta vereda: usa 'Terreno Plano 0%' o Calibración de Campo para precisión al centímetro.";
  }
  if (report.esri.isOutdated) {
    return 'Lote amplio con imagen Esri de más de 3 años: alterna a MapTiler Satélite HD o Sentinel-2 2025 para verificar cambios recientes y usa MapTiler/AWS DEM 30 m para tendencia de ladera.';
  }
  return 'Lote mediano/grande apto para relieve satelital MapTiler Terrain-RGB o AWS Terrarium 30 m (con suavizado DEM al gusto).';
}

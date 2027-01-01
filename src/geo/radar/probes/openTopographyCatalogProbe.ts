import { ProbeTimeoutError, fetchJsonWithTimeout, isCallerAbortError } from '../http';
import type { GeoBbox, OpenTopoCatalogResult, OpenTopoDatasetItem } from '../types';

interface OpenTopoCatalogResponse {
  Datasets?: Array<{
    Dataset?: {
      name?: string;
      shortName?: string;
      dataFormat?: string | { name?: string };
      temporalCoverage?: string;
      identifier?: { value?: string } | string;
      url?: string;
      description?: string;
    };
    name?: string;
    shortName?: string;
    dataFormat?: string;
    temporalCoverage?: string;
    url?: string;
  }>;
}

/**
 * Sonda 3: Radar global de catálogo OpenTopography (solo metadatos `otCatalog`).
 * NO consume cuota de procesamiento (50 jobs/24h).
 */
export async function probeOpenTopographyCatalog(
  bbox: GeoBbox,
  signal?: AbortSignal,
): Promise<OpenTopoCatalogResult> {
  // Asegurar bbox mínimo de ~100 m para que el catálogo espacial intercepte vuelos cercanos
  const pad = 0.0005;
  const minx = (bbox.minLng - pad).toFixed(6);
  const maxx = (bbox.maxLng + pad).toFixed(6);
  const miny = (bbox.minLat - pad).toFixed(6);
  const maxy = (bbox.maxLat + pad).toFixed(6);

  const url =
    `https://portal.opentopography.org/API/otCatalog` +
    `?minx=${minx}&maxx=${maxx}&miny=${miny}&maxy=${maxy}` +
    `&detailFormat=json&include_federated=true`;

  try {
    const json = await fetchJsonWithTimeout<OpenTopoCatalogResponse>(url, signal);
    const rawList = Array.isArray(json.Datasets) ? json.Datasets : [];
    if (rawList.length === 0) {
      return {
        status: 'none-found',
        datasets: [],
        lidarCount: 0,
        rasterCount: 0,
        message: 'Sin vuelos LiDAR ni rasters finos abiertos en OpenTopography para esta zona.',
      };
    }

    const datasets: OpenTopoDatasetItem[] = [];
    for (const entry of rawList) {
      const ds = entry.Dataset ?? entry;
      const name = String(ds.name ?? ds.shortName ?? '').trim();
      if (!name) continue;

      const formatStr =
        typeof ds.dataFormat === 'string'
          ? ds.dataFormat
          : typeof ds.dataFormat === 'object' && ds.dataFormat?.name
            ? ds.dataFormat.name
            : '';
      const combined = `${name} ${formatStr}`.toLowerCase();
      const isLidar =
        combined.includes('lidar') ||
        combined.includes('point cloud') ||
        combined.includes('laz') ||
        combined.includes('las');

      const yearMatch = String(ds.temporalCoverage ?? name).match(/(19|20)\d{2}/);
      const shortName = ds.shortName ? String(ds.shortName).trim() : '';
      const urlCandidate =
        typeof ds.url === 'string' && /^https?:\/\//i.test(ds.url)
          ? ds.url
          : shortName
            ? `https://portal.opentopography.org/datasetMetadata?otCollectionID=${encodeURIComponent(shortName)}`
            : 'https://portal.opentopography.org/datasets';

      datasets.push({
        name,
        kind: isLidar ? 'LiDAR' : 'Raster',
        resolution: isLidar ? 'Nube de puntos / <1m' : 'DEM Raster',
        year: yearMatch ? yearMatch[0] : undefined,
        url: urlCandidate,
      });
    }

    if (datasets.length === 0) {
      return {
        status: 'none-found',
        datasets: [],
        lidarCount: 0,
        rasterCount: 0,
        message: 'Sin vuelos LiDAR ni DEM finos disponibles en OpenTopography.',
      };
    }

    const lidarCount = datasets.filter((d) => d.kind === 'LiDAR').length;
    const rasterCount = datasets.length - lidarCount;

    return {
      status: 'ok',
      datasets: datasets.slice(0, 6),
      lidarCount,
      rasterCount,
    };
  } catch (err) {
    if (isCallerAbortError(err, signal)) throw err;
    if (err instanceof ProbeTimeoutError) {
      return {
        status: 'timeout',
        datasets: [],
        lidarCount: 0,
        rasterCount: 0,
        message: 'OpenTopography tardó demasiado en responder.',
      };
    }
    return {
      status: 'error',
      datasets: [],
      lidarCount: 0,
      rasterCount: 0,
      message: 'No se pudo consultar el catálogo de OpenTopography (red/CORS).',
    };
  }
}

import { computeElevationMetrics } from './tileMath';
import type { ElevationProvider, ElevationResult } from './types';

const OPEN_METEO_BATCH_LIMIT = 100;

/**
 * Proveedor Open-Meteo Elevation (~90 m Copernicus DEM).
 * Conservado exclusivamente como respaldo automático si fallan los tiles raster por red/CORS.
 */
export const openMeteoFallbackProvider: ElevationProvider = {
  id: 'open-meteo',
  name: 'Open-Meteo 90m · Respaldo',
  resolutionLabel: '~90 m (Respaldo)',
  attribution: 'Open-Meteo Elevation API (Copernicus DEM GLO-90)',
  requiresApiKey: false,
  isAvailable: () => true,

  async sampleGrid(points, options): Promise<ElevationResult> {
    if (points.length === 0) {
      return {
        elevations: [],
        minElevation: 0,
        maxElevation: 0,
        deltaElevation: 0,
        avgSlopePercent: 0,
        sourceId: this.id,
        sourceName: this.name,
        resolutionLabel: this.resolutionLabel,
        attribution: this.attribution,
        fallbackUsed: true,
      };
    }

    const elevations: number[] = [];

    for (let offset = 0; offset < points.length; offset += OPEN_METEO_BATCH_LIMIT) {
      const slice = points.slice(offset, offset + OPEN_METEO_BATCH_LIMIT);
      const lats = slice.map((p) => p.lat.toFixed(6)).join(',');
      const lngs = slice.map((p) => p.lng.toFixed(6)).join(',');
      const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;

      const timeoutCtrl = new AbortController();
      const onParentAbort = () => timeoutCtrl.abort();
      if (options?.signal) {
        if (options.signal.aborted) {
          throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
        }
        options.signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const timer = setTimeout(() => timeoutCtrl.abort(), 10000);

      try {
        const response = await fetch(url, { signal: timeoutCtrl.signal });
        if (!response.ok) {
          throw new Error(`Open-Meteo respondió con estado ${response.status}`);
        }
        const json = (await response.json()) as { elevation?: number[] };
        if (!Array.isArray(json.elevation) || json.elevation.length !== slice.length) {
          throw new Error('Respuesta inesperada de altitudes en Open-Meteo.');
        }
        elevations.push(...json.elevation);
      } finally {
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', onParentAbort);
      }
    }

    const stats = computeElevationMetrics(points, elevations);

    return {
      elevations,
      ...stats,
      sourceId: this.id,
      sourceName: this.name,
      resolutionLabel: this.resolutionLabel,
      attribution: this.attribution,
      fallbackUsed: true,
    };
  },
};

import { getApiKey } from './apiKeys';
import {
  computeElevationMetrics,
  fetchElevationTileRaster,
  latLngToTilePixel,
  sampleBilinear,
  type DecodedTileRaster,
} from './tileMath';
import type { ElevationProvider, ElevationResult } from './types';

const MAPTILER_MAX_ZOOM = 14;

/**
 * Fórmula oficial Terrain-RGB v2 (Mapbox/MapTiler) -> metros sobre el nivel del mar.
 */
export function decodeTerrainRgbV2(r: number, g: number, b: number): number {
  return -10000 + (r * 65536 + g * 256 + b) * 0.1;
}

/**
 * Proveedor MapTiler Terrain-RGB v2 (plan gratuito $0 con API key BYOK o .env.local).
 * Lee dinámicamente img.width / img.height (típicamente 512px) y aplica interpolación bilineal.
 */
export const maptilerRgbProvider: ElevationProvider = {
  id: 'maptiler-rgb',
  name: 'MapTiler Terrain-RGB · 30m/5m',
  resolutionLabel: '30 m / 5 m (Terrain-RGB v2)',
  attribution: '© MapTiler © OpenStreetMap contributors',
  requiresApiKey: true,
  isAvailable: () => Boolean(getApiKey('maptiler')),

  async sampleGrid(points, options): Promise<ElevationResult> {
    const apiKey = getApiKey('maptiler');
    if (!apiKey) {
      throw new Error('MapTiler requiere una API key gratuita ($0). Configúrala en "API Keys ($0)".');
    }

    const signal = options?.signal;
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
      };
    }

    const zoom = MAPTILER_MAX_ZOOM;
    const baseCoords = points.map((p) => latLngToTilePixel(p.lat, p.lng, zoom, 512));
    const uniqueTiles = new Map<string, { tx: number; ty: number }>();
    for (const c of baseCoords) {
      const key = `${zoom}/${c.tx}/${c.ty}`;
      if (!uniqueTiles.has(key)) {
        uniqueTiles.set(key, { tx: c.tx, ty: c.ty });
      }
    }

    const loadedTiles = new Map<string, DecodedTileRaster>();
    await Promise.all(
      Array.from(uniqueTiles.entries()).map(async ([key, { tx, ty }]) => {
        const url = `https://api.maptiler.com/tiles/terrain-rgb-v2/${zoom}/${tx}/${ty}.webp?key=${encodeURIComponent(apiKey)}`;
        // La clave de caché nunca almacena la API key
        const raster = await fetchElevationTileRaster(url, `maptiler:${key}`, signal);
        loadedTiles.set(key, raster);
      }),
    );

    const elevations = points.map((p, idx) => {
      const base = baseCoords[idx];
      const raster = loadedTiles.get(`${zoom}/${base.tx}/${base.ty}`);
      if (!raster) return 0;

      // Escalar dinámicamente al tamaño real del tile descargado (512px o 256px)
      const pixelCoord = latLngToTilePixel(p.lat, p.lng, zoom, raster.width);
      const px = pixelCoord.px;
      const py = (pixelCoord.py / raster.width) * raster.height;
      return sampleBilinear(raster, px, py, decodeTerrainRgbV2);
    });

    const stats = computeElevationMetrics(points, elevations);

    return {
      elevations,
      ...stats,
      sourceId: this.id,
      sourceName: this.name,
      resolutionLabel: this.resolutionLabel,
      attribution: this.attribution,
    };
  },
};

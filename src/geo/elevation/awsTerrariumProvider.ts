import {
  TileHttpError,
  computeElevationMetrics,
  fetchElevationTileRaster,
  latLngToTilePixel,
  sampleBilinear,
  type DecodedTileRaster,
} from './tileMath';
import type { ElevationProvider, ElevationResult } from './types';

const TERRARIUM_BASE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const PRIMARY_ZOOM = 14;
const FALLBACK_ZOOM = 13;

/**
 * Fórmula oficial Mapzen/Tilezen Terrarium RGB -> metros sobre el nivel del mar.
 */
export function decodeTerrariumRgb(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Proveedor gratuito sin API key: AWS Open Data / Tilezen Terrarium (~30 m).
 * Descarga tiles PNG a zoom 14 (con fallback automático a zoom 13 si un tile responde 404)
 * y aplica interpolación bilineal sobre los 4 píxeles vecinos.
 */
export const awsTerrariumProvider: ElevationProvider = {
  id: 'aws-terrarium',
  name: 'AWS Terrarium 30m · Gratis',
  resolutionLabel: '~30 m (Tilezen/SRTM)',
  attribution: 'Datos de elevación: AWS Open Data / Tilezen (SRTM/NED/GMTED)',
  requiresApiKey: false,
  isAvailable: () => true,

  async sampleGrid(points, options): Promise<ElevationResult> {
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

    // Identificar tiles únicos necesarios a zoom 14
    const tileCoordsAtZ14 = points.map((p) => latLngToTilePixel(p.lat, p.lng, PRIMARY_ZOOM, 256));
    const uniqueZ14Keys = new Map<string, { tx: number; ty: number }>();
    for (const c of tileCoordsAtZ14) {
      const key = `${PRIMARY_ZOOM}/${c.tx}/${c.ty}`;
      if (!uniqueZ14Keys.has(key)) {
        uniqueZ14Keys.set(key, { tx: c.tx, ty: c.ty });
      }
    }

    const loadedTiles = new Map<string, { zoom: number; raster: DecodedTileRaster }>();
    let usedFallbackZ13 = false;

    await Promise.all(
      Array.from(uniqueZ14Keys.entries()).map(async ([key, { tx, ty }]) => {
        const url14 = `${TERRARIUM_BASE_URL}/${PRIMARY_ZOOM}/${tx}/${ty}.png`;
        try {
          const raster = await fetchElevationTileRaster(url14, `aws:${key}`, signal);
          loadedTiles.set(key, { zoom: PRIMARY_ZOOM, raster });
        } catch (err) {
          if (err instanceof TileHttpError && err.status === 404) {
            // Fallback limpio a zoom 13 si un tile de z14 no existe
            const tx13 = Math.floor(tx / 2);
            const ty13 = Math.floor(ty / 2);
            const key13 = `${FALLBACK_ZOOM}/${tx13}/${ty13}`;
            const url13 = `${TERRARIUM_BASE_URL}/${FALLBACK_ZOOM}/${tx13}/${ty13}.png`;
            const raster13 = await fetchElevationTileRaster(url13, `aws:${key13}`, signal);
            loadedTiles.set(key, { zoom: FALLBACK_ZOOM, raster: raster13 });
            usedFallbackZ13 = true;
          } else {
            throw err;
          }
        }
      }),
    );

    const elevations = points.map((p, idx) => {
      const coord14 = tileCoordsAtZ14[idx];
      const entry = loadedTiles.get(`${PRIMARY_ZOOM}/${coord14.tx}/${coord14.ty}`);
      if (!entry) return 0;

      // Leer dinámicamente el ancho/alto real del tile (256px o lo que entregue el servidor)
      const pixelCoord = latLngToTilePixel(p.lat, p.lng, entry.zoom, entry.raster.width);
      const px = (pixelCoord.px / entry.raster.width) * entry.raster.width;
      const py = (pixelCoord.py / entry.raster.width) * entry.raster.height;
      return sampleBilinear(entry.raster, px, py, decodeTerrariumRgb);
    });

    const stats = computeElevationMetrics(points, elevations);

    return {
      elevations,
      ...stats,
      sourceId: this.id,
      sourceName: this.name,
      resolutionLabel: usedFallbackZ13 ? '~30–60 m (Tilezen z13)' : this.resolutionLabel,
      attribution: this.attribution,
    };
  },
};

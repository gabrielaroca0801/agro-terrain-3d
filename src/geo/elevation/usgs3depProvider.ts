/**
 * Proveedor USGS 3DEP de Alta Resolución en EE. UU. (hasta 1 m basado en LiDAR 3DEP).
 * Gratis ($0), sin API key y sin límite de 50 jobs.
 * CERO imports de React, Leaflet o Three.js.
 */

import { isInUnitedStates } from '../radar/probes/usgs3depProbe';
import {
  decodeGeoTiffArrayBuffer,
  sampleGeoTiffBilinear,
  type DecodedGeoTiffGrid,
} from './geotiffSampler';
import { computeElevationMetrics } from './tileMath';
import type { ElevationProvider, ElevationResult } from './types';

const USGS_3DEP_IMAGESERVER =
  'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';

const usgsRasterCache = new Map<string, DecodedGeoTiffGrid>();

export function clearUsgs3depCache(): void {
  usgsRasterCache.clear();
}

export function buildUsgs3depExportUrl(
  bbox: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  sizePx = 32,
): { url: string; paddedBbox: [number, number, number, number] } {
  const padLat = Math.max(0.00002, (bbox.maxLat - bbox.minLat) * 0.05);
  const padLng = Math.max(0.00002, (bbox.maxLng - bbox.minLng) * 0.05);
  const minLng = Number((bbox.minLng - padLng).toFixed(7));
  const minLat = Number((bbox.minLat - padLat).toFixed(7));
  const maxLng = Number((bbox.maxLng + padLng).toFixed(7));
  const maxLat = Number((bbox.maxLat + padLat).toFixed(7));

  const url =
    `${USGS_3DEP_IMAGESERVER}?bbox=${minLng},${minLat},${maxLng},${maxLat}` +
    `&bboxSR=4326&imageSR=4326&size=${sizePx},${sizePx}` +
    `&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;

  return { url, paddedBbox: [minLng, minLat, maxLng, maxLat] };
}

export const usgs3depProvider: ElevationProvider = {
  id: 'usgs-3dep',
  name: 'USGS 3DEP LiDAR-DEM (hasta 1m) · Gratis',
  resolutionLabel: 'Hasta 1 m (LiDAR 3DEP)',
  attribution: 'U.S. Geological Survey (USGS) 3D Elevation Program (3DEP)',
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
      };
    }

    const avgLat = points.reduce((s, p) => s + p.lat, 0) / points.length;
    const avgLng = points.reduce((s, p) => s + p.lng, 0) / points.length;
    if (!isInUnitedStates(avgLat, avgLng)) {
      throw new Error('USGS 3DEP 1m solo tiene cobertura dentro de Estados Unidos (CONUS, AK, HI, PR).');
    }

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

    // Grilla compacta proporcional al lote: 32x32 para lotes pequeños/medianos, 64x64 para lotes grandes (> 120 m)
    const spanDeg = Math.max(maxLat - minLat, maxLng - minLng);
    const sizePx = spanDeg > 0.0012 ? 64 : 32;

    const { url, paddedBbox } = buildUsgs3depExportUrl({ minLat, maxLat, minLng, maxLng }, sizePx);
    const cacheKey = `${sizePx}:${paddedBbox.map((v) => v.toFixed(5)).join(',')}`;

    let decoded = usgsRasterCache.get(cacheKey) ?? null;
    if (!decoded) {
      const response = await fetch(url, { mode: 'cors', signal: options?.signal });
      if (!response.ok) {
        throw new Error(`USGS 3DEP ImageServer respondió HTTP ${response.status}.`);
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength < 64) {
        throw new Error('USGS 3DEP devolvió un GeoTIFF Float32 vacío.');
      }
      decoded = await decodeGeoTiffArrayBuffer(buffer, paddedBbox);
      usgsRasterCache.set(cacheKey, decoded);
    }

    const elevations = sampleGeoTiffBilinear(decoded, points);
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

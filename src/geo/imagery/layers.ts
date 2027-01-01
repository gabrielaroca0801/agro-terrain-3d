/**
 * Definición centralizada de capas satelitales y mapas base (TypeScript puro).
 * Soporta Esri World Imagery HD, MapTiler Satélite HD ($0 BYOK / .env.local),
 * Sentinel-2 Sin Nubes 2025 (con fallback 2024), OpenTopoMap y OpenStreetMap.
 */

import { getApiKey } from '../elevation/apiKeys';

export type SatelliteImageryId = 'esri-hd' | 'maptiler-sat' | 'sentinel2-recent';
export type MapBaseLayerId = SatelliteImageryId | 'opentopomap' | 'osm';

export interface ImageryLayerDefinition {
  id: MapBaseLayerId;
  name: string;
  shortLabel: string;
  resolutionLabel: string;
  attribution: string;
  isSatellite: boolean;
  requiresApiKey: boolean;
  maxNativeZoom: number;
  maxZoom: number;
  /** Plantilla Leaflet/XYZ primaria (null si requiere API key ausente) */
  getLeafletUrl: (useFallback?: boolean) => string | null;
  /** URL concreta de un tile (z, x, y) para descarga en Canvas 3D */
  getTileUrl: (z: number, x: number, y: number, useFallback?: boolean) => string | null;
  hasFallbackUrl: boolean;
}

const ESRI_TEMPLATE =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const SENTINEL2_2025_TEMPLATE =
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg';
const SENTINEL2_2024_TEMPLATE =
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg';

export const IMAGERY_LAYERS: Record<MapBaseLayerId, ImageryLayerDefinition> = {
  'esri-hd': {
    id: 'esri-hd',
    name: 'Esri World Imagery · HD 30–60cm',
    shortLabel: 'Esri HD',
    resolutionLabel: '30–60 cm',
    attribution: 'Tiles © Esri — Maxar, Earthstar Geographics, GIS User Community',
    isSatellite: true,
    requiresApiKey: false,
    maxNativeZoom: 18,
    maxZoom: 22,
    hasFallbackUrl: false,
    getLeafletUrl: () => ESRI_TEMPLATE,
    getTileUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  },
  'maptiler-sat': {
    id: 'maptiler-sat',
    name: 'MapTiler Satélite HD · API Key $0',
    shortLabel: 'MapTiler HD',
    resolutionLabel: 'HD Satélite',
    attribution: '© MapTiler © OpenStreetMap contributors',
    isSatellite: true,
    requiresApiKey: true,
    maxNativeZoom: 19,
    maxZoom: 22,
    hasFallbackUrl: false,
    getLeafletUrl: () => {
      const key = getApiKey('maptiler');
      if (!key) return null;
      return `https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${encodeURIComponent(key)}`;
    },
    getTileUrl: (z, x, y) => {
      const key = getApiKey('maptiler');
      if (!key) return null;
      return `https://api.maptiler.com/tiles/satellite-v2/${z}/${x}/${y}.jpg?key=${encodeURIComponent(key)}`;
    },
  },
  'sentinel2-recent': {
    id: 'sentinel2-recent',
    name: 'Sentinel-2 Sin Nubes 2025 · 10m EOX',
    shortLabel: 'Sentinel-2 2025',
    resolutionLabel: '10 m (2025)',
    attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH (Copernicus Sentinel data, CC-BY 4.0)',
    isSatellite: true,
    requiresApiKey: false,
    maxNativeZoom: 14,
    maxZoom: 22,
    hasFallbackUrl: true,
    getLeafletUrl: (useFallback = false) =>
      useFallback ? SENTINEL2_2024_TEMPLATE : SENTINEL2_2025_TEMPLATE,
    getTileUrl: (z, x, y, useFallback = false) =>
      useFallback
        ? `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.jpg`
        : `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.jpg`,
  },
  opentopomap: {
    id: 'opentopomap',
    name: 'OpenTopoMap · Topográfico',
    shortLabel: 'Topográfico',
    resolutionLabel: 'Curvas/SRTM',
    attribution: 'Map data: © OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap (CC-BY-SA)',
    isSatellite: false,
    requiresApiKey: false,
    maxNativeZoom: 17,
    maxZoom: 22,
    hasFallbackUrl: false,
    getLeafletUrl: () => 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    getTileUrl: (z, x, y) => `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`,
  },
  osm: {
    id: 'osm',
    name: 'OpenStreetMap · Calles',
    shortLabel: 'Calles (OSM)',
    resolutionLabel: 'Vector/Calles',
    attribution: '© OpenStreetMap contributors',
    isSatellite: false,
    requiresApiKey: false,
    maxNativeZoom: 19,
    maxZoom: 22,
    hasFallbackUrl: false,
    getLeafletUrl: () => 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    getTileUrl: (z, x, y) => `https://a.tile.openstreetmap.org/${z}/${x}/${y}.png`,
  },
};

export const SATELLITE_IMAGERY_IDS: SatelliteImageryId[] = [
  'esri-hd',
  'maptiler-sat',
  'sentinel2-recent',
];

export const MAP_2D_LAYER_IDS: MapBaseLayerId[] = [
  'esri-hd',
  'maptiler-sat',
  'sentinel2-recent',
  'opentopomap',
  'osm',
];

export function isImageryLayerAvailable(id: MapBaseLayerId): boolean {
  const layer = IMAGERY_LAYERS[id];
  if (!layer.requiresApiKey) return true;
  return Boolean(getApiKey('maptiler'));
}

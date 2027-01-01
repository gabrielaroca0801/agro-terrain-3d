/**
 * Tipos puros del motor topográfico multi-fuente (CERO imports de React, Leaflet o Three.js).
 * Contrato preparado para Bloque 1 (Plano, AWS Terrarium, MapTiler RGB, Open-Meteo respaldo)
 * y bloques futuros (OpenTopography DEM, USGS 3DEP, GeoTIFF/LiDAR local).
 */

export type ElevationSourceId =
  | 'flat'
  | 'aws-terrarium'
  | 'maptiler-rgb'
  | 'opentopo-dem'
  | 'usgs-3dep'
  | 'manual'
  | 'local-geotiff'
  | 'local-lidar'
  | 'open-meteo';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface ElevationSampleOptions {
  signal?: AbortSignal;
  /** Suavizado opcional de la malla (0 a 100%) */
  smoothing?: number;
}

export interface ElevationResult {
  elevations: number[];
  minElevation: number;
  maxElevation: number;
  deltaElevation: number;
  avgSlopePercent: number;
  sourceId: ElevationSourceId;
  sourceName: string;
  resolutionLabel: string;
  attribution: string;
  warning?: string;
  fallbackUsed?: boolean;
}

export interface ElevationProvider {
  id: ElevationSourceId;
  name: string;
  resolutionLabel: string;
  attribution: string;
  requiresApiKey: boolean;
  isAvailable: () => boolean;
  sampleGrid: (
    points: { lat: number; lng: number }[],
    options?: { signal?: AbortSignal; smoothing?: number },
  ) => Promise<ElevationResult>;
}

/**
 * Tipos puros del Motor de Radar de Cobertura y Precisión (CERO imports de React/Leaflet/Three).
 */

export type RadarProbeStatus =
  | 'ok'
  | 'out-of-coverage'
  | 'none-found'
  | 'cors-blocked'
  | 'timeout'
  | 'error';

export interface GeoBbox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export interface EsriImageryDateResult {
  status: RadarProbeStatus;
  captureDateRaw?: string;
  captureDateLabel?: string;
  resolutionM?: number;
  resolutionLabel?: string;
  provider?: string;
  ageYears?: number;
  isOutdated: boolean;
  message?: string;
}

export interface IgacProductItem {
  name: string;
  type: string;
  scale?: string;
  year?: string;
  url?: string;
}

export interface IgacColombiaResult {
  status: RadarProbeStatus;
  products: IgacProductItem[];
  hostUsed?: string;
  message?: string;
}

export interface OpenTopoDatasetItem {
  name: string;
  kind: 'LiDAR' | 'Raster';
  resolution?: string;
  year?: string;
  url?: string;
}

export interface OpenTopoCatalogResult {
  status: RadarProbeStatus;
  datasets: OpenTopoDatasetItem[];
  lidarCount: number;
  rasterCount: number;
  message?: string;
}

export interface Usgs3depProductItem {
  title: string;
  format?: string;
  publicationDate?: string;
  url?: string;
}

export interface Usgs3depResult {
  status: RadarProbeStatus;
  totalProducts: number;
  lidarCount: number;
  dem1mCount: number;
  products: Usgs3depProductItem[];
  message?: string;
}

export interface RadarScanReport {
  zoneKey: string;
  scannedAt: string;
  centroid: { lat: number; lng: number };
  bbox: GeoBbox;
  esri: EsriImageryDateResult;
  igac: IgacColombiaResult;
  opentopo: OpenTopoCatalogResult;
  usgs3dep: Usgs3depResult;
  fromCache: boolean;
}

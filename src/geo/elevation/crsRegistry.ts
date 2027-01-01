/**
 * Registro centralizado de sistemas de coordenadas (CRS) en proj4 (TypeScript puro).
 * Incluye estándares oficiales de Colombia (MAGNA-SIRGAS EPSG:9377, 3116, 3115),
 * WGS84 (4326, 3857) y registro dinámico para cualquier zona UTM WGS84 (32601–32660 / 32701–32760).
 * CERO imports de React, Leaflet o Three.js.
 */

import proj4 from 'proj4';

export interface CrsOptionMeta {
  code: string;
  epsg?: number;
  label: string;
}

const KNOWN_STATIC_DEFS: Record<string, string> = {
  'EPSG:4326': '+proj=longlat +datum=WGS84 +no_defs',
  'EPSG:3857':
    '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs',
  // MAGNA-SIRGAS / Origen Nacional Colombia (estándar oficial actual IGAC)
  'EPSG:9377':
    '+proj=tmerc +lat_0=4 +lon_0=-73 +k=0.9992 +x_0=5000000 +y_0=2000000 +ellps=GRS80 +units=m +no_defs',
  // MAGNA-SIRGAS / Colombia Bogotá (planchas IGAC anteriores)
  'EPSG:3116':
    '+proj=tmerc +lat_0=4.59620041666667 +lon_0=-74.0775079166667 +k=1 +x_0=1000000 +y_0=1000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
  // MAGNA-SIRGAS / Colombia Oeste (Cauca / Valle del Cauca)
  'EPSG:3115':
    '+proj=tmerc +lat_0=4.59620041666667 +lon_0=-77.0775079166667 +k=1 +x_0=1000000 +y_0=1000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
};

// Registrar CRS base al cargar el módulo
for (const [code, def] of Object.entries(KNOWN_STATIC_DEFS)) {
  proj4.defs(code, def);
}

export const COMMON_CRS_OPTIONS: CrsOptionMeta[] = [
  { code: 'auto', label: 'Automático (detectar)' },
  { code: 'EPSG:4326', epsg: 4326, label: 'EPSG:4326 · WGS84 (Lat/Lng)' },
  { code: 'EPSG:9377', epsg: 9377, label: 'EPSG:9377 · MAGNA-SIRGAS Origen Nacional (IGAC)' },
  { code: 'EPSG:3115', epsg: 3115, label: 'EPSG:3115 · MAGNA-SIRGAS Oeste (Cauca/Valle)' },
  { code: 'EPSG:3116', epsg: 3116, label: 'EPSG:3116 · MAGNA-SIRGAS Bogotá' },
  { code: 'EPSG:32618', epsg: 32618, label: 'EPSG:32618 · WGS84 UTM Zona 18N (Dron)' },
  { code: 'EPSG:32617', epsg: 32617, label: 'EPSG:32617 · WGS84 UTM Zona 17N (Dron)' },
  { code: 'EPSG:3857', epsg: 3857, label: 'EPSG:3857 · Web Mercator' },
];

export const LIDAR_CRS_OPTIONS: CrsOptionMeta[] = [
  ...COMMON_CRS_OPTIONS,
  { code: 'local-p1', label: 'Local en metros desde P1 (Dron / iPhone LiDAR)' },
];

/**
 * Registra dinámicamente en proj4 cualquier zona UTM WGS84 (EPSG:32601..32660 Norte
 * y EPSG:32701..32760 Sur) además de los CRS ya registrados.
 * Devuelve la clave registrada (`"EPSG:XXXX"`) o `null` si el código no es reconocido.
 */
export function ensureEpsgRegistered(epsgCode: number): string | null {
  if (!Number.isInteger(epsgCode) || epsgCode <= 0) return null;
  const code = `EPSG:${epsgCode}`;
  if (proj4.defs(code)) {
    return code;
  }

  // Zonas UTM Norte WGS84 (EPSG:32601 .. 32660)
  if (epsgCode >= 32601 && epsgCode <= 32660) {
    const zone = epsgCode - 32600;
    proj4.defs(code, `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`);
    return code;
  }

  // Zonas UTM Sur WGS84 (EPSG:32701 .. 32760)
  if (epsgCode >= 32701 && epsgCode <= 32760) {
    const zone = epsgCode - 32700;
    proj4.defs(code, `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs`);
    return code;
  }

  return null;
}

function normalizeEpsgCode(crs: number | string): string | null {
  if (typeof crs === 'number') {
    return ensureEpsgRegistered(crs);
  }
  const clean = crs.trim().toUpperCase();
  if (proj4.defs(clean)) return clean;
  const match = clean.match(/^EPSG:(\d+)$/);
  if (match) {
    return ensureEpsgRegistered(Number(match[1]));
  }
  return null;
}

export interface GeoTiffImageLike {
  getGeoKeys?: () => Record<string, unknown> | null | undefined;
}

/**
 * Detecta el código EPSG incrustado en las GeoKeys de un GeoTIFF (`ProjectedCSTypeGeoKey`
 * o `GeographicTypeGeoKey`), ignorando el valor reservado `32767` (user-defined).
 */
export function detectGeoTiffEpsg(image: GeoTiffImageLike): number | null {
  try {
    const geoKeys = image.getGeoKeys?.();
    if (!geoKeys || typeof geoKeys !== 'object') return null;

    const projCode = Number(geoKeys.ProjectedCSTypeGeoKey);
    if (Number.isInteger(projCode) && projCode > 0 && projCode !== 32767) {
      return projCode;
    }

    const geoCode = Number(geoKeys.GeographicTypeGeoKey);
    if (Number.isInteger(geoCode) && geoCode > 0 && geoCode !== 32767) {
      return geoCode;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Indica si un código EPSG es geográfico en grados (ej. EPSG:4326) o proyectado en metros.
 */
export function isGeographicEpsg(epsg: number | string): boolean {
  const code = typeof epsg === 'number' ? `EPSG:${epsg}` : epsg.toUpperCase();
  return code === 'EPSG:4326' || code === 'EPSG:4686';
}

/**
 * Reproyecta un punto `[x, y]` (en EPSG:4326 es `[lng, lat]`) entre dos CRS con manejo seguro.
 */
export function transformPoint(
  fromEpsg: number | string,
  toEpsg: number | string,
  point: [number, number],
): [number, number] | null {
  if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  const fromCode = normalizeEpsgCode(fromEpsg);
  const toCode = normalizeEpsgCode(toEpsg);
  if (!fromCode || !toCode) return null;
  if (fromCode === toCode) return [point[0], point[1]];

  try {
    const out = proj4(fromCode, toCode, point);
    if (!Array.isArray(out) || out.length < 2 || !Number.isFinite(out[0]) || !Number.isFinite(out[1])) {
      return null;
    }
    return [out[0], out[1]];
  } catch {
    return null;
  }
}

/**
 * Devuelve una etiqueta legible para un código EPSG conocido.
 */
export function formatEpsgLabel(epsgCode: number | null): string {
  if (!epsgCode) return 'Desconocido';
  const match = COMMON_CRS_OPTIONS.find((o) => o.epsg === epsgCode);
  if (match) return match.label;
  if (epsgCode >= 32601 && epsgCode <= 32660) {
    return `EPSG:${epsgCode} · WGS84 UTM ${epsgCode - 32600}N`;
  }
  if (epsgCode >= 32701 && epsgCode <= 32760) {
    return `EPSG:${epsgCode} · WGS84 UTM ${epsgCode - 32700}S`;
  }
  return `EPSG:${epsgCode}`;
}

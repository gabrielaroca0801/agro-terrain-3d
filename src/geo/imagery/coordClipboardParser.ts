/**
 * Parser robusto de coordenadas desde portapapeles (TypeScript puro) + generadores de URLs
 * oficiales para Referencia HD externa (Google Maps Satellite / Google Earth Web).
 */

import type { GpsCoord } from '../types';

export interface ParsedClipboardCoord {
  lat: number;
  lng: number;
  sourceHint: 'google-maps-url' | 'plain-coords';
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6)
  );
}

/**
 * Extrae `{ lat, lng }` desde texto del portapapeles:
 * - Coordenadas simples: `2.192827, -76.634058` o `2.192827 -76.634058`
 * - Con etiquetas/paréntesis: `P1: (2.192827, -76.634058)` o `lat=2.1928, lng=-76.6340`
 * - URLs de Google Maps: `/@2.192827,-76.634058,20z`, `?q=2.192827,-76.634058`,
 *   `?ll=2.1928,-76.6340`, `!3d2.192827!4d-76.634058`
 * - URLs de Google Earth Web: `/@2.192827,-76.634058,150a,...`
 */
export function parseCoordFromClipboard(rawText: string): ParsedClipboardCoord | null {
  const text = rawText.trim();
  if (!text) return null;

  // 1. Marcador preciso de pin en URLs de Google Maps (!3dLAT!4dLNG)
  const pinMatch = text.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);
  if (pinMatch) {
    const lat = Number(pinMatch[1]);
    const lng = Number(pinMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat, lng, sourceHint: 'google-maps-url' };
    }
  }

  // 2. Parámetros query (?q=lat,lng | &query=lat,lng | &ll=lat,lng | &center=lat,lng)
  const queryMatch = text.match(
    /[?&](?:q|query|ll|center)=(-?\d{1,2}(?:\.\d+)?)(?:%2C|,)\s*(-?\d{1,3}(?:\.\d+)?)/i,
  );
  if (queryMatch) {
    const lat = Number(queryMatch[1]);
    const lng = Number(queryMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat, lng, sourceHint: 'google-maps-url' };
    }
  }

  // 3. Formato /@lat,lng,... de Google Maps o Google Earth Web
  const atMatch = text.match(/@(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat, lng, sourceHint: 'google-maps-url' };
    }
  }

  // 4. Coordenadas con decimales en texto libre, paréntesis o etiquetas (coma, punto y coma o espacio)
  // Requiere parte decimal para no confundir números de teléfono, fechas o IDs de vértices
  const pairMatch = text.match(
    /(-?\d{1,2}\.\d{2,})\s*[,;\s/]+\s*(-?\d{1,3}\.\d{2,})/,
  );
  if (pairMatch) {
    const lat = Number(pairMatch[1]);
    const lng = Number(pairMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat, lng, sourceHint: 'plain-coords' };
    }
  }

  // 5. Etiquetas explícitas lat: X ... lng/lon: Y
  const labeledMatch = text.match(
    /lat(?:itud|itude)?\s*[:=]\s*(-?\d{1,2}(?:\.\d+)?)[\s,;|]+l(?:ng|on|ongitud|ongitude)\s*[:=]\s*(-?\d{1,3}(?:\.\d+)?)/i,
  );
  if (labeledMatch) {
    const lat = Number(labeledMatch[1]);
    const lng = Number(labeledMatch[2]);
    if (isValidLatLng(lat, lng)) {
      return { lat, lng, sourceHint: 'plain-coords' };
    }
  }

  return null;
}

/**
 * URL oficial de Google Maps Satellite HD centrada en el lote (zoom 20).
 */
export function buildGoogleMapsHdUrl(center: GpsCoord, zoom = 20): string {
  return `https://www.google.com/maps/@?api=1&map_action=map&center=${center.lat.toFixed(6)},${center.lng.toFixed(6)}&zoom=${zoom}&basemap=satellite`;
}

/**
 * URL oficial de Google Earth Web centrada en el lote.
 */
export function buildGoogleEarthWebUrl(center: GpsCoord): string {
  return `https://earth.google.com/web/@${center.lat.toFixed(6)},${center.lng.toFixed(6)},150a,200d,35y,0h,0t,0r`;
}

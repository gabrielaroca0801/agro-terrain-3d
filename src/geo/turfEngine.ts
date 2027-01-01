import * as turf from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { gpsToLocal, localToGps } from './projection';
import type { GpsCoord, LocalFrame, Point2D } from './types';

export type TurfPolyFeature = Feature<Polygon | MultiPolygon>;

/**
 * Construye un GeoJSON Polygon de Turf cerrado ([lng, lat]) a partir de N >= 3 vértices GPS.
 */
export function buildTurfPolygon(gpsCoords: GpsCoord[]): Feature<Polygon> | null {
  if (gpsCoords.length < 3) return null;
  const ring: Position[] = gpsCoords.map((g) => [g.lng, g.lat]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-10 || Math.abs(first[1] - last[1]) > 1e-10) {
    ring.push([first[0], first[1]]);
  }
  if (ring.length < 4) return null;
  return turf.polygon([ring]);
}

/**
 * Detecta cruces de bordes (auto-intersecciones) en polígonos de N vértices usando `turf.kinks`.
 */
export function detectPolygonKinks(gpsCoords: GpsCoord[]): {
  hasKinks: boolean;
  kinkPoints: GpsCoord[];
} {
  const poly = buildTurfPolygon(gpsCoords);
  if (!poly) return { hasKinks: false, kinkPoints: [] };

  try {
    const kinksFc = turf.kinks(poly);
    const kinkPoints: GpsCoord[] = kinksFc.features.map((f) => ({
      lng: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
    }));
    return {
      hasKinks: kinkPoints.length > 0,
      kinkPoints,
    };
  } catch {
    return { hasKinks: false, kinkPoints: [] };
  }
}

/**
 * Calcula el área geodésica real en m² de un polígono de N vértices usando `turf.area`.
 */
export function computeTurfAreaM2(gpsCoords: GpsCoord[]): number {
  const poly = buildTurfPolygon(gpsCoords);
  if (!poly) return 0;
  try {
    return turf.area(poly);
  } catch {
    return 0;
  }
}

export interface TurfInsetResult {
  /** Polígono (o MultiPolygon) resultante del buffer negativo en GPS para filtrar con Turf */
  feature: TurfPolyFeature | null;
  /** Todos los anillos exteriores proyectados a metros locales (soporta formas L, U o divididas) */
  localRings: Point2D[][];
}

function extractOuterRingsLocal(feature: TurfPolyFeature, frame: LocalFrame): Point2D[][] {
  const geom = feature.geometry;
  const rings: Point2D[][] = [];

  const pushRing = (coords: Position[]) => {
    // Quitar el punto de cierre repetido
    const raw = coords.length > 3 ? coords.slice(0, -1) : coords;
    const localPts = raw.map((c) => gpsToLocal({ lng: c[0], lat: c[1] }, frame));
    if (localPts.length >= 3) {
      rings.push(localPts);
    }
  };

  if (geom.type === 'Polygon') {
    if (geom.coordinates[0]) pushRing(geom.coordinates[0]);
  } else if (geom.type === 'MultiPolygon') {
    for (const polyCoords of geom.coordinates) {
      if (polyCoords[0]) pushRing(polyCoords[0]);
    }
  }
  return rings;
}

/**
 * Calcula el margen perimetral real hacia adentro mediante `turf.buffer` negativo en metros.
 * Funciona de forma exacta en terrenos en forma de "L", "U", cóncavos o irregulares de N vértices.
 */
export function computeTurfNegativeBuffer(
  gpsCoords: GpsCoord[],
  marginMeters: number,
  frame: LocalFrame,
): TurfInsetResult {
  const poly = buildTurfPolygon(gpsCoords);
  if (!poly) return { feature: null, localRings: [] };

  if (marginMeters <= 1e-4) {
    return {
      feature: poly,
      localRings: extractOuterRingsLocal(poly, frame),
    };
  }

  try {
    const buffered = turf.buffer(poly, -marginMeters, { units: 'meters', steps: 8 });
    if (!buffered || !buffered.geometry) {
      return { feature: null, localRings: [] };
    }
    if (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon') {
      return { feature: null, localRings: [] };
    }
    const feat = buffered as TurfPolyFeature;
    const localRings = extractOuterRingsLocal(feat, frame);
    if (localRings.length === 0) {
      return { feature: null, localRings: [] };
    }
    return { feature: feat, localRings };
  } catch {
    return { feature: null, localRings: [] };
  }
}

/**
 * Verifica si un punto en metros locales cae dentro de un polígono Turf usando `turf.booleanPointInPolygon`.
 */
export function isLocalPointInTurfPolygon(
  pointLocal: Point2D,
  frame: LocalFrame,
  turfFeature: TurfPolyFeature,
): boolean {
  const gps = localToGps(pointLocal, frame);
  const pt = turf.point([gps.lng, gps.lat]);
  return turf.booleanPointInPolygon(pt, turfFeature);
}

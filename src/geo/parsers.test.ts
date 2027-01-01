import { describe, expect, it } from 'vitest';
import {
  L_SHAPE_DEMO_VERTICES,
  SOTARA_DEFAULT_VERTICES,
  computeTurfAreaM2,
  computeTurfNegativeBuffer,
  createLocalFrame,
  detectPolygonKinks,
  gpsToLocal,
  isLocalPointInTurfPolygon,
  parseCoordinateText,
  parseGeoJsonPolygon,
  parseKmlPolygon,
  serializePolygonToGeoJson,
  serializePolygonToKml,
} from './index';

describe('Universal N-vertex Turf.js engine & parsers (src/geo)', () => {
  it('parses coordinates pasted from WhatsApp, Excel tabs, semicolons, and labels', () => {
    const sample = `
      # Notas de campo Sotará
      P1 (Noroeste): 2.1929216, -76.6342497
      P2\t2,1928272\t-76,6340586
      Esquina 3 = 2.1926864; -76.6340995
      4) 2.1927625 -76.6342142
    `;
    const res = parseCoordinateText(sample);
    expect(res.errors.length).toBe(0);
    expect(res.vertices.length).toBe(4);
    expect(res.vertices[0].gps.lat).toBeCloseTo(2.1929216, 7);
    expect(res.vertices[1].gps.lng).toBeCloseTo(-76.6340586, 7);
    expect(res.vertices[2].label).toContain('Esquina 3');
  });

  it('round-trips N-vertex polygons via GeoJSON and KML (Google Earth)', () => {
    const lGps = L_SHAPE_DEMO_VERTICES.map((v) => v.gps);
    const geoJson = serializePolygonToGeoJson(lGps, { name: 'Lote en L', areaM2: 620 });
    const parsedGeo = parseGeoJsonPolygon(geoJson);
    expect(parsedGeo.ok).toBe(true);
    if (parsedGeo.ok) {
      expect(parsedGeo.vertices.length).toBe(6);
      expect(parsedGeo.vertices[3].gps.lat).toBeCloseTo(lGps[3].lat, 6);
    }

    const kml = serializePolygonToKml(lGps, { name: 'Lote en L' , areaM2: 620 });
    const parsedKml = parseKmlPolygon(kml);
    expect(parsedKml.ok).toBe(true);
    if (parsedKml.ok) {
      expect(parsedKml.vertices.length).toBe(6);
      expect(parsedKml.name).toBe('Lote en L');
      expect(parsedKml.vertices[5].gps.lng).toBeCloseTo(lGps[5].lng, 6);
    }
  });

  it('computes Turf geodesic area, negative buffer on concave L-shape, and booleanPointInPolygon', () => {
    const lGps = L_SHAPE_DEMO_VERTICES.map((v) => v.gps);
    const frame = createLocalFrame(lGps[0], lGps[1]);
    const area = computeTurfAreaM2(lGps);
    expect(area).toBeGreaterThan(500);

    const kinks = detectPolygonKinks(lGps);
    expect(kinks.hasKinks).toBe(false);

    const inset = computeTurfNegativeBuffer(lGps, 1.2, frame);
    expect(inset.feature).not.toBeNull();
    expect(inset.localRings.length).toBeGreaterThanOrEqual(1);

    // Un punto dentro del brazo superior de la L debe quedar dentro del buffer negativo
    const upperArmPt = gpsToLocal({ lat: 2.19289, lng: -76.63414 }, frame);
    expect(isLocalPointInTurfPolygon(upperArmPt, frame, inset.feature!)).toBe(true);

    // Un punto en la muesca vacía inferior-derecha fuera de la L debe quedar fuera
    const notchPt = gpsToLocal({ lat: 2.19273, lng: -76.63405 }, frame);
    expect(isLocalPointInTurfPolygon(notchPt, frame, inset.feature!)).toBe(false);
  });

  it('detects crossed edges (kinks) via turf.kinks when two polygon edges intersect', () => {
    // Intercambiar P3 y P4 crea un polígono en forma de reloj de arena (bordes cruzados)
    const crossed = [
      SOTARA_DEFAULT_VERTICES[0].gps,
      SOTARA_DEFAULT_VERTICES[1].gps,
      SOTARA_DEFAULT_VERTICES[3].gps,
      SOTARA_DEFAULT_VERTICES[2].gps,
    ];
    const kinks = detectPolygonKinks(crossed);
    expect(kinks.hasKinks).toBe(true);
    expect(kinks.kinkPoints.length).toBeGreaterThanOrEqual(1);
  });
});

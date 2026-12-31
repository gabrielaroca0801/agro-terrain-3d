import { describe, expect, it } from 'vitest';
import {
  SOTARA_DEFAULT_VERTICES,
  adjustEdgeLength,
  computePolygonMetrics,
  createLocalFrame,
  distance2D,
  getTrueNorthVector,
  gpsToLocal,
  localToGps,
  reconstructQuadFromSidesAndDiagonal,
} from './index';

describe('Geo projection & polygon geometry (Sotará, Cauca)', () => {
  const frame = createLocalFrame(
    SOTARA_DEFAULT_VERTICES[0].gps,
    SOTARA_DEFAULT_VERTICES[1].gps,
  );
  const rawPoints = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
  const ids = SOTARA_DEFAULT_VERTICES.map((v) => v.id);

  it('places P1 at origin (0,0) and aligns P2 along +X axis', () => {
    expect(rawPoints[0].x).toBeCloseTo(0, 8);
    expect(rawPoints[0].y).toBeCloseTo(0, 8);
    expect(rawPoints[1].x).toBeGreaterThan(23);
    expect(rawPoints[1].x).toBeLessThan(24);
    expect(rawPoints[1].y).toBeCloseTo(0, 8);
  });

  it('round-trips GPS -> local -> GPS with sub-millimeter precision', () => {
    SOTARA_DEFAULT_VERTICES.forEach((v, idx) => {
      const back = localToGps(rawPoints[idx], frame);
      expect(back.lat).toBeCloseTo(v.gps.lat, 8);
      expect(back.lng).toBeCloseTo(v.gps.lng, 8);
    });
  });

  it('computes a unit True North vector pointing generally upward (-Y) and slightly left (-X)', () => {
    const north = getTrueNorthVector(frame);
    expect(Math.hypot(north.x, north.y)).toBeCloseTo(1, 8);
    expect(north.y).toBeLessThan(-0.85);
    expect(north.x).toBeLessThan(0);
    // Azimut P1 -> P2 es ~116° (ESE)
    expect(frame.baselineAzimuthDeg).toBeGreaterThan(115);
    expect(frame.baselineAzimuthDeg).toBeLessThan(117);
  });

  it('computes valid area, perimeter, convexity, and 360° internal angle sum', () => {
    const metrics = computePolygonMetrics(rawPoints, ids, frame);
    expect(metrics.isConvex).toBe(true);
    expect(metrics.isSelfIntersecting).toBe(false);
    expect(metrics.angleSumDeg).toBeCloseTo(360, 5);
    expect(metrics.areaM2).toBeGreaterThan(280);
    expect(metrics.areaM2).toBeLessThan(290);

    // Con +2.0 m de desplazamiento en P4 hacia +Y (Sur/afuera)
    const adjusted = rawPoints.map((p, idx) => (idx === 3 ? { x: p.x, y: p.y + 2.0 } : p));
    const adjMetrics = computePolygonMetrics(adjusted, ids, frame);
    expect(adjMetrics.areaM2).toBeGreaterThan(metrics.areaM2);
    expect(adjMetrics.angleSumDeg).toBeCloseTo(360, 5);
  });

  it('adjusts an individual edge length accurately without moving P1', () => {
    const resized = adjustEdgeLength(rawPoints, 0, 25.0);
    expect(distance2D(resized[0], resized[1])).toBeCloseTo(25.0, 6);
    expect(resized[0].x).toBeCloseTo(0, 6);
    expect(resized[0].y).toBeCloseTo(0, 6);
  });

  it('reconstructs the quadrilateral accurately from 4 sides and diagonal P1-P3', () => {
    const m = computePolygonMetrics(rawPoints, ids, frame);
    const recon = reconstructQuadFromSidesAndDiagonal({
      s12: m.edges[0].length,
      s23: m.edges[1].length,
      s34: m.edges[2].length,
      s41: m.edges[3].length,
      d13: m.diagonals[0].length,
    });
    expect(recon.ok).toBe(true);
    if (recon.ok) {
      for (let i = 0; i < 4; i++) {
        expect(recon.points[i].x).toBeCloseTo(rawPoints[i].x, 4);
        expect(recon.points[i].y).toBeCloseTo(rawPoints[i].y, 4);
      }
    }
  });
});

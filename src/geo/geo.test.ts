import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  adjustEdgeLength,
  assessRowErosionRisk,
  computePolygonMetrics,
  computeSolarExposureSummary,
  computeSolarPosition,
  computeTileGridForGpsPoints,
  computeVertexUvOnTileGrid,
  createLocalFrame,
  distance2D,
  getTerrainElevation,
  getTrueNorthVector,
  gpsToLocal,
  localToGps,
  reconstructQuadFromSidesAndDiagonal,
  shiftGpsByMeters,
  unshiftGpsByMeters,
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

  it('reconstructs the quadrilateral accurately from 4 sides and diagonal P1-P3 or P2-P4', () => {
    const m = computePolygonMetrics(rawPoints, ids, frame);
    const recon13 = reconstructQuadFromSidesAndDiagonal({
      s12: m.edges[0].length,
      s23: m.edges[1].length,
      s34: m.edges[2].length,
      s41: m.edges[3].length,
      diagonal: 'P1-P3',
      diagonalLength: m.diagonals[0].length,
    });
    expect(recon13.ok).toBe(true);
    if (recon13.ok) {
      for (let i = 0; i < 4; i++) {
        expect(recon13.points[i].x).toBeCloseTo(rawPoints[i].x, 4);
        expect(recon13.points[i].y).toBeCloseTo(rawPoints[i].y, 4);
      }
    }

    const recon24 = reconstructQuadFromSidesAndDiagonal({
      s12: m.edges[0].length,
      s23: m.edges[1].length,
      s34: m.edges[2].length,
      s41: m.edges[3].length,
      diagonal: 'P2-P4',
      diagonalLength: m.diagonals[1].length,
    });
    expect(recon24.ok).toBe(true);
    if (recon24.ok) {
      for (let i = 0; i < 4; i++) {
        expect(recon24.points[i].x).toBeCloseTo(rawPoints[i].x, 4);
        expect(recon24.points[i].y).toBeCloseTo(rawPoints[i].y, 4);
      }
    }
  });

  it('computes terrain slope elevation, erosion assessment, and Sotará solar angles', () => {
    const m = computePolygonMetrics(rawPoints, ids, frame);
    const sloped = { ...DEFAULT_SLOPE_CONFIG, slopeDeg: 18, fallAzimuthDeg: 116 };
    // P2 está cuesta abajo en azimut ~116° respecto a P1
    const yP1 = getTerrainElevation(rawPoints[0], m.centroid, frame, sloped);
    const yP2 = getTerrainElevation(rawPoints[1], m.centroid, frame, sloped);
    expect(yP1).toBeGreaterThan(yP2);

    // Surcos a 0° van paralelos a P1->P2 (azimut 116°), o sea a favor de la pendiente -> riesgo erosión
    const risk = assessRowErosionRisk(0, frame, sloped);
    expect(risk.hasRisk).toBe(true);
    expect(risk.severity).toBe('danger');

    // Al girar los surcos al ángulo recomendado (atravesados a la pendiente), desaparece el riesgo
    const safe = assessRowErosionRisk(risk.recommendedContourRowAngleDeg, frame, sloped);
    expect(safe.hasRisk).toBe(false);

    // Sol en Sotará (2.19° N) al mediodía en equinoccio está casi en el cenit (> 85°)
    const noonSun = computeSolarPosition({ hourOfDay: 12.0, season: 'equinox_mar' }, frame);
    expect(noonSun.altitudeDeg).toBeGreaterThan(85);
    expect(noonSun.isDaylight).toBe(true);

    const exposure = computeSolarExposureSummary(
      rawPoints,
      m.centroid,
      frame,
      DEFAULT_SLOPE_CONFIG,
      [],
      'equinox_mar',
    );
    expect(exposure.averageHours).toBeGreaterThan(8);
  });

  it('round-trips satellite alignment GPS offsets and computes valid Web Mercator tile UVs', () => {
    const p1 = SOTARA_DEFAULT_VERTICES[0].gps;
    const offset = { eastM: 4.5, northM: -3.2 };
    const shifted = shiftGpsByMeters(p1, offset, frame);
    expect(shifted.lat).toBeLessThan(p1.lat);
    expect(shifted.lng).toBeGreaterThan(p1.lng);

    const restored = unshiftGpsByMeters(shifted, offset, frame);
    expect(restored.lat).toBeCloseTo(p1.lat, 8);
    expect(restored.lng).toBeCloseTo(p1.lng, 8);

    const gpsList = SOTARA_DEFAULT_VERTICES.map((v) => v.gps);
    const grid = computeTileGridForGpsPoints(gpsList, 19);
    expect(grid.numTilesX).toBeGreaterThanOrEqual(1);
    expect(grid.numTilesY).toBeGreaterThanOrEqual(1);
    for (const g of gpsList) {
      const uv = computeVertexUvOnTileGrid(g, grid);
      expect(uv.u).toBeGreaterThanOrEqual(0);
      expect(uv.u).toBeLessThanOrEqual(1);
      expect(uv.v).toBeGreaterThanOrEqual(0);
      expect(uv.v).toBeLessThanOrEqual(1);
    }
  });
});

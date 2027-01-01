import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  computePolygonMetrics,
  createLocalFrame,
  detectPolygonKinks,
  distance2D,
  gpsToLocal,
  isPolygonSelfIntersecting,
  localToGps,
  parseCoordFromClipboard,
  polygonArea,
  reconstructQuadFromSidesAndDiagonal,
  transformPoint,
  type PlotVertex,
} from '../index';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../../layout';
import {
  DEFAULT_STRUCTURE_CONFIG,
  computeStakingTable,
  computeTrellisStructure,
} from '../../structure';

describe('Suite Block 9 — Geodesia, Triangulación, CRS y Parser Portapapeles', () => {
  it('convierte GPS ↔ metros locales sobre un cuadrado conocido de 20×20 m (área con tolerancia < 1%)', () => {
    const p1Gps = { lat: 2.1929, lng: -76.6342 };
    // ~20 m hacia el Este en latitud 2.1929°
    const degPerMeterLng = 1 / (111320 * Math.cos((p1Gps.lat * Math.PI) / 180));
    const p2Gps = { lat: p1Gps.lat, lng: p1Gps.lng + 20 * degPerMeterLng };

    const frame = createLocalFrame(p1Gps, p2Gps);
    const squareLocal = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 0, y: 20 },
    ];

    const squareGps = squareLocal.map((pt) => localToGps(pt, frame));
    const roundTrippedLocal = squareGps.map((g) => gpsToLocal(g, frame));

    for (let i = 0; i < squareLocal.length; i++) {
      expect(distance2D(squareLocal[i], roundTrippedLocal[i])).toBeLessThan(0.01);
    }

    const localAreaM2 = polygonArea(roundTrippedLocal);
    const metrics = computePolygonMetrics(roundTrippedLocal, ['P1', 'P2', 'P3', 'P4'], frame);
    expect(Math.abs(localAreaM2 - 400) / 400).toBeLessThan(0.01);
    expect(Math.abs(metrics.areaM2 - 400) / 400).toBeLessThan(0.01);
  });

  it('calcula triangulación exacta d(P1) y d(P2) coincidiendo con coordenadas locales', () => {
    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
    const localPts = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
    const vertices: PlotVertex[] = SOTARA_DEFAULT_VERTICES.map((v, i) => ({
      ...v,
      pos: localPts[i],
      gps: localToGps(localPts[i], frame),
    }));

    const layout = computePlantingLayout(localPts, DEFAULT_PLANTING_CONFIG);
    const structure = computeTrellisStructure(localPts, layout, DEFAULT_STRUCTURE_CONFIG, {
      obstacles: [],
      frame,
      slope: DEFAULT_SLOPE_CONFIG,
    });
    const staking = computeStakingTable(vertices, frame, layout, structure);

    expect(staking.rows.length).toBeGreaterThan(0);
    const p1 = vertices[0].pos;
    const p2 = vertices[1].pos;

    for (const row of staking.rows) {
      const expectedD1 = Math.hypot(row.pos.x - p1.x, row.pos.y - p1.y);
      const expectedD2 = Math.hypot(row.pos.x - p2.x, row.pos.y - p2.y);
      expect(Math.abs(row.distFromP1M - expectedD1)).toBeLessThan(1e-6);
      expect(Math.abs(row.distFromP2M - expectedD2)).toBeLessThan(1e-6);
    }

    // También verifica reconstrucción por 4 lados + diagonal d(P1, P3)
    const recon = reconstructQuadFromSidesAndDiagonal({
      s12: 20,
      s23: 15,
      s34: 20,
      s41: 15,
      diagonal: 'P1-P3',
      diagonalLength: 25,
    });
    expect(recon.ok).toBe(true);
    if (recon.ok) {
      expect(distance2D(recon.points[0], recon.points[2])).toBeCloseTo(25, 3);
      expect(polygonArea(recon.points)).toBeCloseTo(300, 2);
    }
  });

  it('detecta polígonos auto-cruzados (kinks) y aprueba polígonos simples válidos', () => {
    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);

    // Polígono en forma de reloj de arena (auto-cruzado)
    const bowtieLocal = [
      { x: 0, y: 0 },
      { x: 20, y: 20 },
      { x: 20, y: 0 },
      { x: 0, y: 20 },
    ];
    const bowtieGps = bowtieLocal.map((p) => localToGps(p, frame));
    expect(isPolygonSelfIntersecting(bowtieLocal)).toBe(true);
    expect(detectPolygonKinks(bowtieGps).hasKinks).toBe(true);
    expect(computePolygonMetrics(bowtieLocal, ['P1', 'P2', 'P3', 'P4'], frame).isSelfIntersecting).toBe(
      true,
    );

    // Cuadrado simple sin auto-intersecciones
    const validLocal = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 0, y: 20 },
    ];
    const validGps = validLocal.map((p) => localToGps(p, frame));
    expect(isPolygonSelfIntersecting(validLocal)).toBe(false);
    expect(detectPolygonKinks(validGps).hasKinks).toBe(false);
  });

  it('reproyecta EPSG:9377 (MAGNA-SIRGAS Colombia) ↔ EPSG:4326 ida y vuelta con error < 0.01 m', () => {
    // Coordenada real en Sotará, Cauca (Colombia): [lng, lat]
    const originWgs84: [number, number] = [-76.63415, 2.19285];

    const projected9377 = transformPoint('EPSG:4326', 'EPSG:9377', originWgs84);
    expect(projected9377).not.toBeNull();
    // En Origen Nacional (x_0=5,000,000; y_0=2,000,000) el Cauca queda ~4.59M E, ~1.80M N
    expect(projected9377![0]).toBeGreaterThan(4_400_000);
    expect(projected9377![0]).toBeLessThan(4_800_000);
    expect(projected9377![1]).toBeGreaterThan(1_600_000);
    expect(projected9377![1]).toBeLessThan(2_100_000);

    const backWgs84 = transformPoint('EPSG:9377', 'EPSG:4326', projected9377!);
    expect(backWgs84).not.toBeNull();

    // Error lineal aproximado en metros (< 0.01 m)
    const dLatM = Math.abs(backWgs84![1] - originWgs84[1]) * 111_320;
    const dLngM =
      Math.abs(backWgs84![0] - originWgs84[0]) *
      111_320 *
      Math.cos((originWgs84[1] * Math.PI) / 180);
    const totalErrorM = Math.hypot(dLatM, dLngM);
    expect(totalErrorM).toBeLessThan(0.01);
  });

  it('parsea coordenadas del portapapeles desde texto simple y URLs de Google Maps', () => {
    const plain = parseCoordFromClipboard('2.192827, -76.634058');
    expect(plain).not.toBeNull();
    expect(plain!.lat).toBeCloseTo(2.192827, 6);
    expect(plain!.lng).toBeCloseTo(-76.634058, 6);
    expect(plain!.sourceHint).toBe('plain-coords');

    const labeled = parseCoordFromClipboard('P1: (2.192900, -76.634200)');
    expect(labeled).not.toBeNull();
    expect(labeled!.lat).toBeCloseTo(2.1929, 6);
    expect(labeled!.lng).toBeCloseTo(-76.6342, 6);

    const gmapsAtUrl = parseCoordFromClipboard(
      'https://www.google.com/maps/@2.192827,-76.634058,20z/data=!3m1!1e3',
    );
    expect(gmapsAtUrl).not.toBeNull();
    expect(gmapsAtUrl!.sourceHint).toBe('google-maps-url');
    expect(gmapsAtUrl!.lat).toBeCloseTo(2.192827, 6);
    expect(gmapsAtUrl!.lng).toBeCloseTo(-76.634058, 6);

    const gmapsPinUrl = parseCoordFromClipboard(
      'https://www.google.com/maps/place/Sotara/@2.19,-76.63,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d2.193125!4d-76.633981',
    );
    expect(gmapsPinUrl).not.toBeNull();
    expect(gmapsPinUrl!.sourceHint).toBe('google-maps-url');
    expect(gmapsPinUrl!.lat).toBeCloseTo(2.193125, 6);
    expect(gmapsPinUrl!.lng).toBeCloseTo(-76.633981, 6);

    expect(parseCoordFromClipboard('texto sin coordenadas 12345')).toBeNull();
  });
});

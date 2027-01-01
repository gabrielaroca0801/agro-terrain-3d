import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAMERA_HEIGHT_M,
  GpsDriftFilter,
  LowPassOrientationFilter,
  buildPolygonFromCapturedCorners,
  checkNativeArCoreAvailability,
  computeCornerDeltaYFromPitch,
  computeGpsAutoAnchor,
  estimateGroundDistanceFromPitch,
  isNativeArCoreAvailable,
  type CapturedCorner,
} from '../index';

describe('Suite AR Paso 2 — Clinómetro 1.60m, N Esquinas y Pre-posicionamiento GPS', () => {
  it('computeCornerDeltaYFromPitch calcula 0.00 m en terreno plano, +1.60 m en horizontal 0° y negativo cuesta abajo', () => {
    // 1. Terreno plano a 10 m con cámara a 1.60 m: tan(θ) = -0.16 => θ ≈ -9.0903° => ΔY = 0.00 m
    const flatPitchDeg = (Math.atan(-0.16) * 180) / Math.PI;
    const flatDeltaY = computeCornerDeltaYFromPitch(10, flatPitchDeg, DEFAULT_CAMERA_HEIGHT_M);
    expect(flatDeltaY).toBeCloseTo(0, 2);

    // 2. Mirando horizontal (0°) hacia una loma: el suelo apuntado está exactamente a +1.60 m
    const levelHorizonDeltaY = computeCornerDeltaYFromPitch(15, 0, DEFAULT_CAMERA_HEIGHT_M);
    expect(levelHorizonDeltaY).toBeCloseTo(1.6, 3);

    // 3. Mirando cuesta arriba (+15°) a 10 m: ΔY = 1.60 + 10 * tan(15°) ≈ +4.279 m
    const uphillDeltaY = computeCornerDeltaYFromPitch(10, 15, DEFAULT_CAMERA_HEIGHT_M);
    expect(uphillDeltaY).toBeGreaterThan(4.2);
    expect(uphillDeltaY).toBeLessThan(4.35);

    // 4. Mirando cuesta abajo pronunciada (-25°) a 10 m: ΔY = 1.60 + 10 * tan(-25°) ≈ -3.063 m
    const downhillDeltaY = computeCornerDeltaYFromPitch(10, -25, DEFAULT_CAMERA_HEIGHT_M);
    expect(downhillDeltaY).toBeLessThan(-3.0);

    // 5. Estimación de distancia en plano mirando abajo (-9.09° con h=1.60m -> ~10.0 m)
    const estDist = estimateGroundDistanceFromPitch(flatPitchDeg, DEFAULT_CAMERA_HEIGHT_M);
    expect(estDist).not.toBeNull();
    expect(estDist!).toBeCloseTo(10, 1);

    // Mirando hacia arriba o cerca del horizonte (>= -3°) retorna null
    expect(estimateGroundDistanceFromPitch(0, DEFAULT_CAMERA_HEIGHT_M)).toBeNull();
    expect(estimateGroundDistanceFromPitch(12, DEFAULT_CAMERA_HEIGHT_M)).toBeNull();
  });

  it('buildPolygonFromCapturedCorners construye polígonos válidos de 4 y 5 esquinas con elevaciones IDW coherentes', () => {
    const fourCorners: CapturedCorner[] = [
      { id: 'P1', index: 0, localXZ: { x: 0, z: 0 }, deltaY: 0, source: 'camera-manual' },
      { id: 'P2', index: 1, localXZ: { x: 20, z: 0 }, deltaY: 1.2, source: 'camera-manual' },
      { id: 'P3', index: 2, localXZ: { x: 20, z: 15 }, deltaY: -0.8, source: 'camera-manual' },
      { id: 'P4', index: 3, localXZ: { x: 0, z: 15 }, deltaY: -1.5, source: 'camera-manual' },
    ];

    const res4 = buildPolygonFromCapturedCorners(fourCorners, {
      fallbackP1Gps: { lat: 2.1929, lng: -76.6342 },
      compassHeadingDeg: 90,
    });
    expect(res4.ok).toBe(true);
    if (res4.ok) {
      expect(res4.vertexSeeds.length).toBe(4);
      expect(res4.areaM2).toBeCloseTo(300, 0);
      expect(res4.vertexElevationsM.P1).toBe(0);
      expect(res4.vertexElevationsM.P2).toBeCloseTo(1.2, 2);
      expect(res4.vertexElevationsM.P3).toBeCloseTo(-0.8, 2);
      expect(res4.vertexElevationsM.P4).toBeCloseTo(-1.5, 2);
      expect(res4.reliefM).toBeCloseTo(2.7, 2);
    }

    // Polígono de 5 esquinas (pentágono irregular con desnivel)
    const fiveCorners: CapturedCorner[] = [
      { id: 'P1', index: 0, localXZ: { x: 0, z: 0 }, deltaY: 0.5, source: 'camera-manual' },
      { id: 'P2', index: 1, localXZ: { x: 18, z: 0 }, deltaY: 1.7, source: 'camera-manual' },
      { id: 'P3', index: 2, localXZ: { x: 22, z: 10 }, deltaY: 2.1, source: 'camera-manual' },
      { id: 'P4', index: 3, localXZ: { x: 10, z: 18 }, deltaY: -0.5, source: 'camera-manual' },
      { id: 'P5', index: 4, localXZ: { x: -2, z: 10 }, deltaY: -0.3, source: 'camera-manual' },
    ];

    const res5 = buildPolygonFromCapturedCorners(fiveCorners, {
      fallbackP1Gps: { lat: 2.1929, lng: -76.6342 },
      compassHeadingDeg: 45,
    });
    expect(res5.ok).toBe(true);
    if (res5.ok) {
      expect(res5.vertexSeeds.length).toBe(5);
      expect(res5.areaM2).toBeGreaterThan(250);
      // Elevaciones normalizadas respecto a P1 = 0.00 m (baseY = 0.5)
      expect(res5.vertexElevationsM.P1).toBe(0);
      expect(res5.vertexElevationsM.P2).toBeCloseTo(1.2, 2);
      expect(res5.vertexElevationsM.P4).toBeCloseTo(-1.0, 2);
    }

    // Polígono auto-cruzado debe ser rechazado limpiamente
    const crossed: CapturedCorner[] = [
      { id: 'P1', index: 0, localXZ: { x: 0, z: 0 }, deltaY: 0, source: 'camera-manual' },
      { id: 'P2', index: 1, localXZ: { x: 20, z: 20 }, deltaY: 0, source: 'camera-manual' },
      { id: 'P3', index: 2, localXZ: { x: 20, z: 0 }, deltaY: 0, source: 'camera-manual' },
      { id: 'P4', index: 3, localXZ: { x: 0, z: 20 }, deltaY: 0, source: 'camera-manual' },
    ];
    const resCrossed = buildPolygonFromCapturedCorners(crossed);
    expect(resCrossed.ok).toBe(false);
  });

  it('computeGpsAutoAnchor devuelve offset (0, 0) en P1 y emite avisos si dist > 50 m o accuracy > 8 m', () => {
    const p1 = { lat: 2.1929, lng: -76.6342 };
    const p2 = { lat: 2.1929, lng: -76.63402 }; // ~20 m al Este

    const atP1 = computeGpsAutoAnchor({
      userLat: p1.lat,
      userLng: p1.lng,
      accuracyM: 3.5,
      headingDeg: 90,
      p1Gps: p1,
      p2Gps: p2,
    });
    expect(atP1.localX).toBeCloseTo(0, 2);
    expect(atP1.localZ).toBeCloseTo(0, 2);
    expect(atP1.distanceToP1M).toBeCloseTo(0, 2);
    expect(atP1.isFarFromPlot).toBe(false);
    expect(atP1.isLowAccuracy).toBe(false);
    expect(atP1.warnings.length).toBe(0);

    // Usuario lejos (> 50 m) y con baja precisión (> 8 m)
    const farUser = computeGpsAutoAnchor({
      userLat: p1.lat + 0.001, // ~111 m al Norte
      userLng: p1.lng,
      accuracyM: 14.2,
      headingDeg: 0,
      p1Gps: p1,
      p2Gps: p2,
    });
    expect(farUser.isFarFromPlot).toBe(true);
    expect(farUser.isLowAccuracy).toBe(true);
    expect(farUser.warnings.length).toBe(2);
  });

  it('trackingBridge suaviza orientación 3DoF, filtra deriva GPS < 1.5m y detecta ARCore nativo con seguridad', async () => {
    expect(await isNativeArCoreAvailable()).toBe(false);
    const avail = await checkNativeArCoreAvailability();
    expect(avail.available).toBe(false);
    expect(avail.status).toBe('web');
    expect(avail.isNative).toBe(false);

    const filter = new LowPassOrientationFilter(0.25);
    const first = filter.update(0.1, Math.PI / 2, 0);
    expect(first.alpha).toBeCloseTo(0.1, 4);
    const second = filter.update(0.5, Math.PI / 2, 0);
    // Suavizado exponencial: 0.1 + (0.5 - 0.1)*0.25 = 0.2
    expect(second.alpha).toBeCloseTo(0.2, 4);

    const gpsFilter = new GpsDriftFilter(1.5, 12, 0.5);
    gpsFilter.setOrigin(0, 0);
    // Movimiento pequeño (< 1.5 m) debe ignorarse
    expect(gpsFilter.considerSample(0.8, 0.4, 4).accepted).toBe(false);
    // Precisión mala (>= 12 m) debe ignorarse
    expect(gpsFilter.considerSample(5, 0, 15).accepted).toBe(false);
    // Movimiento real (> 1.5 m) con buena precisión (< 12 m) se aplica suavemente
    const moved = gpsFilter.considerSample(4, 0, 4);
    expect(moved.accepted).toBe(true);
    expect(moved.x).toBeCloseTo(2, 2);
  });
});

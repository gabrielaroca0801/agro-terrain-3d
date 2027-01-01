import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  computePolygonMetrics,
  createLocalFrame,
  gpsToLocal,
  localToGps,
  type PlotVertex,
} from '../../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../../layout';
import {
  DEFAULT_IRRIGATION_CONFIG,
  computeHazenWilliamsHeadLossM,
  computeIrrigationDesign,
} from '../index';
import {
  DEFAULT_STRUCTURE_CONFIG,
  computeTrellisStructure,
  optimizeWoodCuttingStock,
  type PostSpec,
} from '../../structure';

function createFixture() {
  const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
  const localPts = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
  const vertices: PlotVertex[] = SOTARA_DEFAULT_VERTICES.map((v, idx) => ({
    ...v,
    pos: localPts[idx],
    gps: localToGps(localPts[idx], frame),
  }));
  const metrics = computePolygonMetrics(
    localPts,
    vertices.map((v) => v.id),
    frame,
  );
  const layout = computePlantingLayout(localPts, DEFAULT_PLANTING_CONFIG);
  const structure = computeTrellisStructure(localPts, layout, DEFAULT_STRUCTURE_CONFIG, {
    obstacles: [],
    frame,
    slope: DEFAULT_SLOPE_CONFIG,
  });
  return { frame, localPts, vertices, metrics, layout, structure };
}

describe('Suite Block 9 — Hidráulica Hazen-Williams y Optimizador de Corte FFD', () => {
  it('Hazen-Williams: a mayor caudal o menor diámetro, la pérdida de carga aumenta estrictamente', () => {
    const hfLowFlow = computeHazenWilliamsHeadLossM(60, 800, 26.6, 145);
    const hfHighFlow = computeHazenWilliamsHeadLossM(60, 2400, 26.6, 145);
    expect(hfHighFlow).toBeGreaterThan(hfLowFlow);

    // Mismo caudal, diámetro interno menor (16 mm -> ~13.6 mm) vs mayor (32 mm -> 26.6 mm)
    const hfSmallDiam = computeHazenWilliamsHeadLossM(60, 1500, 13.6, 140);
    const hfLargeDiam = computeHazenWilliamsHeadLossM(60, 1500, 26.6, 140);
    expect(hfSmallDiam).toBeGreaterThan(hfLargeDiam);
  });

  it('presión disponible en gotero crítico aumenta al elevar la torre del tanque', () => {
    const { vertices, metrics, frame, layout } = createFixture();
    const lowTank = computeIrrigationDesign(
      { ...DEFAULT_IRRIGATION_CONFIG, tankElevationMeters: 1.0 },
      vertices,
      metrics.centroid,
      frame,
      layout,
      DEFAULT_SLOPE_CONFIG,
    );
    const highTank = computeIrrigationDesign(
      { ...DEFAULT_IRRIGATION_CONFIG, tankElevationMeters: 6.0 },
      vertices,
      metrics.centroid,
      frame,
      layout,
      DEFAULT_SLOPE_CONFIG,
    );

    expect(highTank.hydraulics.criticalPressureMca).toBeGreaterThan(
      lowTank.hydraulics.criticalPressureMca + 4.5,
    );
    expect(highTank.hydraulics.criticalPressurePsi).toBeGreaterThan(
      lowTank.hydraulics.criticalPressurePsi,
    );
  });

  it('optimizador de corte FFD asigna todos los postes, ninguna vara excede el largo comercial y desperdicio ∈ [0, 100]', () => {
    const { structure } = createFixture();
    const stockLengthM = 6.0;
    const plan = optimizeWoodCuttingStock(structure.posts, stockLengthM);

    const allAssignedIds = [
      ...plan.heavyPoles.flatMap((pole) => pole.cuts.map((c) => c.postId)),
      ...plan.mediumPoles.flatMap((pole) => pole.cuts.map((c) => c.postId)),
    ];

    expect(allAssignedIds.length).toBe(structure.posts.length);
    expect(new Set(allAssignedIds).size).toBe(structure.posts.length);

    for (const pole of [...plan.heavyPoles, ...plan.mediumPoles]) {
      const sumCuts = pole.cuts.reduce((s, c) => s + c.lengthM, 0);
      expect(sumCuts).toBeLessThanOrEqual(stockLengthM + 1e-6);
      expect(pole.usedLengthM).toBeLessThanOrEqual(stockLengthM + 1e-6);
      expect(pole.wasteLengthM).toBeGreaterThanOrEqual(-1e-6);
    }

    expect(plan.wastePercent).toBeGreaterThanOrEqual(0);
    expect(plan.wastePercent).toBeLessThanOrEqual(100);
    expect(plan.totalCommercialPoles).toBe(plan.heavyPolesCount + plan.mediumPolesCount);
  });

  it('FFD empaqueta eficientemente pares de postes de 2.85 m en varas de 6.0 m', () => {
    const syntheticPosts: PostSpec[] = [1, 2, 3, 4].map((idx) => ({
      id: `P-${idx}`,
      role: 'header',
      pos: { x: idx * 3, y: 0 },
      rowIndex: 0,
      heightM: 2.25,
      embedDepthM: 0.6,
      totalLengthM: 2.85,
      diameterCm: 15,
      groundY: 0,
      roofY: 2.25,
      tributaryAreaM2: 6,
      loadKg: 80,
      status: 'ok',
    }));

    const plan = optimizeWoodCuttingStock(syntheticPosts, 6.0);
    expect(plan.heavyPolesCount).toBe(2);
    expect(plan.mediumPolesCount).toBe(0);
    // 6.0 m - (2.85 + 2.85) m - 0.01 m kerf de sierra = 0.29 m sobrante por vara
    expect(plan.heavyPoles[0].wasteLengthM).toBeCloseTo(0.29, 2);
    expect(plan.wastePercent).toBeCloseTo(5.0, 1);
  });
});

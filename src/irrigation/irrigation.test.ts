import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  computePolygonMetrics,
  createLocalFrame,
  gpsToLocal,
  localToGps,
  type PlotVertex,
} from '../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../layout';
import {
  DEFAULT_IRRIGATION_CONFIG,
  DEFAULT_IRRIGATION_PRICES_COP,
  appendIrrigationAndCuttingToCsv,
  computeChristiansenFactor,
  computeHazenWilliamsHeadLossM,
  computeIrrigationBudget,
  computeIrrigationDesign,
  getRecommendedCropIrrigationPreset,
} from './index';
import {
  DEFAULT_ENGINEERING_CONFIG,
  DEFAULT_STRUCTURE_CONFIG,
  computeStructuralEngineering,
  computeTrellisStructure,
} from '../structure';

function buildSotaraPlotFixture() {
  const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
  const localPts = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
  const vertices: PlotVertex[] = SOTARA_DEFAULT_VERTICES.map((v, i) => ({
    ...v,
    pos: localPts[i],
    gps: localToGps(localPts[i], frame),
  }));
  const metrics = computePolygonMetrics(
    localPts,
    vertices.map((v) => v.id),
    frame,
  );
  const layout = computePlantingLayout(localPts, DEFAULT_PLANTING_CONFIG);
  return { frame, localPts, vertices, metrics, layout };
}

describe('Bloque 7 — Motor Hidráulico de Riego por Goteo (Hazen-Williams)', () => {
  it('calcula pérdidas Hazen-Williams y factor de Christiansen F ≈ 0.36 en laterales con múltiples salidas', () => {
    const f15 = computeChristiansenFactor(15);
    expect(f15).toBeGreaterThan(0.35);
    expect(f15).toBeLessThan(0.42);

    // Pérdida en 50m de tubería 32mm (ID 26.6mm, C=145) con 2000 L/h debe ser positiva y pequeña (< 2 m)
    const hf32 = computeHazenWilliamsHeadLossM(50, 2000, 26.6, 145);
    // Mayor diámetro (50mm, ID 42.6mm) reduce drásticamente las pérdidas por fricción (D^4.87)
    const hf50 = computeHazenWilliamsHeadLossM(50, 2000, 42.6, 150);
    expect(hf32).toBeGreaterThan(0.2);
    expect(hf32).toBeLessThan(2.5);
    expect(hf50).toBeLessThan(hf32 * 0.2);
  });

  it('traza matriz, laterales y goteros sobre surcos activos y calcula tiempo de riego y BOM', () => {
    const { frame, vertices, metrics, layout } = buildSotaraPlotFixture();
    const design = computeIrrigationDesign(
      {
        ...DEFAULT_IRRIGATION_CONFIG,
        litersPerPlantDay: 12,
        emittersPerPlant: 2,
        emitterFlowLph: 4,
        tankElevationMeters: 2.0,
        minOperatingPressureMca: 8.0,
      },
      vertices,
      metrics.centroid,
      frame,
      layout,
      DEFAULT_SLOPE_CONFIG, // Terreno plano => P1 por defecto
    );

    expect(design.sourceIsAutoHighestVertex).toBe(true);
    expect(design.sourceVertexLabel).toContain('P1');
    expect(design.laterals.length).toBe(layout.stats.totalRows);
    expect(design.emitters.length).toBe(layout.stats.activeCount);
    // (12 L / (2 * 4 L/h)) * 60 = 90 minutos/día
    expect(design.hydraulics.dailyIrrigationMinutes).toBe(90);
    expect(design.bom.emittersCount).toBe(layout.stats.activeCount * 2);
    expect(design.bom.mainPipeWithWasteM).toBeCloseTo(design.bom.mainPipeNetM * 1.1, 1);
    expect(design.bom.lateralPipeWithWasteM).toBeCloseTo(design.bom.lateralPipeNetM * 1.1, 1);
    expect(design.bom.takeoffConnectorsCount).toBe(design.laterals.length);
    expect(design.bom.endPlugsCount).toBe(design.laterals.length);
    expect(design.bom.filterCount).toBe(1);
    expect(design.bom.airValveCount).toBe(1);
  });

  it('evalúa semáforo hidráulico: gravedad suficiente en ladera vs motobomba cuesta arriba', () => {
    const { frame, vertices, metrics, layout } = buildSotaraPlotFixture();

    // Caso 1: Ladera inclinada 18° con tanque en el vértice más alto y torre 6m => Gravedad suficiente
    const downhillSlope = {
      ...DEFAULT_SLOPE_CONFIG,
      sourceId: 'manual' as const,
      slopeDeg: 18,
      fallAzimuthDeg: 180,
    };
    const gravityRes = computeIrrigationDesign(
      {
        ...DEFAULT_IRRIGATION_CONFIG,
        waterSourcePos: null, // auto elige vértice más alto
        tankElevationMeters: 6.0,
        minOperatingPressureMca: 5.0,
      },
      vertices,
      metrics.centroid,
      frame,
      layout,
      downhillSlope,
    );
    expect(gravityRes.hydraulics.status).toBe('gravity_ok');
    expect(gravityRes.hydraulics.statusLabel).toContain('Gravedad suficiente');
    expect(gravityRes.bom.needsPump).toBe(false);

    // Caso 2: Tanque ubicado manualmente en el punto más bajo (P3/P4) impulsando cuesta arriba => Motobomba
    const lowestVertex = vertices[2].pos;
    const pumpRes = computeIrrigationDesign(
      {
        ...DEFAULT_IRRIGATION_CONFIG,
        waterSourcePos: lowestVertex,
        tankElevationMeters: 0,
        minOperatingPressureMca: 10.0,
      },
      vertices,
      metrics.centroid,
      frame,
      layout,
      downhillSlope,
    );
    expect(pumpRes.hydraulics.status).toBe('pump_required');
    expect(pumpRes.bom.needsPump).toBe(true);
    expect(pumpRes.hydraulics.adtMeters).toBeGreaterThan(10);
    expect(pumpRes.hydraulics.recommendedPumpHp).toBeGreaterThanOrEqual(0.5);

    // Presupuesto de riego incluye la motobomba cuando needsPump=true y exporta CSV extendido
    const irBudget = computeIrrigationBudget(pumpRes.bom, 'COP', DEFAULT_IRRIGATION_PRICES_COP);
    expect(irBudget.totalCost).toBeGreaterThan(0);
    expect(irBudget.items.find((i) => i.key === 'pumpUnit')?.quantity).toBe(1);

    const structure = computeTrellisStructure(
      vertices.map((v) => v.pos),
      layout,
      DEFAULT_STRUCTURE_CONFIG,
      { obstacles: [], frame, slope: downhillSlope },
    );
    const eng = computeStructuralEngineering(structure, DEFAULT_ENGINEERING_CONFIG);
    const csv = appendIrrigationAndCuttingToCsv('ID,Tipo', pumpRes, eng);
    expect(csv).toContain('RESUMEN HIDRAULICO Y MATERIALES DE RIEGO POR GOTEO');
    expect(csv).toContain('PLAN DE CORTE DE VARAS (FFD)');
  });

  it('autocompleta demanda hídrica diferenciada por cultivo', () => {
    expect(getRecommendedCropIrrigationPreset('maracuya').litersPerPlantDay).toBe(12);
    expect(getRecommendedCropIrrigationPreset('aji_pique').litersPerPlantDay).toBe(2.5);
    expect(getRecommendedCropIrrigationPreset('aguacate').litersPerPlantDay).toBe(35);
  });
});

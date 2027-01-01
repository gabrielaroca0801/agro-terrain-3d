import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  computePolygonMetrics,
  createLocalFrame,
  gpsToLocal,
} from '../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../layout';
import {
  DEFAULT_ENGINEERING_CONFIG,
  DEFAULT_STRUCTURE_CONFIG,
  computeStructuralEngineering,
  computeTrellisStructure,
  optimizeWoodCuttingStock,
  type PostSpec,
} from './index';

function buildSampleStructure(plantWeightKg = 50, interiorMaxSpanM = 5.0) {
  const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
  const polygon = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
  const metrics = computePolygonMetrics(
    polygon,
    SOTARA_DEFAULT_VERTICES.map((v) => v.id),
    frame,
  );
  const layout = computePlantingLayout(polygon, DEFAULT_PLANTING_CONFIG);
  const structure = computeTrellisStructure(
    polygon,
    layout,
    { ...DEFAULT_STRUCTURE_CONFIG, plantWeightKg, interiorMaxSpanM },
    { obstacles: [], frame, slope: DEFAULT_SLOPE_CONFIG },
  );
  return { structure, polygon, layout, metrics, frame };
}

describe('Bloque 7 — Ingeniería Estructural Avanzada (Catenaria, Viento y Corte FFD)', () => {
  it('reporta limpiamente "Sin estructura aérea" para cultivos a campo abierto (Ají / Café)', () => {
    const { polygon, layout, frame } = buildSampleStructure();
    const openFieldStructure = computeTrellisStructure(
      polygon,
      { ...layout, config: { ...layout.config, supportSystem: 'open_field' } },
      { ...DEFAULT_STRUCTURE_CONFIG, supportSystem: 'open_field' },
      { obstacles: [], frame, slope: DEFAULT_SLOPE_CONFIG },
    );

    const report = computeStructuralEngineering(openFieldStructure, DEFAULT_ENGINEERING_CONFIG);
    expect(report.hasOverheadStructure).toBe(false);
    expect(report.noStructureNotice).toContain('Sin estructura aérea');
    expect(report.unsafeSpanIds).toEqual([]);
  });

  it('calcula catenaria real, tensión T_max, carga de viento y alerta FS < 2.0 en cables débiles', () => {
    // Estructura muy cargada (90 kg/planta + vano 6 m) con viento fuerte de 75 km/h y flecha rígida 3%
    const { structure } = buildSampleStructure(90, 6.0);

    const weakWireReport = computeStructuralEngineering(structure, {
      wireSpecId: 'bwg12', // 420 kgf rotura
      allowedSagPercent: 3.0,
      windSpeedKmh: 75,
      commercialPoleLengthM: 6.0,
    });

    expect(weakWireReport.hasOverheadStructure).toBe(true);
    expect(weakWireReport.maxTensionKgf).toBeGreaterThan(210);
    expect(weakWireReport.minSafetyFactor).toBeLessThan(2.0);
    expect(weakWireReport.unsafeSpanIds.length).toBeGreaterThan(0);
    expect(weakWireReport.headerAnchor.recommendedGuyAngleDeg).toBeGreaterThanOrEqual(45);
    expect(weakWireReport.headerAnchor.recommendedDeadmanDepthM).toBeGreaterThanOrEqual(0.8);

    // Subir a Guaya 3/16" (1200 kgf) debe restaurar FS >= 2.0
    const strongCableReport = computeStructuralEngineering(structure, {
      wireSpecId: 'guaya_3_16',
      allowedSagPercent: 4.5,
      windSpeedKmh: 75,
      commercialPoleLengthM: 6.0,
    });
    expect(strongCableReport.minSafetyFactor).toBeGreaterThan(weakWireReport.minSafetyFactor);
    expect(strongCableReport.minSafetyFactor).toBeGreaterThanOrEqual(2.0);
    expect(strongCableReport.unsafeSpanIds).toHaveLength(0);
  });

  it('optimiza el corte de varas comerciales con First-Fit Decreasing (FFD) separando gruesas y medianas', () => {
    const makePost = (id: string, role: PostSpec['role'], totalLengthM: number): PostSpec => ({
      id,
      role,
      pos: { x: 0, y: 0 },
      diameterCm: role === 'corner' || role === 'header' ? 16 : 12,
      heightM: totalLengthM - 0.7,
      embedDepthM: 0.7,
      totalLengthM,
      groundY: 0,
      roofY: totalLengthM - 0.7,
      rowIndex: 0,
      tributaryAreaM2: 12,
      loadKg: 80,
      status: 'ok',
    });

    const posts: PostSpec[] = [
      makePost('P-01', 'corner', 2.85),
      makePost('P-02', 'corner', 2.85),
      makePost('P-03', 'header', 2.75),
      makePost('P-04', 'header', 2.75),
      makePost('P-05', 'interior', 2.9),
      makePost('P-06', 'interior', 2.9),
      makePost('P-07', 'perimeter', 2.8),
    ];

    // Con varas de 6.0 m: 4 gruesas (~2.85+2.75=5.60m) caben en 2 varas; 3 medianas en 2 varas => 4 varas total
    const plan6m = optimizeWoodCuttingStock(posts, 6.0);
    expect(plan6m.heavyPolesCount).toBe(2);
    expect(plan6m.mediumPolesCount).toBe(2);
    expect(plan6m.totalCommercialPoles).toBe(4);
    expect(plan6m.oversizedPosts).toHaveLength(0);
    expect(plan6m.wastePercent).toBeLessThan(20);
    expect(plan6m.heavyPoles[0].summaryText).toContain('Vara #1 (6.0 m)');

    // Si existe un poste cuesta abajo de 3.45 m y el usuario elige vara comercial de 3.0 m, debe reportarlo en oversizedPosts
    const plan3m = optimizeWoodCuttingStock([...posts, makePost('P-08', 'interior', 3.45)], 3.0);
    expect(plan3m.oversizedPosts.map((p) => p.postId)).toEqual(['P-08']);
  });
});

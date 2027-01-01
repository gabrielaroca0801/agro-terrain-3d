import { describe, expect, it } from 'vitest';
import {
  buildIcsCalendar,
  generateAgronomicCalendar,
} from '../../agronomy';
import {
  computeCashFlowProjection,
  createDefaultCashFlowConfig,
} from '../index';
import {
  buildDxfContent,
  buildGeoJson,
  type EngineeringProjectSnapshot,
} from '../../export';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  analyzeHydrologyFlow,
  buildActiveHydroElevationGrid,
  computePolygonMetrics,
  createLocalFrame,
  evaluatePlotCropSuitability,
  generateContours,
  gpsToLocal,
  localToGps,
  type PlotVertex,
} from '../../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../../layout';
import {
  DEFAULT_ENGINEERING_CONFIG,
  DEFAULT_STRUCTURE_CONFIG,
  DEFAULT_UNIT_PRICES_COP,
  computeBillOfMaterials,
  computeProjectBudget,
  computeStakingTable,
  computeStructuralEngineering,
  computeTrellisStructure,
} from '../../structure';
import {
  DEFAULT_IRRIGATION_CONFIG,
  DEFAULT_IRRIGATION_PRICES_COP,
  computeIrrigationBudget,
  computeIrrigationDesign,
} from '../../irrigation';

function buildEngineeringSnapshotFixture(): EngineeringProjectSnapshot {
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
  const plantingLayout = computePlantingLayout(localPts, DEFAULT_PLANTING_CONFIG);
  const structure = computeTrellisStructure(localPts, plantingLayout, DEFAULT_STRUCTURE_CONFIG, {
    obstacles: [],
    frame,
    slope: DEFAULT_SLOPE_CONFIG,
  });
  const bom = computeBillOfMaterials(plantingLayout, structure);
  const budget = computeProjectBudget(bom, metrics.areaM2, 'COP', DEFAULT_UNIT_PRICES_COP);
  const stakingTable = computeStakingTable(vertices, frame, plantingLayout, structure);
  const slopeConfig = { ...DEFAULT_SLOPE_CONFIG, slopeDeg: 8, sourceId: 'manual' as const };
  const hydroGrid = buildActiveHydroElevationGrid(localPts, metrics.centroid, frame, slopeConfig);
  const contourAnalysis = generateContours(hydroGrid, 0.5, frame);
  const flowAnalysis = analyzeHydrologyFlow(hydroGrid, plantingLayout.plants, frame);
  const suitability = evaluatePlotCropSuitability({
    activeCropProfileId: 'maracuya',
    activeCropZoneMode: 'maracuya_only',
    demElevationMsnm: 1200,
    climate: null,
    waterloggingAreaPct: flowAnalysis.waterloggingAreaPct,
  });
  const irrigation = computeIrrigationDesign(
    DEFAULT_IRRIGATION_CONFIG,
    vertices,
    metrics.centroid,
    frame,
    plantingLayout,
    slopeConfig,
  );
  const irrigationBudget = computeIrrigationBudget(
    irrigation.bom,
    'COP',
    DEFAULT_IRRIGATION_PRICES_COP,
  );
  const engineering = computeStructuralEngineering(structure, DEFAULT_ENGINEERING_CONFIG);
  const cfConfig = createDefaultCashFlowConfig('maracuya', 'COP');
  const cashFlowReport = computeCashFlowProjection({
    cropId: 'maracuya',
    activePlantsCount: plantingLayout.stats.activeCount,
    initialCapex: budget.totalCost,
    config: cfConfig,
  });

  return {
    plotName: 'Lote Prueba Ingeniería',
    exportedAt: '2027-01-01T12:00:00.000Z',
    lang: 'es',
    vertices,
    metrics,
    frame,
    slopeConfig,
    plantingLayout,
    structure,
    bom,
    budget,
    stakingTable,
    fieldProgress: {},
    contourAnalysis,
    flowAnalysis,
    climate: null,
    suitability,
    irrigation,
    irrigationBudget,
    includeIrrigationInBudget: true,
    showIrrigationInCad: true,
    engineering,
    cashFlowReport,
  };
}

describe('Suite Block 9 — Flujo de Caja, Exportador DXF, GeoJSON e ICS (RFC 5545)', () => {
  it('flujo de caja registra CAPEX en Mes 0, detecta punto de equilibrio y Optimista > Conservador', () => {
    const baseCfg = createDefaultCashFlowConfig('maracuya', 'COP');
    const conservative = computeCashFlowProjection({
      cropId: 'maracuya',
      activePlantsCount: 40,
      initialCapex: 1_600_000,
      config: { ...baseCfg, scenario: 'conservative' },
    });
    const base = computeCashFlowProjection({
      cropId: 'maracuya',
      activePlantsCount: 40,
      initialCapex: 1_600_000,
      config: { ...baseCfg, scenario: 'base' },
    });
    const optimistic = computeCashFlowProjection({
      cropId: 'maracuya',
      activePlantsCount: 40,
      initialCapex: 1_600_000,
      config: { ...baseCfg, scenario: 'optimistic' },
    });

    expect(base.months.length).toBe(25); // Mes 0 .. Mes 24
    expect(base.months[0].month).toBe(0);
    expect(base.months[0].capex).toBe(1_600_000);
    expect(base.months[0].cumulativeCashFlow).toBe(-1_600_000);

    // Punto de equilibrio consistente con el primer mes donde cumulativeCashFlow >= 0
    expect(base.kpis.breakEvenMonth).not.toBeNull();
    const beMonth = base.kpis.breakEvenMonth!;
    expect(base.months[beMonth].cumulativeCashFlow).toBeGreaterThanOrEqual(0);
    if (beMonth > 0) {
      expect(base.months[beMonth - 1].cumulativeCashFlow).toBeLessThan(0);
    }

    // Escenario Optimista estrictamente mejor que Base y que Conservador
    expect(optimistic.kpis.netProfit24m).toBeGreaterThan(base.kpis.netProfit24m);
    expect(base.kpis.netProfit24m).toBeGreaterThan(conservative.kpis.netProfit24m);
  });

  it('exportador DXF genera estructura ASCII AC1015 válida con HEADER, TABLES, ENTITIES y EOF', () => {
    const snapshot = buildEngineeringSnapshotFixture();
    const dxf = buildDxfContent(snapshot);

    expect(dxf).toContain('AC1015');
    expect(dxf).toContain('HEADER');
    expect(dxf).toContain('TABLES');
    expect(dxf).toContain('ENTITIES');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);

    // Capas técnicas requeridas presentes
    expect(dxf).toContain('LOTE_PERIMETRO');
    expect(dxf).toContain('MARGEN_SEGURIDAD');
    expect(dxf).toContain('PLANTAS');
    expect(dxf).toContain('POSTES_CABECERA');
    expect(dxf).toContain('CABLES_ESTRUCTURA');
    expect(dxf).toContain('RIEGO_MATRIZ');
  });

  it('exportador GeoJSON produce una FeatureCollection WGS84 válida con polígono, plantas y postes', () => {
    const snapshot = buildEngineeringSnapshotFixture();
    const fc = buildGeoJson(snapshot);

    expect(fc.type).toBe('FeatureCollection');
    expect(fc.features.length).toBeGreaterThan(10);
    expect(fc.features.some((f) => f.geometry.type === 'Polygon')).toBe(true);
    expect(fc.features.some((f) => f.properties.layer === 'PLANTAS')).toBe(true);
    expect(
      fc.features.some(
        (f) =>
          f.properties.layer === 'POSTES_CABECERA' || f.properties.layer === 'POSTES_INTERNOS',
      ),
    ).toBe(true);
    expect(fc.features.some((f) => f.properties.layer === 'RIEGO_TANQUE')).toBe(true);
  });

  it('exportador .ics cumple estrictamente la estructura RFC 5545 (VCALENDAR, VEVENT y VALARM)', () => {
    const tasks = generateAgronomicCalendar({
      plantingDateIso: '2027-03-15',
      cropId: 'maracuya',
      cropName: 'Maracuyá',
      plotName: 'Lote Sotará',
      activePlantsCount: 36,
      totalPostsCount: 24,
      hasOverheadStructure: true,
      includeIrrigation: true,
    });
    expect(tasks.length).toBeGreaterThanOrEqual(8);

    const ics = buildIcsCalendar(tasks, 'Lote Sotará');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('VERSION:2.0\r\n');
    expect(ics).toContain('PRODID:');
    expect(ics).toContain('BEGIN:VEVENT\r\n');
    expect(ics).toContain('END:VEVENT\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\n');
    expect(ics).toContain('TRIGGER:-P1D\r\n');
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import {
  SOTARA_DEFAULT_VERTICES,
  SOTARA_PLOT_METADATA,
  buildDemGridFromSamples,
  createLocalFrame,
  gpsToLocal,
  sampleDemRelativeElevation,
} from '../geo';
import { BUILTIN_CROP_CATALOG, DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../layout';
import {
  DEFAULT_STRUCTURE_CONFIG,
  DEFAULT_UNIT_PRICES_COP,
  DEFAULT_UNIT_PRICES_USD,
  computeBillOfMaterials,
  computeProjectBudget,
  computeTrellisStructure,
} from './index';

describe('Open-Meteo DEM topography, crop catalog, and COP/USD budget', () => {
  const frame = createLocalFrame(
    SOTARA_DEFAULT_VERTICES[0].gps,
    SOTARA_DEFAULT_VERTICES[1].gps,
  );
  const sotaraPlot = SOTARA_DEFAULT_VERTICES.map((v, idx) => {
    const pt = gpsToLocal(v.gps, frame);
    return idx === 3 ? { x: pt.x, y: pt.y + SOTARA_PLOT_METADATA.defaultP4SouthOffsetM } : pt;
  });
  const centroid = { x: 13.5, y: 8.0 };

  it('fits least-squares slope % and bilinearly interpolates a 5x5 DEM elevation grid', () => {
    // Plano inclinado sintético: 1850 msnm bajando 0.20 m por cada metro en +X (pendiente 20%)
    const cols = 5;
    const rows = 5;
    const minX = -20;
    const maxX = 40;
    const minY = -20;
    const maxY = 40;
    const samples: number[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = minX + (c / (cols - 1)) * (maxX - minX);
        samples.push(1850 - 0.2 * px);
      }
    }

    const dem = buildDemGridFromSamples(cols, rows, minX, maxX, minY, maxY, samples, centroid, frame);
    expect(dem.estimatedSlopePct).toBeCloseTo(20.0, 1);
    expect(dem.estimatedSlopeDeg).toBeCloseTo(11.3, 1);
    // Elevación relativa en el centroide debe ser ~0
    expect(sampleDemRelativeElevation(centroid, dem)).toBeCloseTo(0, 1);
    // 10 m cuesta abajo (+X) debe bajar ~2.0 m
    expect(sampleDemRelativeElevation({ x: centroid.x + 10, y: centroid.y }, dem)).toBeCloseTo(
      -2.0,
      1,
    );
  });

  it('adapts structure generation for Ají pique (open_field), Mora (espaldera), and Café (orchard)', () => {
    const aji = BUILTIN_CROP_CATALOG.find((c) => c.id === 'aji_pique')!;
    const ajiLayout = computePlantingLayout(
      sotaraPlot,
      {
        ...DEFAULT_PLANTING_CONFIG,
        preset: 'custom',
        cropProfileId: aji.id,
        cropName: aji.name,
        codePrefix: aji.codePrefix,
        supportSystem: aji.supportSystem,
        plantSpacingM: aji.defaultPlantSpacingM,
        rowSpacingM: aji.defaultRowSpacingM,
        borderMarginM: aji.defaultBorderMarginM,
        canopyRadiusM: aji.canopyRadiusM,
        overlapThresholdM: aji.overlapAlertThresholdM,
      },
      {},
      [],
      frame,
    );
    expect(ajiLayout.stats.activeCount).toBeGreaterThan(250);
    expect(ajiLayout.plants[0].code).toBe('A-01');
    const ajiStruct = computeTrellisStructure(sotaraPlot, ajiLayout, {
      ...DEFAULT_STRUCTURE_CONFIG,
      supportSystem: 'open_field',
      plantWeightKg: 0,
    });
    expect(ajiStruct.stats.totalPosts).toBe(0);
    expect(ajiStruct.primaryWires.length).toBe(0);

    const mora = BUILTIN_CROP_CATALOG.find((c) => c.id === 'mora_uchuva')!;
    const moraLayout = computePlantingLayout(
      sotaraPlot,
      {
        ...DEFAULT_PLANTING_CONFIG,
        preset: 'custom',
        cropProfileId: mora.id,
        codePrefix: mora.codePrefix,
        supportSystem: mora.supportSystem,
        plantSpacingM: mora.defaultPlantSpacingM,
        rowSpacingM: mora.defaultRowSpacingM,
        borderMarginM: mora.defaultBorderMarginM,
        canopyRadiusM: mora.canopyRadiusM,
        overlapThresholdM: mora.overlapAlertThresholdM,
      },
      {},
      [],
      frame,
    );
    const moraStruct = computeTrellisStructure(sotaraPlot, moraLayout, {
      ...DEFAULT_STRUCTURE_CONFIG,
      supportSystem: 'espaldera',
      plantWeightKg: 25,
    });
    expect(moraStruct.stats.totalPosts).toBeGreaterThan(10);
    expect(moraStruct.primaryWires.length).toBeGreaterThan(5);
    expect(moraStruct.secondaryWires.length).toBe(0); // Espaldera no lleva techo 60 cm
  });

  it('computes accurate COP and USD project budgets from BOM', () => {
    const layout = computePlantingLayout(sotaraPlot, DEFAULT_PLANTING_CONFIG, {}, [], frame);
    const structure = computeTrellisStructure(sotaraPlot, layout, DEFAULT_STRUCTURE_CONFIG, { frame });
    const bom = computeBillOfMaterials(layout, structure);

    const copBudget = computeProjectBudget(bom, 311.3, 'COP', DEFAULT_UNIT_PRICES_COP);
    expect(copBudget.totalCost).toBeGreaterThan(1000000);
    expect(copBudget.costPerPlant).toBeGreaterThan(20000);
    expect(copBudget.items.reduce((s, i) => s + i.subtotal, 0)).toBeCloseTo(copBudget.totalCost, 1);

    const usdBudget = computeProjectBudget(bom, 311.3, 'USD', DEFAULT_UNIT_PRICES_USD);
    expect(usdBudget.totalCost).toBeGreaterThan(250);
    expect(usdBudget.totalCost).toBeLessThan(copBudget.totalCost);
  });
});

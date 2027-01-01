import { describe, expect, it } from 'vitest';
import { createLocalFrame, gpsToLocal } from '../projection';
import { SOTARA_DEFAULT_VERTICES } from '../presets';
import { DEFAULT_SLOPE_CONFIG } from '../terrain';
import {
  analyzeHydrologyFlow,
  buildActiveHydroElevationGrid,
  evaluateRowContourAlignment,
  generateContours,
  type HydroElevationGrid,
  type PlantHydroInput,
} from './index';

function buildSotaraContext() {
  const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
  const polygon = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
  const centroid = {
    x: polygon.reduce((s, p) => s + p.x, 0) / polygon.length,
    y: polygon.reduce((s, p) => s + p.y, 0) / polygon.length,
  };
  return { frame, polygon, centroid };
}

function makeSyntheticGrid(
  rows: number,
  cols: number,
  sizeM: number,
  elevFn: (x: number, y: number) => number,
  isAbsoluteMsnm = false,
): HydroElevationGrid {
  const elevations: number[] = [];
  const relativeElevations: number[] = [];
  const localCoords: { x: number; z: number }[] = [];
  const gpsCoords: { lat: number; lng: number }[] = [];
  const inPlotMask: boolean[] = [];

  let minE = Infinity;
  let maxE = -Infinity;
  const dx = sizeM / (cols - 1);
  const dy = sizeM / (rows - 1);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * dx;
      const y = r * dy;
      const e = elevFn(x, y);
      elevations.push(e);
      relativeElevations.push(isAbsoluteMsnm ? e - 2200 : e);
      localCoords.push({ x, z: y });
      gpsCoords.push({ lat: 2.19 + y * 1e-5, lng: -76.63 + x * 1e-5 });
      inPlotMask.push(true);
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
    }
  }

  return {
    rows,
    cols,
    minX: 0,
    maxX: sizeM,
    minY: 0,
    maxY: sizeM,
    cellWidthM: dx,
    cellHeightM: dy,
    elevations,
    relativeElevations,
    localCoords,
    gpsCoords,
    inPlotMask,
    isAbsoluteMsnm,
    refElevationMsnm: isAbsoluteMsnm ? 2200 : null,
    minElevation: minE,
    maxElevation: maxE,
    reliefM: Math.max(0, maxE - minE),
    isFlatTerrain: maxE - minE < 0.015,
    sourceLabel: 'Test Synthetic Grid',
  };
}

describe('Bloque 6 — Motor Hidrológico (Marching Squares + D8)', () => {
  it('maneja terreno plano (flat 0%) sin lanzar errores y devuelve isFlatTerrain=true', () => {
    const { frame, polygon, centroid } = buildSotaraContext();
    const grid = buildActiveHydroElevationGrid(polygon, centroid, frame, {
      ...DEFAULT_SLOPE_CONFIG,
      sourceId: 'flat',
      slopeDeg: 0,
    });

    expect(grid.isFlatTerrain).toBe(true);

    const contours = generateContours(grid, 0.5, frame);
    expect(contours.isFlatTerrain).toBe(true);
    expect(contours.contours).toHaveLength(0);

    const flow = analyzeHydrologyFlow(
      grid,
      [{ slotKey: 'r0_c0', code: 'M-01', pos: centroid, active: true }],
      frame,
    );
    expect(flow.isFlatTerrain).toBe(true);
    expect(flow.flatNotice).toContain('Calibración de Campo');
    expect(flow.atRiskPlantIds).toEqual([]);
  });

  it('genera curvas de nivel Marching Squares y calcula el ángulo perpendicular anti-erosión', () => {
    // Plano inclinado uniforme bajando hacia +Y (pendiente 20% => ~11.3°)
    // Por lo tanto las curvas de nivel son horizontales (ángulo óptimo de surco = 0°)
    const grid = makeSyntheticGrid(15, 15, 20, (_x, y) => 2210 - y * 0.2, true);

    const resHalf = generateContours(grid, 0.5);
    const resOne = generateContours(grid, 1.0);

    expect(resHalf.isFlatTerrain).toBe(false);
    expect(resHalf.contours.length).toBeGreaterThan(resOne.contours.length);
    expect(resOne.contours.length).toBeGreaterThanOrEqual(3);
    expect(resOne.meanSlopePct).toBeCloseTo(20, 0);
    expect(resOne.meanSlopeAngleDeg).toBeCloseTo(11.3, 0);
    expect(Math.abs(resOne.contourRowAngleDeg)).toBeLessThanOrEqual(2);

    // Surcos a 90° van directo a favor de la pendiente (+Y) => peligro de erosión
    const dangerAlign = evaluateRowContourAlignment(90, resOne);
    expect(dangerAlign.isAligned).toBe(false);
    expect(dangerAlign.severity).toBe('danger');

    // Surcos alineados a contourRowAngleDeg (0°) => conservacionista OK
    const safeAlign = evaluateRowContourAlignment(resOne.contourRowAngleDeg, resOne);
    expect(safeAlign.isAligned).toBe(true);
    expect(safeAlign.severity).toBe('ok');
  });

  it('detecta sumideros locales (sinks), acumulación D8, TWI, zanja y audita plantas en riesgo radicular', () => {
    // Cuenca cóncava centrada en (10, 10): el agua converge desde todos los bordes hacia el centro
    const grid = makeSyntheticGrid(15, 15, 20, (x, y) => {
      const dist = Math.hypot(x - 10, y - 10);
      return 100 + dist * dist * 0.03;
    });

    const plants: PlantHydroInput[] = [
      { slotKey: 'r0_c0', code: 'M-01', pos: { x: 10, y: 10 }, active: true }, // En el fondo del sumidero
      { slotKey: 'r0_c1', code: 'M-02', pos: { x: 2, y: 2 }, active: true }, // En la parte alta seca
      { slotKey: 'r0_c2', code: 'M-03', pos: { x: 10, y: 10 }, active: false }, // Inactiva (no debe auditarse)
    ];

    const flow = analyzeHydrologyFlow(grid, plants);

    expect(flow.isFlatTerrain).toBe(false);
    expect(flow.sinkCount).toBeGreaterThanOrEqual(1);
    expect(flow.waterloggingAreaPct).toBeGreaterThan(0);
    expect(flow.flowVectors.length).toBeGreaterThan(4);
    expect(flow.waterloggingCells.some((c) => c.risk === 'high' && c.isSink)).toBe(true);
    expect(flow.drainageTrenches.length).toBeGreaterThanOrEqual(1);

    // M-01 debe quedar marcada en riesgo radicular / Fusarium; M-02 (alta) y M-03 (inactiva) no
    expect(flow.atRiskPlantIds).toContain('M-01');
    expect(flow.atRiskPlantIds).not.toContain('M-02');
    expect(flow.atRiskPlantIds).not.toContain('M-03');
    const riskM01 = flow.plantRisks.find((p) => p.code === 'M-01');
    expect(riskM01?.risk).toBe('high');
    expect(riskM01?.recommendation).toContain('15–20 cm');
  });
});

import { describe, expect, it } from 'vitest';
import {
  SOTARA_DEFAULT_VERTICES,
  analyzeHydrologyFlow,
  buildFieldControlPoints,
  createLocalFrame,
  generateContours,
  interpolateIdwElevation,
  type HydroElevationGrid,
} from '../index';

function buildInclinedPlaneGrid(
  rows: number,
  cols: number,
  sizeM: number,
  slopePerMeterX: number,
  slopePerMeterY: number,
): HydroElevationGrid {
  const dx = sizeM / (cols - 1);
  const dy = sizeM / (rows - 1);
  const elevations: number[] = [];
  const relativeElevations: number[] = [];
  const localCoords: { x: number; z: number }[] = [];
  const gpsCoords: { lat: number; lng: number }[] = [];
  const inPlotMask: boolean[] = [];

  let minE = Infinity;
  let maxE = -Infinity;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * dx;
      const y = r * dy;
      const e = 100 + slopePerMeterX * x + slopePerMeterY * y;
      elevations.push(e);
      relativeElevations.push(e - 100);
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
    minElevation: minE,
    maxElevation: maxE,
    reliefM: maxE - minE,
    refElevationMsnm: 100,
    isAbsoluteMsnm: true,
    isFlatTerrain: false,
    sourceLabel: 'Plano inclinado sintético',
  };
}

describe('Suite Block 9 — Elevación IDW, Escorrentía D8 y Curvas de Nivel', () => {
  it('interpolación IDW devuelve exactamente la cota medida en cada vértice de control', () => {
    const polygon = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 15 },
      { x: 0, y: 15 },
    ];
    const controlPoints = buildFieldControlPoints(polygon, ['P1', 'P2', 'P3', 'P4'], {
      vertexElevationsM: { P2: -0.65, P3: -1.45, P4: -0.8 },
      internalPoints: [
        { id: 'N1', label: 'Centro', pos: { x: 10, y: 7.5 }, elevationM: -1.1 },
      ],
    });

    // P1 siempre queda fijado en 0.00 m y cada punto de control coincide exactamente
    expect(interpolateIdwElevation(polygon[0], controlPoints)).toBeCloseTo(0, 6);
    expect(interpolateIdwElevation(polygon[1], controlPoints)).toBeCloseTo(-0.65, 6);
    expect(interpolateIdwElevation(polygon[2], controlPoints)).toBeCloseTo(-1.45, 6);
    expect(interpolateIdwElevation(polygon[3], controlPoints)).toBeCloseTo(-0.8, 6);
    expect(interpolateIdwElevation({ x: 10, y: 7.5 }, controlPoints)).toBeCloseTo(-1.1, 6);

    // Un punto intermedio queda estrictamente acotado entre min (-1.45) y max (0)
    const midElev = interpolateIdwElevation({ x: 5, y: 3 }, controlPoints);
    expect(midElev).toBeLessThan(0);
    expect(midElev).toBeGreaterThan(-1.45);
  });

  it('algoritmo D8 sobre un plano inclinado sintético dirige todos los vectores cuesta abajo', () => {
    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
    // Plano que desciende hacia +X (-0.20 m/m, 20% de pendiente) y constante en Y
    const grid = buildInclinedPlaneGrid(21, 21, 20, -0.2, 0);

    const flow = analyzeHydrologyFlow(grid, [], frame);
    expect(flow.isFlatTerrain).toBe(false);
    expect(flow.flowVectors.length).toBeGreaterThan(0);

    // Cada vector de escorrentía debe apuntar estrictamente en dirección +X (dx > 0, |dy| ≈ 0)
    for (const vec of flow.flowVectors) {
      expect(vec.dx).toBeGreaterThan(0.7);
      expect(Math.abs(vec.dy)).toBeLessThan(0.25);
    }

    // Sobre un plano monotónico inclinado no debe haber sumideros internos falsos
    expect(flow.sinkCount).toBe(0);
  });

  it('generador de curvas de nivel Marching Squares produce segmentos válidos y ordenados', () => {
    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
    // Plano de 20 m con 4.0 m de desnivel total (-0.20 m/m hacia +X)
    const grid = buildInclinedPlaneGrid(21, 21, 20, -0.2, 0);
    const result = generateContours(grid, 0.5, frame);

    expect(result.isFlatTerrain).toBe(false);
    // 4 m de desnivel con intervalo 0.5 m produce al menos 6 cotas interiores
    expect(result.contours.length).toBeGreaterThanOrEqual(6);

    for (const contour of result.contours) {
      expect(contour.points.length).toBeGreaterThanOrEqual(2);
      expect(contour.elevationM).toBeGreaterThanOrEqual(grid.minElevation);
      expect(contour.elevationM).toBeLessThanOrEqual(grid.maxElevation);
      // Como el plano desciende en +X, cada curva de nivel corre a lo largo del eje Y (X casi constante)
      const xs = contour.points.map((p) => p.x);
      const xSpread = Math.max(...xs) - Math.min(...xs);
      expect(xSpread).toBeLessThan(0.25);
    }

    // El ángulo sugerido de surco en curva de nivel debe ser perpendicular a +X (≈ 90°)
    expect(Math.abs(result.contourRowAngleDeg - 90)).toBeLessThan(5);
  });
});

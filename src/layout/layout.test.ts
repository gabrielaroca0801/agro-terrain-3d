import { describe, expect, it } from 'vitest';
import { SOTARA_DEFAULT_VERTICES, SOTARA_PLOT_METADATA, createLocalFrame, gpsToLocal } from '../geo';
import {
  DEFAULT_PLANTING_CONFIG,
  computePlantingLayout,
  distancePointToPolygonBoundary,
  isPointInPolygon,
} from './index';

describe('Agronomic planting layout engine (src/layout)', () => {
  const frame = createLocalFrame(
    SOTARA_DEFAULT_VERTICES[0].gps,
    SOTARA_DEFAULT_VERTICES[1].gps,
  );
  const sotaraPlot = SOTARA_DEFAULT_VERTICES.map((v, idx) => {
    const pt = gpsToLocal(v.gps, frame);
    return idx === 3 ? { x: pt.x, y: pt.y + SOTARA_PLOT_METADATA.defaultP4SouthOffsetM } : pt;
  });

  it('respects the 1.2 m perimeter margin for every generated plant', () => {
    const result = computePlantingLayout(sotaraPlot, DEFAULT_PLANTING_CONFIG);
    expect(result.plants.length).toBeGreaterThan(0);
    for (const plant of result.plants) {
      expect(isPointInPolygon(plant.pos, sotaraPlot)).toBe(true);
      expect(distancePointToPolygonBoundary(plant.pos, sotaraPlot)).toBeGreaterThanOrEqual(
        1.2 - 1e-4,
      );
    }
  });

  it('produces healthy zero-overlap layout with "Óptimo holgado" (3.0 m x 3.0 m)', () => {
    const result = computePlantingLayout(sotaraPlot, {
      ...DEFAULT_PLANTING_CONFIG,
      preset: 'optimal_3x3',
    });
    expect(result.resolved.plantSpacingM).toBe(3.0);
    expect(result.resolved.rowSpacingM).toBe(3.0);
    expect(result.resolved.pattern).toBe('grid');
    expect(result.stats.activeCount).toBeGreaterThanOrEqual(20);
    expect(result.stats.hasOverlapAlert).toBe(false);
    expect(result.stats.minNeighborDistM ?? 0).toBeGreaterThanOrEqual(2.99);
  });

  it('auto-tunes "Meta 35–40 plantas" into 35–40 seedlings between 2.4 m and 2.7 m', () => {
    const result = computePlantingLayout(sotaraPlot, {
      ...DEFAULT_PLANTING_CONFIG,
      preset: 'target_35_40',
    });
    expect(result.stats.activeCount).toBeGreaterThanOrEqual(35);
    expect(result.stats.activeCount).toBeLessThanOrEqual(40);
    expect(result.resolved.plantSpacingM).toBeGreaterThanOrEqual(2.4);
    expect(result.resolved.plantSpacingM).toBeLessThanOrEqual(2.7);
  });

  it('splits into 2 crop blocks without ever mixing Maracuyá and Granadilla in the same row', () => {
    const result = computePlantingLayout(sotaraPlot, {
      ...DEFAULT_PLANTING_CONFIG,
      cropZoneMode: 'split_blocks',
      maracuyaRowRatio: 0.5,
    });
    expect(result.stats.maracuyaCount).toBeGreaterThan(0);
    expect(result.stats.granadillaCount).toBeGreaterThan(0);

    const rowSpeciesMap = new Map<number, Set<string>>();
    for (const plant of result.plants) {
      let set = rowSpeciesMap.get(plant.rowIndex);
      if (!set) {
        set = new Set();
        rowSpeciesMap.set(plant.rowIndex, set);
      }
      set.add(plant.species);
    }
    for (const speciesSet of rowSpeciesMap.values()) {
      expect(speciesSet.size).toBe(1);
    }
  });

  it('flags canopy overlap warnings when spacing < 2.3 m and ignores disabled plants', () => {
    const tight = computePlantingLayout(sotaraPlot, {
      ...DEFAULT_PLANTING_CONFIG,
      preset: 'custom',
      plantSpacingM: 2.15,
      rowSpacingM: 2.5,
      pattern: 'grid',
    });
    expect(tight.stats.hasOverlapAlert).toBe(true);
    expect(tight.stats.warningPairCount).toBeGreaterThan(0);

    // Desactivar la primera planta la saca del conteo activo y reduce sus pares de solapamiento
    const firstKey = tight.plants[0].slotKey;
    const withDisabled = computePlantingLayout(
      sotaraPlot,
      {
        ...DEFAULT_PLANTING_CONFIG,
        preset: 'custom',
        plantSpacingM: 2.15,
        rowSpacingM: 2.5,
        pattern: 'grid',
      },
      { [firstKey]: { active: false } },
    );
    expect(withDisabled.stats.disabledCount).toBe(1);
    expect(withDisabled.overlaps.some((o) => o.plantAKey === firstKey || o.plantBKey === firstKey)).toBe(
      false,
    );
  });

  it('detects danger overlap (< 2.0 m) when a plant is nudged manually too close to a neighbor', () => {
    const base = computePlantingLayout(sotaraPlot, {
      ...DEFAULT_PLANTING_CONFIG,
      preset: 'custom',
      plantSpacingM: 2.5,
      rowSpacingM: 2.5,
      pattern: 'grid',
    });
    // Buscar dos plantas adyacentes en la misma fila
    const pA = base.plants[0];
    const pB = base.plants.find((p) => p.rowIndex === pA.rowIndex && p.colIndex === pA.colIndex + 1);
    expect(pB).toBeDefined();
    if (!pB) return;

    const dx = pB.basePos.x - pA.basePos.x;
    const dy = pB.basePos.y - pA.basePos.y;
    const dist = Math.hypot(dx, dy);
    // Acercar pA hacia pB dejando ~1.8 m entre ellas
    const shift = dist - 1.8;
    const moved = computePlantingLayout(
      sotaraPlot,
      {
        ...DEFAULT_PLANTING_CONFIG,
        preset: 'custom',
        plantSpacingM: 2.5,
        rowSpacingM: 2.5,
        pattern: 'grid',
      },
      {
        [pA.slotKey]: {
          offsetX: (dx / dist) * shift,
          offsetY: (dy / dist) * shift,
        },
      },
    );
    expect(moved.stats.dangerPairCount).toBeGreaterThanOrEqual(1);
    expect(moved.stats.movedCount).toBe(1);
  });
});

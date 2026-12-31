import { describe, expect, it } from 'vitest';
import { SOTARA_DEFAULT_VERTICES, SOTARA_PLOT_METADATA, createLocalFrame, gpsToLocal } from '../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout, isPointInPolygon } from '../layout';
import { DEFAULT_STRUCTURE_CONFIG, computeTrellisStructure } from './index';

describe('Trellis structural engineering module (src/structure)', () => {
  const frame = createLocalFrame(
    SOTARA_DEFAULT_VERTICES[0].gps,
    SOTARA_DEFAULT_VERTICES[1].gps,
  );
  const sotaraPlot = SOTARA_DEFAULT_VERTICES.map((v, idx) => {
    const pt = gpsToLocal(v.gps, frame);
    return idx === 3 ? { x: pt.x, y: pt.y + SOTARA_PLOT_METADATA.defaultP4SouthOffsetM } : pt;
  });
  const layout = computePlantingLayout(sotaraPlot, DEFAULT_PLANTING_CONFIG);

  it('generates uniquely numbered corner, header, perimeter, and interior posts', () => {
    const res = computeTrellisStructure(sotaraPlot, layout, DEFAULT_STRUCTURE_CONFIG);
    expect(res.stats.cornerPosts).toBe(4);
    expect(res.stats.headerPosts).toBeGreaterThan(0);
    expect(res.stats.interiorPosts).toBeGreaterThan(0);

    const ids = new Set(res.posts.map((p) => p.id));
    expect(ids.size).toBe(res.posts.length);
    expect(res.posts[0].id).toBe('P-01');
    expect(res.posts[0].totalLengthM).toBeCloseTo(
      DEFAULT_STRUCTURE_CONFIG.canopyHeightM + DEFAULT_STRUCTURE_CONFIG.embedDepthM,
      2,
    );
  });

  it('places diagonal guy wire anchors strictly outside the polygon for corners and headers', () => {
    const res = computeTrellisStructure(sotaraPlot, layout, DEFAULT_STRUCTURE_CONFIG);
    expect(res.anchors.length).toBeGreaterThanOrEqual(8);
    for (const anchor of res.anchors) {
      expect(isPointInPolygon(anchor.anchorPos, sotaraPlot)).toBe(false);
      expect(anchor.cableLengthM).toBeGreaterThan(2.0);
    }
  });

  it('generates gauge-12 primary wires and 60 cm gauge-14/16 secondary roof mesh', () => {
    const res = computeTrellisStructure(sotaraPlot, layout, DEFAULT_STRUCTURE_CONFIG);
    expect(res.primaryWires.length).toBeGreaterThan(10);
    expect(res.secondaryWires.length).toBeGreaterThan(40);
    expect(res.stats.primaryWireTotalM).toBeGreaterThan(120);
    expect(res.stats.secondaryWireTotalM).toBeGreaterThan(700);
  });

  it('computes tributary area and flags critical spans when max span or plant weight increases', () => {
    const normal = computeTrellisStructure(sotaraPlot, layout, {
      ...DEFAULT_STRUCTURE_CONFIG,
      interiorMaxSpanM: 4.5,
      perimeterPostSpacingM: 4.5,
      plantWeightKg: 50,
    });
    expect(normal.stats.totalCanopyLoadKg).toBe(layout.stats.activeCount * 50);
    expect(normal.stats.maxSpanM).toBeLessThanOrEqual(5.0);

    // Aumentar el vano a 6.0 m y el peso por planta a 80 kg debe disparar alertas críticas
    const overloaded = computeTrellisStructure(sotaraPlot, layout, {
      ...DEFAULT_STRUCTURE_CONFIG,
      interiorMaxSpanM: 6.0,
      perimeterPostSpacingM: 6.0,
      plantWeightKg: 80,
    });
    expect(overloaded.stats.hasCriticalAlerts).toBe(true);
    expect(overloaded.alerts.length).toBeGreaterThan(0);
    expect(overloaded.stats.criticalSpanCount).toBeGreaterThan(0);
  });

  it('excludes plants/posts inside obstacles and elongates downhill posts in level-roof mode', () => {
    const obstacle = {
      id: 'OBS-1',
      kind: 'tree' as const,
      label: 'Árbol existente',
      pos: layout.plants[10].pos,
      radiusM: 2.0,
      heightM: 5.0,
    };
    const layoutWithObs = computePlantingLayout(sotaraPlot, DEFAULT_PLANTING_CONFIG, {}, [obstacle]);
    expect(layoutWithObs.stats.excludedByObstaclesCount).toBeGreaterThanOrEqual(1);
    for (const plant of layoutWithObs.plants) {
      expect(Math.hypot(plant.pos.x - obstacle.pos.x, plant.pos.y - obstacle.pos.y)).toBeGreaterThanOrEqual(
        obstacle.radiusM - 1e-4,
      );
    }

    const levelStruct = computeTrellisStructure(sotaraPlot, layoutWithObs, DEFAULT_STRUCTURE_CONFIG, {
      obstacles: [obstacle],
      frame,
      slope: { slopeDeg: 15, fallAzimuthDeg: 180, roofMode: 'level' },
    });
    expect(levelStruct.stats.maxPostLengthM).toBeGreaterThan(levelStruct.stats.minPostLengthM + 1.5);
  });
});

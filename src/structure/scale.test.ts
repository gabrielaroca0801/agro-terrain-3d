import { describe, expect, it } from 'vitest';
import { SOTARA_DEFAULT_VERTICES, createLocalFrame } from '../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../layout';
import { DEFAULT_STRUCTURE_CONFIG, computeTrellisStructure } from './index';

describe('High-scale performance (>10,000 plants & thousands of posts)', () => {
  it('computes 10,000+ plants and thousands of posts in O(N) without hanging', () => {
    const frame = createLocalFrame(
      SOTARA_DEFAULT_VERTICES[0].gps,
      SOTARA_DEFAULT_VERTICES[1].gps,
    );
    // Finca de ~7.5 hectáreas (300 m x 250 m) -> ~10.000+ plantas a 2.7 m x 2.7 m
    const largeFarm = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 250 },
      { x: 0, y: 250 },
    ];

    const t0 = performance.now();
    const layout = computePlantingLayout(largeFarm, {
      ...DEFAULT_PLANTING_CONFIG,
      preset: 'custom',
      plantSpacingM: 2.7,
      rowSpacingM: 2.7,
      pattern: 'grid',
      borderMarginM: 1.5,
    });
    const structure = computeTrellisStructure(largeFarm, layout, DEFAULT_STRUCTURE_CONFIG, {
      frame,
    });
    const elapsedMs = performance.now() - t0;

    expect(layout.stats.activeCount).toBeGreaterThanOrEqual(10000);
    expect(structure.stats.totalPosts).toBeGreaterThan(2500);
    expect(structure.primaryWires.length).toBeGreaterThan(2500);
    // Debe completarse con holgura en menos de 4 segundos incluso en CI lento
    expect(elapsedMs).toBeLessThan(4000);
  });
});

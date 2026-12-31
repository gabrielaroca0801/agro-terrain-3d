import { describe, expect, it } from 'vitest';
import {
  SOTARA_DEFAULT_VERTICES,
  SOTARA_PLOT_METADATA,
  createLocalFrame,
  gpsToLocal,
  localToGps,
  type PlotVertex,
} from '../geo';
import { DEFAULT_PLANTING_CONFIG, computePlantingLayout } from '../layout';
import {
  DEFAULT_STRUCTURE_CONFIG,
  computeBillOfMaterials,
  computeStakingTable,
  computeTrellisStructure,
  generateStakingCsv,
} from './index';

describe('Field staking table & BOM calculator (src/structure/staking)', () => {
  const frame = createLocalFrame(
    SOTARA_DEFAULT_VERTICES[0].gps,
    SOTARA_DEFAULT_VERTICES[1].gps,
  );
  const vertices: PlotVertex[] = SOTARA_DEFAULT_VERTICES.map((seed, idx) => {
    const raw = gpsToLocal(seed.gps, frame);
    const pos =
      idx === 3 ? { x: raw.x, y: raw.y + SOTARA_PLOT_METADATA.defaultP4SouthOffsetM } : raw;
    return {
      id: seed.id,
      shortLabel: seed.shortLabel,
      photoRef: seed.photoRef,
      cardinalHint: seed.cardinalHint,
      pos,
      gps: localToGps(pos, frame),
    };
  });
  const pts = vertices.map((v) => v.pos);
  const layout = computePlantingLayout(pts, DEFAULT_PLANTING_CONFIG);
  const structure = computeTrellisStructure(pts, layout, DEFAULT_STRUCTURE_CONFIG);

  it('computes exact baseline projection, P1/P2 triangulation, and 7-decimal GPS for all items', () => {
    const table = computeStakingTable(vertices, frame, layout, structure);
    expect(table.postCount).toBe(structure.posts.length);
    expect(table.plantCount).toBe(layout.stats.activeCount);
    expect(table.rows.length).toBe(structure.posts.length + layout.stats.activeCount);

    // P-01 está en la esquina P1 (0, 0)
    const p01 = table.rows.find((r) => r.id === 'P-01');
    expect(p01).toBeDefined();
    expect(p01!.avanceBaselineM).toBeCloseTo(0, 5);
    expect(p01!.entradaPerpM).toBeCloseTo(0, 5);
    expect(p01!.distFromP1M).toBeCloseTo(0, 5);
    expect(p01!.distFromP2M).toBeCloseTo(table.baselineLengthM, 4);
    expect(p01!.gps.lat).toBeCloseTo(SOTARA_DEFAULT_VERTICES[0].gps.lat, 7);
    expect(p01!.gps.lng).toBeCloseTo(SOTARA_DEFAULT_VERTICES[0].gps.lng, 7);

    // Verificar consistencia pitagórica de triangulación para cada elemento:
    // distFromP1² = avance² + entrada² y distFromP2² = (L - avance)² + entrada²
    for (const row of table.rows) {
      const checkP1 = Math.hypot(row.avanceBaselineM, row.entradaPerpM);
      const checkP2 = Math.hypot(table.baselineLengthM - row.avanceBaselineM, row.entradaPerpM);
      expect(row.distFromP1M).toBeCloseTo(checkP1, 5);
      expect(row.distFromP2M).toBeCloseTo(checkP2, 5);
    }
  });

  it('computes BOM totals with +10% wire and twine waste margins', () => {
    const bom = computeBillOfMaterials(layout, structure);
    expect(bom.heavyPostsCount).toBe(structure.stats.cornerPosts + structure.stats.headerPosts);
    expect(bom.mediumPostsCount).toBe(structure.stats.perimeterPosts + structure.stats.interiorPosts);
    expect(bom.totalPostsCount).toBe(bom.heavyPostsCount + bom.mediumPostsCount);
    expect(bom.wire12WithWasteM).toBeCloseTo(
      (structure.stats.primaryWireTotalM + structure.stats.guyWireTotalM) * 1.1,
      4,
    );
    expect(bom.wire1416WithWasteM).toBeCloseTo(structure.stats.secondaryWireTotalM * 1.1, 4);
    expect(bom.anchorsCount).toBe(structure.stats.totalAnchors);
    expect(bom.staplesCount).toBeGreaterThan(100);
    expect(bom.twineWithWasteM).toBeGreaterThan(layout.stats.activeCount * 2.5);
  });

  it('exports valid UTF-8 BOM CSV with 7-decimal GPS coordinates', () => {
    const table = computeStakingTable(vertices, frame, layout, structure);
    const csv = generateStakingCsv(table.rows.slice(0, 3));
    expect(csv.startsWith('\uFEFFID,Categoria,Tipo')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines.length).toBe(4);
    expect(lines[1]).toContain('P-01');
    expect(lines[1]).toContain('2.1929216');
    expect(lines[1]).toContain('-76.6342497');
  });
});

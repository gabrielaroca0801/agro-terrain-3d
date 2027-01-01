import { describe, expect, it } from 'vitest';
import {
  buildPlotProgressFingerprint,
  computeAnchorFromTwoPoints,
  cycleFieldWorkStatus,
  findNearestPendingTarget,
  flipAnchorMirrorSide,
  formatArDistance,
  getFieldWorkStatus,
  localToArWorld,
  reanchorAtKnownTarget,
  summarizeFieldProgress,
  updateFieldWorkEntry,
  type ArTargetPoint,
  type FieldProgressMap,
} from './index';

describe('Bloque 5 — Rigid 1:1 AR Math & Field Work Progress Store', () => {
  it('computes strict 1:1 anchor from 2 points (even on short 4.5m guide rope) without scaling distortion', () => {
    const p1 = { x: 1.0, y: 0.0, z: 2.0 };
    // Usuario caminó 4.5 m sobre la dirección +X (eje P1 -> P2 de un lote de 23.68 m)
    const p2 = { x: 5.5, y: 0.05, z: 2.0 };

    const anchor = computeAnchorFromTwoPoints(p1, p2, false, 23.68);
    expect(anchor.measuredBaselineM).toBeCloseTo(4.5, 2);
    expect(anchor.dirX.x).toBeCloseTo(1, 6);
    expect(anchor.dirX.z).toBeCloseTo(0, 6);
    expect(anchor.dirZ.x).toBeCloseTo(0, 6);
    expect(anchor.dirZ.z).toBeCloseTo(1, 6);
    expect(anchor.baselineNote).toContain('cuerda guía');

    // Un punto a localX = 10 m, localZ = 5 m debe caer exactamente a +10 m en X y +5 m en Z (1:1 estricto)
    const world = localToArWorld(10, 5, 0, anchor, false, 1.8);
    expect(world.x).toBeCloseTo(11.0, 5);
    expect(world.z).toBeCloseTo(7.0, 5);
    expect(world.y).toBeCloseTo(0.0, 5); // followTerrainElevation=false -> piso plano AR

    // Con followTerrainElevation=true proyecta la cota del terreno 1:1
    const worldElev = localToArWorld(10, 5, 2.1, anchor, true, -0.6);
    expect(worldElev.y).toBeCloseTo(1.5, 5);

    // Invertir lado (espejo) voltea dirZ manteniendo origen y dirX
    const mirrored = flipAnchorMirrorSide(anchor);
    const worldMirror = localToArWorld(10, 5, 0, mirrored, false);
    expect(worldMirror.x).toBeCloseTo(11.0, 5);
    expect(worldMirror.z).toBeCloseTo(-3.0, 5);

    // Rechaza P2 demasiado cerca de P1
    expect(() => computeAnchorFromTwoPoints(p1, { x: 1.1, y: 0, z: 2.05 })).toThrow();
  });

  it('re-anchors SLAM drift to 0 cm over a known post/plant without altering orientation', () => {
    const anchor = computeAnchorFromTwoPoints({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 });
    const target = { localX: 6, localZ: 4, terrainY: 0 };

    // Supongamos que el usuario apunta la retícula al poste conocido y SLAM derivó (+0.45, +0.12, -0.30)
    const ideal = localToArWorld(target.localX, target.localZ, 0, anchor, false);
    const driftedReticle = { x: ideal.x + 0.45, y: ideal.y + 0.12, z: ideal.z - 0.3 };

    const fixed = reanchorAtKnownTarget(target, driftedReticle, anchor, false);
    expect(fixed.yawRad).toBe(anchor.yawRad);
    expect(fixed.dirX).toEqual(anchor.dirX);

    const projectedAfterFix = localToArWorld(target.localX, target.localZ, 0, fixed, false);
    expect(projectedAfterFix.x).toBeCloseTo(driftedReticle.x, 6);
    expect(projectedAfterFix.y).toBeCloseTo(driftedReticle.y, 6);
    expect(projectedAfterFix.z).toBeCloseTo(driftedReticle.z, 6);
  });

  it('finds nearest pending target, detects <15cm at-hole state, and computes left/right turn angle', () => {
    const anchor = computeAnchorFromTwoPoints({ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 });
    const targets: ArTargetPoint[] = [
      { id: 'P-01', kind: 'post', localX: 0, localZ: 0, terrainY: 0, height: 2.1, label: 'P-01 · Poste' },
      { id: 'M-01', kind: 'plant', localX: 3, localZ: 2, terrainY: 0, height: 0, label: 'M-01 · Planta' },
      { id: 'M-02', kind: 'plant', localX: 6, localZ: 2, terrainY: 0, height: 0, label: 'M-02 · Planta' },
    ];

    // Cámara en (2.92, 0, 2.02) mirando hacia +X -> M-01 está a ~8 cm (< 15 cm -> isAtHole!)
    const guideAtHole = findNearestPendingTarget(
      { x: 2.92, y: 0, z: 2.02 },
      { x: 1, z: 0 },
      targets,
      { 'P-01': 'done' },
      anchor,
      false,
      { filter: 'all', hideDone: true },
    );
    expect(guideAtHole?.target.id).toBe('M-01');
    expect(guideAtHole?.isAtHole).toBe(true);
    expect(formatArDistance(guideAtHole!.distMeters)).toMatch(/cm$/);

    // Cámara mirando hacia Norte (0, -1); objetivo a la derecha (+1, 0) -> ángulo positivo (+90°, Derecha)
    const guideRight = findNearestPendingTarget(
      { x: 0, y: 0, z: 2 },
      { x: 0, z: -1 },
      targets,
      { 'P-01': 'done' },
      anchor,
      false,
      { filter: 'plants', hideDone: false },
    );
    expect(guideRight?.target.id).toBe('M-01');
    expect(guideRight?.turnAngleDeg).toBeCloseTo(90, 1);
    expect(guideRight?.directionLabel).toBe('Derecha');
    expect(formatArDistance(guideRight!.distMeters)).toBe('3.00 m');
  });

  it('cycles and summarizes field work progress cleanly', () => {
    expect(cycleFieldWorkStatus('pending')).toBe('marked');
    expect(cycleFieldWorkStatus('marked')).toBe('done');
    expect(cycleFieldWorkStatus('done')).toBe('pending');

    let progress: FieldProgressMap = {};
    progress = updateFieldWorkEntry(progress, 'P-01', 'done', 'Poste firme');
    progress = updateFieldWorkEntry(progress, 'M-01', 'marked');
    expect(getFieldWorkStatus(progress, 'P-01')).toBe('done');
    expect(getFieldWorkStatus(progress, 'M-01')).toBe('marked');
    expect(getFieldWorkStatus(progress, 'M-02')).toBe('pending');

    const summary = summarizeFieldProgress(['P-01', 'M-01', 'M-02', 'M-03'], progress);
    expect(summary).toEqual({ total: 4, pending: 2, marked: 1, done: 1, completedPct: 25 });

    const fp = buildPlotProgressFingerprint([
      { gps: { lat: 2.1929216, lng: -76.6342497 } },
      { gps: { lat: 2.1928272, lng: -76.6340586 } },
    ]);
    expect(fp).toContain('2:2.1929,-76.6342');
  });
});

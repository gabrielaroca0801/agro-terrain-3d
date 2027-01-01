/**
 * Matemática rígida de Realidad Aumentada (escala estricta 1:1 en metros reales).
 * TypeScript puro — CERO imports de React, Leaflet o Three.js.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type FieldWorkStatus = 'pending' | 'marked' | 'done';
export type ArTargetKind = 'plant' | 'post';
export type ArTargetFilter = 'all' | 'posts' | 'plants';

export interface ArTargetPoint {
  id: string;
  kind: ArTargetKind;
  /** Coordenada local X en metros (avance a lo largo de la línea base P1 -> P2) */
  localX: number;
  /** Coordenada local Z en metros (entrada perpendicular hacia el interior del lote) */
  localZ: number;
  /** Elevación relativa del terreno 3D en metros respecto a P1 */
  terrainY: number;
  /** Altura vertical del elemento (ej. 2.1 m en postes, 0 en plantas al piso) */
  height: number;
  label: string;
  subLabel?: string;
}

export interface ArAnchorTransform {
  /** Origen real (0, 0) del lote en espacio 3D del mundo AR (= posición de P1) */
  origin: Vec3;
  /** Orientación horizontal (radianes) del eje +X (P1 -> P2) en plano XZ */
  yawRad: number;
  /** Vector unitario horizontal del eje +X (P1 -> P2) en el mundo AR */
  dirX: { x: number; z: number };
  /** Vector unitario perpendicular hacia el interior del lote (+Z local) en el mundo AR */
  dirZ: { x: number; z: number };
  /** True si el usuario invirtió el lado del lote respecto a P1 -> P2 */
  mirrorSide: boolean;
  /** Distancia horizontal real medida entre arP1 y arP2 (m) */
  measuredBaselineM: number;
  /** Nota diagnóstica de validación de calibración */
  baselineNote: string;
}

export interface NearestTargetGuide {
  target: ArTargetPoint;
  worldPos: Vec3;
  distMeters: number;
  /** Vector relativo horizontal desde la cámara hacia el objetivo */
  relX: number;
  relZ: number;
  /** Ángulo de giro en grados (-180..+180; 0 = adelante, +90 = derecha, -90 = izquierda) */
  turnAngleDeg: number;
  directionLabel: 'Adelante' | 'Derecha' | 'Izquierda' | 'Atrás';
  /** True cuando la cámara/retícula está a menos de 15 cm (0.15 m) del centro del hueco */
  isAtHole: boolean;
}

export const AT_HOLE_THRESHOLD_M = 0.15;
export const NEAR_TARGET_HALO_M = 1.5;

/**
 * Calibración rígida de 2 puntos en escala estricta 1:1 (NUNCA estira ni deforma el lote):
 * - `arP1` define el origen real (0, 0) y el nivel base de piso Y.
 * - `arP2` se usa únicamente para calcular la orientación horizontal (yaw) de P1 -> P2,
 *   permitiendo fijar P2 a solo 3–5 m sobre una cuerda guía sin caminar hasta el final del lote.
 */
export function computeAnchorFromTwoPoints(
  arP1: Vec3,
  arP2: Vec3,
  mirrorSide = false,
  plannedBaselineM?: number,
): ArAnchorTransform {
  const dx = arP2.x - arP1.x;
  const dz = arP2.z - arP1.z;
  const dist = Math.hypot(dx, dz);

  if (dist < 0.25) {
    throw new Error(
      'P2 está demasiado cerca de P1 (< 25 cm). Camina o apunta al menos 3–5 m sobre la línea P1 → P2.',
    );
  }

  const ux = dx / dist;
  const uz = dz / dist;
  const yawRad = Math.atan2(uz, ux);

  // En coordenadas 3D Three.js (Y arriba): mirando desde +Y hacia abajo,
  // girar +90° horario desde dirX=(ux, uz) hacia el interior (+Z local) da (-uz, ux).
  const dirZ = mirrorSide ? { x: uz, z: -ux } : { x: -uz, z: ux };

  let baselineNote: string;
  if (plannedBaselineM && plannedBaselineM > 0.5) {
    const diff = dist - plannedBaselineM;
    if (Math.abs(diff) <= 0.35) {
      baselineNote = `Eje P1→P2 completo validado (${dist.toFixed(2)} m vs ${plannedBaselineM.toFixed(2)} m plano · escala 1:1).`;
    } else if (dist < plannedBaselineM * 0.75) {
      baselineNote = `Orientación fijada con cuerda guía de ${dist.toFixed(2)} m (escala real 1:1 mantenida; lado total ${plannedBaselineM.toFixed(2)} m).`;
    } else {
      baselineNote = `Medido ${dist.toFixed(2)} m vs plano ${plannedBaselineM.toFixed(2)} m (dif. ${diff >= 0 ? '+' : ''}${diff.toFixed(2)} m · escala 1:1 fija).`;
    }
  } else {
    baselineNote = `Eje P1→P2 fijado (${dist.toFixed(2)} m · escala 1:1 real).`;
  }

  return {
    origin: { x: arP1.x, y: arP1.y, z: arP1.z },
    yawRad,
    dirX: { x: ux, z: uz },
    dirZ,
    mirrorSide,
    measuredBaselineM: Number(dist.toFixed(2)),
    baselineNote,
  };
}

/**
 * Invierte el lado del polígono (espejo) manteniendo exactamente el mismo origen P1 y eje P1 -> P2.
 */
export function flipAnchorMirrorSide(anchor: ArAnchorTransform): ArAnchorTransform {
  return {
    ...anchor,
    mirrorSide: !anchor.mirrorSide,
    dirZ: { x: -anchor.dirZ.x, z: -anchor.dirZ.z },
  };
}

/**
 * Proyecta un punto local del diseño `(localX, localZ, localY)` al espacio 3D de la cámara AR
 * en escala estricta 1:1 (metros reales).
 */
export function localToArWorld(
  localX: number,
  localZ: number,
  localY: number,
  anchor: ArAnchorTransform,
  followTerrainElevation: boolean,
  terrainY = 0,
): Vec3 {
  return {
    x: anchor.origin.x + localX * anchor.dirX.x + localZ * anchor.dirZ.x,
    y: anchor.origin.y + (followTerrainElevation ? terrainY : 0) + localY,
    z: anchor.origin.z + localX * anchor.dirX.z + localZ * anchor.dirZ.z,
  };
}

/**
 * Corrige la deriva acumulada de SLAM re-anclando sobre un poste o planta conocido
 * sobre el que el usuario apunta con la retícula: desplaza `(origin.x, origin.z)` y
 * ajusta la cota de piso `origin.y` sin perder la orientación del eje `P1 -> P2`.
 */
export function reanchorAtKnownTarget(
  targetLocal: { localX: number; localZ: number; terrainY: number },
  measuredReticleWorld: Vec3,
  currentAnchor: ArAnchorTransform,
  followTerrainElevation = false,
): ArAnchorTransform {
  const newOriginX =
    measuredReticleWorld.x -
    (targetLocal.localX * currentAnchor.dirX.x + targetLocal.localZ * currentAnchor.dirZ.x);
  const newOriginZ =
    measuredReticleWorld.z -
    (targetLocal.localX * currentAnchor.dirX.z + targetLocal.localZ * currentAnchor.dirZ.z);
  const newOriginY =
    measuredReticleWorld.y - (followTerrainElevation ? targetLocal.terrainY : 0);

  return {
    ...currentAnchor,
    origin: { x: newOriginX, y: newOriginY, z: newOriginZ },
  };
}

/**
 * Encuentra el punto objetivo pendiente/activo más cercano a la posición de referencia
 * (retícula o cámara) y calcula distancia real + ángulo de giro para la flecha guía del HUD.
 */
export function findNearestPendingTarget(
  referencePos: Vec3,
  cameraForwardXZ: { x: number; z: number },
  targets: ArTargetPoint[],
  statuses: Record<string, FieldWorkStatus>,
  anchor: ArAnchorTransform,
  followTerrainElevation: boolean,
  options?: { filter?: ArTargetFilter; hideDone?: boolean },
): NearestTargetGuide | null {
  const filter = options?.filter ?? 'all';
  const hideDone = options?.hideDone ?? false;

  const matching = targets.filter((t) => {
    if (filter === 'posts' && t.kind !== 'post') return false;
    if (filter === 'plants' && t.kind !== 'plant') return false;
    const st = statuses[t.id] ?? 'pending';
    if (hideDone && st === 'done') return false;
    return true;
  });

  if (matching.length === 0) return null;

  // Preferir puntos que aún no estén 'done'; si todos están listos, devolver el más cercano
  const nonDone = matching.filter((t) => (statuses[t.id] ?? 'pending') !== 'done');
  const pool = nonDone.length > 0 ? nonDone : matching;

  let bestTarget: ArTargetPoint | null = null;
  let bestWorld: Vec3 | null = null;
  let bestDist = Infinity;

  for (const t of pool) {
    const world = localToArWorld(
      t.localX,
      t.localZ,
      0,
      anchor,
      followTerrainElevation,
      t.terrainY,
    );
    const dist = Math.hypot(world.x - referencePos.x, world.z - referencePos.z);
    if (dist < bestDist) {
      bestDist = dist;
      bestTarget = t;
      bestWorld = world;
    }
  }

  if (!bestTarget || !bestWorld) return null;

  const relX = bestWorld.x - referencePos.x;
  const relZ = bestWorld.z - referencePos.z;
  const fLen = Math.hypot(cameraForwardXZ.x, cameraForwardXZ.z) || 1;
  const fx = cameraForwardXZ.x / fLen;
  const fz = cameraForwardXZ.z / fLen;

  let turnAngleDeg = 0;
  if (bestDist > 1e-4) {
    const tx = relX / bestDist;
    const tz = relZ / bestDist;
    const dot = fx * tx + fz * tz;
    // En plano XZ visto desde +Y: producto cruz positivo = girar a la derecha
    const cross = fx * tz - fz * tx;
    turnAngleDeg = (Math.atan2(cross, dot) * 180) / Math.PI;
  }

  let directionLabel: NearestTargetGuide['directionLabel'];
  if (Math.abs(turnAngleDeg) <= 35) {
    directionLabel = 'Adelante';
  } else if (Math.abs(turnAngleDeg) >= 145) {
    directionLabel = 'Atrás';
  } else if (turnAngleDeg > 0) {
    directionLabel = 'Derecha';
  } else {
    directionLabel = 'Izquierda';
  }

  return {
    target: bestTarget,
    worldPos: bestWorld,
    distMeters: Number(bestDist.toFixed(3)),
    relX,
    relZ,
    turnAngleDeg: Number(turnAngleDeg.toFixed(1)),
    directionLabel,
    isAtHole: bestDist < AT_HOLE_THRESHOLD_M,
  };
}

/**
 * Formatea distancias de replanteo en centímetros cuando < 1 m o en metros con 2 decimales.
 */
export function formatArDistance(meters: number): string {
  if (meters < 1.0) {
    return `${Math.round(meters * 100)} cm`;
  }
  return `${meters.toFixed(2)} m`;
}

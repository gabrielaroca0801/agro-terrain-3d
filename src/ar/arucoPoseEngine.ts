/**
 * Motor 6DoF Óptico ArUco + Fusión Suave con Giroscopio (100% TypeScript puro).
 * CERO imports de React, Three.js o Leaflet.
 *
 * - Detecta marcadores ArUco (`ARUCO_MIP_36h12`) en frames ligeros (480×360 / 640×480 a ~18 Hz).
 * - Resuelve pose 6DoF real con `POS.Posit` (acercarse acerca el diseño, retroceder lo aleja,
 *   desplazarse lateralmente lo traslada con precisión de centímetros).
 * - Calibra el eje base `P1 → P2` en escala estricta 1:1 (y soporta re-anclaje automático
 *   en `P2`, `P3`, `P4`).
 * - Aplica filtro pasa-bajos adaptativo EMA en posición y SLERP en cuaternión, rechaza
 *   outliers imposibles (> 1.5 m en un frame) y mantiene continuidad en `gyro-hold` al perder
 *   temporalmente de vista el marcador.
 */

import type { Vec3 } from './arMath';
import type { QuaternionLike } from './trackingBridge';
import {
  DEFAULT_ARUCO_MARKER_SIZE_CM,
  clampArucoMarkerSizeCm,
} from './arucoPrintablePdf';
import {
  DEFAULT_ARUCO_DICTIONARY,
  createArucoDetector,
  createPositSolver,
  type ArucoCorner2D,
  type ArucoDetectorInstance,
  type ArucoDictionaryName,
  type ArucoImageLike,
  type PositInstance,
  type PositPoseResult,
  type RawArucoMarker,
} from './jsAruco2Bridge';

export type ArucoOpticalState = 'searching' | 'optical-locked' | 'gyro-hold';

export type Mat3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

export interface ArucoKnownMarkerAnchor {
  id: number;
  code: string;
  localX: number;
  localZ: number;
  terrainY: number;
}

export interface ArucoDetectedMarkerOverlay {
  id: number;
  code: string;
  cornersNorm: [ArucoCorner2D, ArucoCorner2D, ArucoCorner2D, ArucoCorner2D];
  distanceMeters: number;
  reprojectionErrorPx: number;
  isKnownAnchor: boolean;
}

export interface ArucoOpticalPoseOutput {
  state: ArucoOpticalState;
  cameraPosition: Vec3;
  cameraQuaternion: QuaternionLike;
  visibleMarkerIds: number[];
  activeAnchorCode: string | null;
  overlayMarkers: ArucoDetectedMarkerOverlay[];
  baselineAlignedWithP2: boolean;
  measuredP1P2Meters: number | null;
  baselineYawCorrectionDeg: number;
  lastOpticalLockMs: number;
  markerSizeCm: number;
}

export interface ArucoOpticalTrackerOptions {
  dictionaryName?: ArucoDictionaryName;
  /** Tamaño físico del lado del cuadrado negro del marcador en cm (defecto 18.0, rango 10–40) */
  markerSizeCm?: number;
  /** Distancia máxima de Hamming permitida en `AR.Detector` (defecto 4 para ARUCO_MIP_36h12) */
  maxHammingDistance?: number;
  /** Intervalo mínimo entre detecciones ópticas en ms (defecto 55 ms ≈ 18 Hz) */
  minDetectIntervalMs?: number;
  /** Salto máximo aceptable en un solo frame en metros (defecto 1.5 m) */
  maxSingleFrameJumpMeters?: number;
  /** Factor EMA mínimo para movimientos lentos / vibración (defecto 0.22) */
  emaMinAlpha?: number;
  /** Factor EMA máximo para caminata activa (defecto 0.52) */
  emaMaxAlpha?: number;
  /** Campo de visión vertical estimado de la cámara en grados (defecto 62°) */
  cameraVerticalFovDeg?: number;
}

const ARUCO_SIZE_STORAGE_KEY = 'agro_terrain_ar_aruco_marker_size_cm_v1';

export function loadArucoMarkerSizeCm(): number {
  if (typeof window === 'undefined') return DEFAULT_ARUCO_MARKER_SIZE_CM;
  try {
    const raw = window.localStorage.getItem(ARUCO_SIZE_STORAGE_KEY);
    if (!raw) return DEFAULT_ARUCO_MARKER_SIZE_CM;
    return clampArucoMarkerSizeCm(Number(raw));
  } catch {
    return DEFAULT_ARUCO_MARKER_SIZE_CM;
  }
}

export function saveArucoMarkerSizeCm(cm: number): number {
  const clamped = clampArucoMarkerSizeCm(cm);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ARUCO_SIZE_STORAGE_KEY, String(clamped));
    } catch {
      // Modo privado / sin cuota
    }
  }
  return clamped;
}

// ============================================================================
// ÁLGEBRA 3D PURA (MATRICES 3×3 Y CUATERNIONES) — CERO DEPENDENCIAS EXTERNAS
// ============================================================================

/**
 * Matriz de rotación fija `R_wm` que mapea el marco del papel plano sobre el suelo (`M_out`)
 * al marco 3D del lote Agro Terrain (`W`, Y arriba):
 *   +X_mout (derecha en la hoja)   -> +Z_w (perpendicular interior del lote)
 *   +Y_mout (flecha ↑ hacia P2)    -> +X_w (eje base P1 → P2)
 *   +Z_mout (normal saliendo hoja) -> +Y_w (arriba / cielo)
 * det(R_wm) = +1 (rotación propia dextrógira exacta).
 */
const R_WM_GROUND_SHEET: Mat3 = [
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 0],
];

export function mat3FromYawY(yawRad: number): Mat3 {
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  return [
    [c, 0, s],
    [0, 1, 0],
    [-s, 0, c],
  ];
}

export function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  const out: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

export function mat3Transpose(m: Mat3): Mat3 {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

export function mat3MulVec(m: Mat3, v: Vec3): Vec3 {
  return {
    x: m[0][0] * v.x + m[0][1] * v.y + m[0][2] * v.z,
    y: m[1][0] * v.x + m[1][1] * v.y + m[1][2] * v.z,
    z: m[2][0] * v.x + m[2][1] * v.y + m[2][2] * v.z,
  };
}

function mat3Orthonormalize(m: Mat3): Mat3 {
  // Gram-Schmidt sobre columnas asegurando determinante +1
  let c0x = m[0][0];
  let c0y = m[1][0];
  let c0z = m[2][0];
  const n0 = Math.hypot(c0x, c0y, c0z) || 1;
  c0x /= n0;
  c0y /= n0;
  c0z /= n0;

  let c1x = m[0][1];
  let c1y = m[1][1];
  let c1z = m[2][1];
  const dot01 = c0x * c1x + c0y * c1y + c0z * c1z;
  c1x -= dot01 * c0x;
  c1y -= dot01 * c0y;
  c1z -= dot01 * c0z;
  const n1 = Math.hypot(c1x, c1y, c1z) || 1;
  c1x /= n1;
  c1y /= n1;
  c1z /= n1;

  // c2 = c0 × c1
  const c2x = c0y * c1z - c0z * c1y;
  const c2y = c0z * c1x - c0x * c1z;
  const c2z = c0x * c1y - c0y * c1x;

  return [
    [c0x, c1x, c2x],
    [c0y, c1y, c2y],
    [c0z, c1z, c2z],
  ];
}

export function quaternionNormalize(q: QuaternionLike): QuaternionLike {
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  if (!Number.isFinite(n) || n < 1e-8) {
    return { x: 0, y: 0, z: 0, w: 1 };
  }
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

export function quaternionConjugate(q: QuaternionLike): QuaternionLike {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function quaternionMul(a: QuaternionLike, b: QuaternionLike): QuaternionLike {
  return quaternionNormalize({
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  });
}

export function quaternionSlerp(
  a: QuaternionLike,
  b: QuaternionLike,
  t: number,
): QuaternionLike {
  const clamped = Math.max(0, Math.min(1, t));
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;

  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  if (dot > 0.9995) {
    return quaternionNormalize({
      x: a.x + (bx - a.x) * clamped,
      y: a.y + (by - a.y) * clamped,
      z: a.z + (bz - a.z) * clamped,
      w: a.w + (bw - a.w) * clamped,
    });
  }

  const theta0 = Math.acos(Math.max(-1, Math.min(1, dot)));
  const sinTheta0 = Math.sin(theta0);
  const theta = theta0 * clamped;
  const s0 = Math.cos(theta) - (dot * Math.sin(theta)) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;

  return quaternionNormalize({
    x: s0 * a.x + s1 * bx,
    y: s0 * a.y + s1 * by,
    z: s0 * a.z + s1 * bz,
    w: s0 * a.w + s1 * bw,
  });
}

/**
 * Convierte una matriz de rotación ortonormal 3×3 en cuaternión unitario (método de Shepperd).
 */
export function mat3ToQuaternion(raw: Mat3): QuaternionLike {
  const m = mat3Orthonormalize(raw);
  const trace = m[0][0] + m[1][1] + m[2][2];
  let x = 0;
  let y = 0;
  let z = 0;
  let w = 1;

  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2;
    w = 0.25 * s;
    x = (m[2][1] - m[1][2]) / s;
    y = (m[0][2] - m[2][0]) / s;
    z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2;
    w = (m[2][1] - m[1][2]) / s;
    x = 0.25 * s;
    y = (m[0][1] + m[1][0]) / s;
    z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2;
    w = (m[0][2] - m[2][0]) / s;
    x = (m[0][1] + m[1][0]) / s;
    y = 0.25 * s;
    z = (m[1][2] + m[2][1]) / s;
  } else {
    const s = Math.sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2;
    w = (m[1][0] - m[0][1]) / s;
    x = (m[0][2] + m[2][0]) / s;
    y = (m[1][2] + m[2][1]) / s;
    z = 0.25 * s;
  }

  return quaternionNormalize({ x, y, z, w });
}

// ============================================================================
// CONVERSIÓN POSIT -> POSE 6DoF EN MUNDO THREE.JS + ALINEACIÓN P1 -> P2
// ============================================================================

function positToThreeCameraSpace(
  pose: Pick<PositPoseResult, 'bestRotation' | 'bestTranslation'>,
): { rCm: Mat3; tCm: Vec3 } | null {
  const R = pose.bestRotation;
  const t = pose.bestTranslation;
  if (!R || !t || t.length < 3) return null;
  for (let i = 0; i < 3; i++) {
    if (!Number.isFinite(t[i])) return null;
    for (let j = 0; j < 3; j++) {
      if (!Number.isFinite(R[i]?.[j])) return null;
    }
  }
  // Profundidad POSIT debe ser estrictamente positiva (marcador frente a la cámara)
  if (t[2] <= 0.05 || t[2] > 40) return null;

  // Conversión dextrógira S_z * R * S_z y S_z * t con S_z = diag(1, 1, -1)
  const rCm = mat3Orthonormalize([
    [R[0][0], R[0][1], -R[0][2]],
    [R[1][0], R[1][1], -R[1][2]],
    [-R[2][0], -R[2][1], R[2][2]],
  ]);
  const tCm: Vec3 = { x: t[0], y: t[1], z: -t[2] };
  return { rCm, tCm };
}

/**
 * Calcula la pose 6DoF exacta de la cámara Three.js (`cameraPosition`, `cameraQuaternion`)
 * en coordenadas del lote a partir de la solución `POS.Posit` de un marcador conocido.
 */
export function computeCameraPoseFromPosit(
  pose: Pick<PositPoseResult, 'bestRotation' | 'bestTranslation'>,
  markerWorldPos: Vec3 = { x: 0, y: 0, z: 0 },
  worldYawCorrectionRad = 0,
): { cameraPosition: Vec3; cameraQuaternion: QuaternionLike; distanceMeters: number } | null {
  const camSpace = positToThreeCameraSpace(pose);
  if (!camSpace) return null;

  const { rCm, tCm } = camSpace;
  const rCmT = mat3Transpose(rCm);
  const rWmAligned = mat3Mul(mat3FromYawY(worldYawCorrectionRad), R_WM_GROUND_SHEET);

  // Rotación de cámara en mundo: R_wc = R_wm_aligned * R_cm^T
  const rWc = mat3Mul(rWmAligned, rCmT);
  // Posición de cámara en marco del marcador: cam_m = -R_cm^T * t_cm
  const camInMarker = mat3MulVec(rCmT, { x: -tCm.x, y: -tCm.y, z: -tCm.z });
  const camOffsetWorld = mat3MulVec(rWmAligned, camInMarker);

  const cameraPosition: Vec3 = {
    x: markerWorldPos.x + camOffsetWorld.x,
    y: markerWorldPos.y + camOffsetWorld.y,
    z: markerWorldPos.z + camOffsetWorld.z,
  };

  if (
    !Number.isFinite(cameraPosition.x) ||
    !Number.isFinite(cameraPosition.y) ||
    !Number.isFinite(cameraPosition.z)
  ) {
    return null;
  }

  return {
    cameraPosition,
    cameraQuaternion: mat3ToQuaternion(rWc),
    distanceMeters: Math.hypot(tCm.x, tCm.y, tCm.z),
  };
}

/**
 * Cuando `P1` (`ID 0`) y `P2` (`ID 1`) se observan simultáneamente, calcula el vector real
 * `P1 → P2` en el plano horizontal XZ para alinear exactamente el eje `+X` del lote (escala 1:1)
 * sin deformar las dimensiones del diseño.
 */
export function computeP1P2OpticalAlignment(
  p1Pose: Pick<PositPoseResult, 'bestRotation' | 'bestTranslation'>,
  p2Pose: Pick<PositPoseResult, 'bestRotation' | 'bestTranslation'>,
): { yawCorrectionRad: number; measuredBaselineM: number } | null {
  const c1 = positToThreeCameraSpace(p1Pose);
  const c2 = positToThreeCameraSpace(p2Pose);
  if (!c1 || !c2) return null;

  const deltaInCam: Vec3 = {
    x: c2.tCm.x - c1.tCm.x,
    y: c2.tCm.y - c1.tCm.y,
    z: c2.tCm.z - c1.tCm.z,
  };

  const p2InMout1 = mat3MulVec(mat3Transpose(c1.rCm), deltaInCam);
  const p2InP1World = mat3MulVec(R_WM_GROUND_SHEET, p2InMout1);
  const measuredBaselineM = Math.hypot(p2InP1World.x, p2InP1World.z);

  if (!Number.isFinite(measuredBaselineM) || measuredBaselineM < 0.35) {
    return null;
  }

  // Ry(+theta) rota (cos theta, 0, sin theta) exactamente hacia (+1, 0, 0) = eje +X del lote
  const yawCorrectionRad = Math.atan2(p2InP1World.z, p2InP1World.x);
  return {
    yawCorrectionRad,
    measuredBaselineM: Number(measuredBaselineM.toFixed(2)),
  };
}

/**
 * Estima la longitud focal en píxeles a partir de la altura del frame y el FOV vertical.
 */
export function estimateFocalLengthPx(imageHeight: number, verticalFovDeg = 62): number {
  const h = Math.max(1, Number.isFinite(imageHeight) ? imageHeight : 360);
  const fovRad = (Math.max(30, Math.min(100, verticalFovDeg)) * Math.PI) / 180;
  return h / (2 * Math.tan(fovRad * 0.5));
}

// ============================================================================
// MOTOR DE TRACKING ÓPTICO 6DoF + FILTRO EMA + CONTINUIDAD GYRO-HOLD
// ============================================================================

export class ArucoOpticalTracker {
  private readonly dictionaryName: ArucoDictionaryName;
  private readonly minDetectIntervalMs: number;
  private readonly maxSingleFrameJumpMeters: number;
  private readonly emaMinAlpha: number;
  private readonly emaMaxAlpha: number;
  private readonly cameraVerticalFovDeg: number;

  private markerSizeCm: number;
  private detector: ArucoDetectorInstance | null = null;
  private positCacheKey = '';
  private positSolver: PositInstance | null = null;
  private readonly maxHammingDistance: number;

  // Anclas conocidas del lote indexadas por ID ArUco (0=P1, 1=P2, 2=P3, 3=P4)
  private knownAnchors = new Map<number, ArucoKnownMarkerAnchor>();
  private mirrorSide = false;
  private followTerrainElevation = true;

  // Calibración P1 -> P2
  private baselineYawCorrectionRad = 0;
  private baselineAlignedWithP2 = false;
  private measuredP1P2Meters: number | null = null;

  // Estado suavizado 6DoF y fusión gyro-hold
  private state: ArucoOpticalState = 'searching';
  private smoothedPos: Vec3 = { x: 0, y: 1.6, z: 0 };
  private smoothedQuat: QuaternionLike = { x: 0, y: 0, z: 0, w: 1 };
  private hasEverLocked = false;
  private activeAnchorCode: string | null = null;
  private visibleMarkerIds: number[] = [];
  private overlayMarkers: ArucoDetectedMarkerOverlay[] = [];
  private lastDetectMs = -Infinity;
  private lastOpticalLockMs = -Infinity;

  // Referencia de giroscopio al entrar en `gyro-hold`
  private holdBaseOpticalQuat: QuaternionLike | null = null;
  private holdBaseGyroQuat: QuaternionLike | null = null;

  // Confirmación anti-outlier: un salto > 1.5 m en 1 solo frame se descarta;
  // si 3 frames seguidos confirman un re-anclaje consistente (ej. tras tapar la cámara), se acepta.
  private pendingOutlierPos: Vec3 | null = null;
  private pendingOutlierFrames = 0;

  constructor(options: ArucoOpticalTrackerOptions = {}) {
    this.dictionaryName = options.dictionaryName ?? DEFAULT_ARUCO_DICTIONARY;
    this.markerSizeCm = clampArucoMarkerSizeCm(
      options.markerSizeCm ?? DEFAULT_ARUCO_MARKER_SIZE_CM,
    );
    this.maxHammingDistance =
      options.maxHammingDistance ?? (this.dictionaryName === 'ARUCO_MIP_36h12' ? 4 : 1);
    this.minDetectIntervalMs = Math.max(20, options.minDetectIntervalMs ?? 55);
    this.maxSingleFrameJumpMeters = Math.max(0.4, options.maxSingleFrameJumpMeters ?? 1.5);
    this.emaMinAlpha = Math.max(0.05, Math.min(0.95, options.emaMinAlpha ?? 0.22));
    this.emaMaxAlpha = Math.max(this.emaMinAlpha, Math.min(0.98, options.emaMaxAlpha ?? 0.52));
    this.cameraVerticalFovDeg = options.cameraVerticalFovDeg ?? 62;

    // Por defecto registrar P1 en el origen (0, 0, 0)
    this.knownAnchors.set(0, { id: 0, code: 'P1', localX: 0, localZ: 0, terrainY: 0 });
  }

  private ensureDetector(): ArucoDetectorInstance {
    if (!this.detector) {
      this.detector = createArucoDetector({
        dictionaryName: this.dictionaryName,
        maxHammingDistance: this.maxHammingDistance,
      });
    }
    return this.detector;
  }

  private ensurePosit(imageHeight: number): PositInstance {
    const markerSizeMeters = this.markerSizeCm / 100;
    const focalLengthPx = estimateFocalLengthPx(imageHeight, this.cameraVerticalFovDeg);
    const key = `${markerSizeMeters.toFixed(4)}:${focalLengthPx.toFixed(1)}`;
    if (!this.positSolver || this.positCacheKey !== key) {
      this.positSolver = createPositSolver(markerSizeMeters, focalLengthPx);
      this.positCacheKey = key;
    }
    return this.positSolver;
  }

  public setMarkerSizeCm(cm: number): number {
    this.markerSizeCm = clampArucoMarkerSizeCm(cm);
    this.positCacheKey = '';
    return this.markerSizeCm;
  }

  public getMarkerSizeCm(): number {
    return this.markerSizeCm;
  }

  public setKnownAnchors(
    anchors: ArucoKnownMarkerAnchor[],
    options?: { mirrorSide?: boolean; followTerrainElevation?: boolean },
  ): void {
    this.knownAnchors.clear();
    for (const a of anchors) {
      this.knownAnchors.set(a.id, { ...a });
    }
    if (!this.knownAnchors.has(0)) {
      this.knownAnchors.set(0, { id: 0, code: 'P1', localX: 0, localZ: 0, terrainY: 0 });
    }
    if (options?.mirrorSide !== undefined) {
      this.mirrorSide = options.mirrorSide;
    }
    if (options?.followTerrainElevation !== undefined) {
      this.followTerrainElevation = options.followTerrainElevation;
    }
  }

  public setMirrorSide(mirror: boolean): void {
    this.mirrorSide = mirror;
  }

  public setFollowTerrainElevation(follow: boolean): void {
    this.followTerrainElevation = follow;
  }

  public reset(options?: { keepBaselineAlignment?: boolean }): void {
    this.state = 'searching';
    this.hasEverLocked = false;
    this.activeAnchorCode = null;
    this.visibleMarkerIds = [];
    this.overlayMarkers = [];
    this.holdBaseOpticalQuat = null;
    this.holdBaseGyroQuat = null;
    this.pendingOutlierPos = null;
    this.pendingOutlierFrames = 0;
    this.lastDetectMs = -Infinity;
    this.lastOpticalLockMs = -Infinity;
    if (!options?.keepBaselineAlignment) {
      this.baselineYawCorrectionRad = 0;
      this.baselineAlignedWithP2 = false;
      this.measuredP1P2Meters = null;
    }
  }

  /**
   * Permite inyectar una pose óptica cruda ya resuelta (útil para pruebas deterministas
   * de suavizado EMA, rechazo de outliers y transición a `gyro-hold`).
   */
  public ingestOpticalCameraPose(
    rawPos: Vec3,
    rawQuat: QuaternionLike,
    anchorCode: string,
    nowMs: number,
    gyroQuat?: QuaternionLike | null,
  ): { accepted: boolean; rejectedOutlier: boolean; output: ArucoOpticalPoseOutput } {
    if (
      !Number.isFinite(rawPos.x) ||
      !Number.isFinite(rawPos.y) ||
      !Number.isFinite(rawPos.z)
    ) {
      return { accepted: false, rejectedOutlier: true, output: this.getOutput() };
    }

    const cleanQuat = quaternionNormalize(rawQuat);

    if (!this.hasEverLocked) {
      this.smoothedPos = { ...rawPos };
      this.smoothedQuat = cleanQuat;
      this.hasEverLocked = true;
      this.state = 'optical-locked';
      this.activeAnchorCode = anchorCode;
      this.lastOpticalLockMs = nowMs;
      this.pendingOutlierPos = null;
      this.pendingOutlierFrames = 0;
      this.holdBaseOpticalQuat = cleanQuat;
      this.holdBaseGyroQuat = gyroQuat ? quaternionNormalize(gyroQuat) : null;
      return { accepted: true, rejectedOutlier: false, output: this.getOutput() };
    }

    const jumpDist = Math.hypot(
      rawPos.x - this.smoothedPos.x,
      rawPos.y - this.smoothedPos.y,
      rawPos.z - this.smoothedPos.z,
    );

    if (jumpDist > this.maxSingleFrameJumpMeters) {
      // Rechazar salto imposible en un solo frame; solo aceptar si 3 lecturas consecutivas
      // coinciden consistentemente (ej. usuario caminó con cámara tapada hasta P2)
      if (
        this.pendingOutlierPos &&
        Math.hypot(
          rawPos.x - this.pendingOutlierPos.x,
          rawPos.y - this.pendingOutlierPos.y,
          rawPos.z - this.pendingOutlierPos.z,
        ) < 0.65
      ) {
        this.pendingOutlierFrames += 1;
        this.pendingOutlierPos = { ...rawPos };
      } else {
        this.pendingOutlierPos = { ...rawPos };
        this.pendingOutlierFrames = 1;
      }

      if (this.pendingOutlierFrames < 3) {
        return { accepted: false, rejectedOutlier: true, output: this.getOutput() };
      }

      // Re-anclaje confirmado tras 3 frames coherentes
      this.pendingOutlierPos = null;
      this.pendingOutlierFrames = 0;
      this.smoothedPos = { ...rawPos };
      this.smoothedQuat = cleanQuat;
      this.state = 'optical-locked';
      this.activeAnchorCode = anchorCode;
      this.lastOpticalLockMs = nowMs;
      this.holdBaseOpticalQuat = cleanQuat;
      this.holdBaseGyroQuat = gyroQuat ? quaternionNormalize(gyroQuat) : null;
      return { accepted: true, rejectedOutlier: false, output: this.getOutput() };
    }

    // Lectura óptica válida dentro de rango físico: aplicar filtro EMA adaptativo + SLERP
    this.pendingOutlierPos = null;
    this.pendingOutlierFrames = 0;

    // Movimientos pequeños (< 0.05 m) usan alpha bajo (anti-vibración); caminata activa sube alpha
    const speedFactor = Math.max(0, Math.min(1, jumpDist / 0.35));
    const alpha = this.emaMinAlpha + (this.emaMaxAlpha - this.emaMinAlpha) * speedFactor;

    this.smoothedPos = {
      x: this.smoothedPos.x + (rawPos.x - this.smoothedPos.x) * alpha,
      y: this.smoothedPos.y + (rawPos.y - this.smoothedPos.y) * alpha,
      z: this.smoothedPos.z + (rawPos.z - this.smoothedPos.z) * alpha,
    };
    this.smoothedQuat = quaternionSlerp(this.smoothedQuat, cleanQuat, alpha);
    this.state = 'optical-locked';
    this.activeAnchorCode = anchorCode;
    this.lastOpticalLockMs = nowMs;
    this.holdBaseOpticalQuat = this.smoothedQuat;
    this.holdBaseGyroQuat = gyroQuat ? quaternionNormalize(gyroQuat) : null;

    return { accepted: true, rejectedOutlier: false, output: this.getOutput() };
  }

  /**
   * Actualiza la orientación usando el delta relativo del giroscopio cuando los marcadores
   * están temporalmente fuera de cuadro (`gyro-hold`), manteniendo fija la última posición 3D.
   */
  public updateGyroHold(gyroQuat: QuaternionLike | null): ArucoOpticalPoseOutput {
    if (!this.hasEverLocked) {
      this.state = 'searching';
      return this.getOutput();
    }

    this.state = 'gyro-hold';
    if (gyroQuat) {
      const cleanGyro = quaternionNormalize(gyroQuat);
      if (!this.holdBaseGyroQuat || !this.holdBaseOpticalQuat) {
        this.holdBaseGyroQuat = cleanGyro;
        this.holdBaseOpticalQuat = this.smoothedQuat;
      } else {
        // Delta en espacio cuerpo de cámara: qBodyDelta = conj(qGyro0) * qGyroNow
        const qBodyDelta = quaternionMul(quaternionConjugate(this.holdBaseGyroQuat), cleanGyro);
        this.smoothedQuat = quaternionMul(this.holdBaseOpticalQuat, qBodyDelta);
      }
    }
    return this.getOutput();
  }

  /**
   * Procesa un frame `ImageData` (ej. 480×360 o 640×480), detecta marcadores ArUco,
   * calcula pose 6DoF con POSIT, alinea P1→P2 si ambos están visibles y aplica EMA / gyro-hold.
   */
  public processImageFrame(
    image: ArucoImageLike,
    nowMs: number,
    options?: { gyroQuat?: QuaternionLike | null; force?: boolean },
  ): ArucoOpticalPoseOutput {
    if (!options?.force && nowMs - this.lastDetectMs < this.minDetectIntervalMs) {
      if (this.state === 'gyro-hold' && options?.gyroQuat) {
        this.updateGyroHold(options.gyroQuat);
      }
      return this.getOutput();
    }
    this.lastDetectMs = nowMs;

    const detector = this.ensureDetector();
    const posit = this.ensurePosit(image.height);
    const detected: RawArucoMarker[] = detector.detect(image);

    const halfW = image.width * 0.5;
    const halfH = image.height * 0.5;

    const overlays: ArucoDetectedMarkerOverlay[] = [];
    const visibleIds: number[] = [];

    interface SolvedCandidate {
      anchor: ArucoKnownMarkerAnchor;
      positPose: PositPoseResult;
      distanceMeters: number;
      errorPx: number;
    }

    const knownCandidates: SolvedCandidate[] = [];
    let p1Pose: PositPoseResult | null = null;
    let p2Pose: PositPoseResult | null = null;

    for (const marker of detected) {
      if (!marker.corners || marker.corners.length < 4) continue;

      const centeredCorners: ArucoCorner2D[] = marker.corners.map((c) => ({
        x: c.x - halfW,
        y: halfH - c.y,
      }));

      let positPose: PositPoseResult;
      try {
        positPose = posit.pose(centeredCorners);
      } catch {
        continue;
      }

      const t = positPose.bestTranslation;
      if (!t || !Number.isFinite(t[0]) || !Number.isFinite(t[1]) || !Number.isFinite(t[2])) {
        continue;
      }
      if (t[2] <= 0.05 || t[2] > 40) continue;

      const distM = Math.hypot(t[0], t[1], t[2]);
      const known = this.knownAnchors.get(marker.id);
      const code = known?.code ?? `ID ${marker.id}`;

      visibleIds.push(marker.id);
      overlays.push({
        id: marker.id,
        code,
        cornersNorm: [
          { x: marker.corners[0].x / image.width, y: marker.corners[0].y / image.height },
          { x: marker.corners[1].x / image.width, y: marker.corners[1].y / image.height },
          { x: marker.corners[2].x / image.width, y: marker.corners[2].y / image.height },
          { x: marker.corners[3].x / image.width, y: marker.corners[3].y / image.height },
        ],
        distanceMeters: Number(distM.toFixed(2)),
        reprojectionErrorPx: Number.isFinite(positPose.bestError) ? positPose.bestError : 0,
        isKnownAnchor: Boolean(known),
      });

      if (marker.id === 0) p1Pose = positPose;
      if (marker.id === 1) p2Pose = positPose;

      if (known) {
        knownCandidates.push({
          anchor: known,
          positPose,
          distanceMeters: distM,
          errorPx: Number.isFinite(positPose.bestError) ? positPose.bestError : 999,
        });
      }
    }

    this.visibleMarkerIds = visibleIds;
    this.overlayMarkers = overlays;

    // Alineación fina P1 → P2 si ambos marcadores aparecen en el mismo frame
    if (p1Pose && p2Pose) {
      const aligned = computeP1P2OpticalAlignment(p1Pose, p2Pose);
      if (aligned) {
        if (!this.baselineAlignedWithP2) {
          this.baselineYawCorrectionRad = aligned.yawCorrectionRad;
          this.measuredP1P2Meters = aligned.measuredBaselineM;
          this.baselineAlignedWithP2 = true;
        } else {
          // Suavizar ligeramente la corrección de yaw al seguir viendo ambos marcadores
          let diff = aligned.yawCorrectionRad - this.baselineYawCorrectionRad;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          this.baselineYawCorrectionRad += diff * 0.25;
          this.measuredP1P2Meters = aligned.measuredBaselineM;
        }
      }
    }

    if (knownCandidates.length === 0) {
      return this.updateGyroHold(options?.gyroQuat ?? null);
    }

    // Elegir el marcador conocido más cercano (mayor precisión angular en POSIT)
    knownCandidates.sort((a, b) => a.distanceMeters - b.distanceMeters);
    const primary = knownCandidates[0];
    const worldZ = this.mirrorSide ? -primary.anchor.localZ : primary.anchor.localZ;
    const worldY = this.followTerrainElevation ? primary.anchor.terrainY : 0;

    const solved = computeCameraPoseFromPosit(
      primary.positPose,
      { x: primary.anchor.localX, y: worldY, z: worldZ },
      this.baselineYawCorrectionRad,
    );

    if (!solved) {
      return this.updateGyroHold(options?.gyroQuat ?? null);
    }

    this.ingestOpticalCameraPose(
      solved.cameraPosition,
      solved.cameraQuaternion,
      primary.anchor.code,
      nowMs,
      options?.gyroQuat ?? null,
    );

    return this.getOutput();
  }

  public getOutput(): ArucoOpticalPoseOutput {
    return {
      state: this.state,
      cameraPosition: { ...this.smoothedPos },
      cameraQuaternion: { ...this.smoothedQuat },
      visibleMarkerIds: [...this.visibleMarkerIds],
      activeAnchorCode: this.activeAnchorCode,
      overlayMarkers: this.overlayMarkers.map((m) => ({
        ...m,
        cornersNorm: [
          { ...m.cornersNorm[0] },
          { ...m.cornersNorm[1] },
          { ...m.cornersNorm[2] },
          { ...m.cornersNorm[3] },
        ],
      })),
      baselineAlignedWithP2: this.baselineAlignedWithP2,
      measuredP1P2Meters: this.measuredP1P2Meters,
      baselineYawCorrectionDeg: Number(((this.baselineYawCorrectionRad * 180) / Math.PI).toFixed(1)),
      lastOpticalLockMs: this.lastOpticalLockMs,
      markerSizeCm: this.markerSizeCm,
    };
  }
}

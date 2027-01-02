/**
 * Motor PDR (Pedestrian Dead Reckoning — Podómetro + Brújula + Re-anclaje).
 * 100% TypeScript puro, sin dependencias externas (CERO React / Three.js / Leaflet).
 *
 * Convierte impulsos de acelerómetro (`DeviceMotionEvent`) y dirección horizontal `(dirX, dirZ)`
 * (o rumbo relativo `relativeHeadingRad`) en desplazamientos suaves (interpolación 180 ms)
 * en coordenadas locales `(x, z)`.
 */

export const DEFAULT_STEP_LENGTH_M = 0.7;
export const MIN_STEP_LENGTH_M = 0.45;
export const MAX_STEP_LENGTH_M = 1.0;

export const DEFAULT_STEP_THRESHOLD = 1.1;
export const MIN_STEP_THRESHOLD = 0.7;
export const MAX_STEP_THRESHOLD = 2.5;

export const DEFAULT_REFRACTORY_MS = 340;
export const DEFAULT_INTERPOLATION_MS = 180;

const STEP_LENGTH_STORAGE_KEY = 'agro_terrain_ar_pdr_step_length_v1';
const MIN_DIR_NORM = 1e-4;
/** Umbral de componente vertical |forward.y| (~58° de pitch) sobre el cual se conserva el último rumbo horizontal válido */
export const PDR_VERTICAL_PITCH_Y_THRESHOLD = 0.85;

export interface PdrDirectionXZ {
  dirX: number;
  dirZ: number;
}

/**
 * Proyecta un vector 3D de dirección de cámara `(x, y, z)` al plano horizontal `(dirX, dirZ)`.
 * Si la cámara apunta casi verticalmente hacia abajo o arriba (`Math.abs(y) > 0.85`, pitch > ~58°)
 * o el vector horizontal es degenerado/no finito, conserva `lastValidHorizontal` en lugar de usar ruido.
 */
export function resolveHorizontalForwardDirection(
  forwardVec: { x: number; y: number; z: number } | null | undefined,
  lastValidHorizontal: PdrDirectionXZ = { dirX: 0, dirZ: -1 },
): PdrDirectionXZ {
  const fallbackLen = Math.hypot(lastValidHorizontal.dirX, lastValidHorizontal.dirZ);
  const safeFallback: PdrDirectionXZ =
    Number.isFinite(lastValidHorizontal.dirX) &&
    Number.isFinite(lastValidHorizontal.dirZ) &&
    Number.isFinite(fallbackLen) &&
    fallbackLen >= MIN_DIR_NORM
      ? {
          dirX: lastValidHorizontal.dirX / fallbackLen,
          dirZ: lastValidHorizontal.dirZ / fallbackLen,
        }
      : { dirX: 0, dirZ: -1 };

  if (!forwardVec) return safeFallback;
  const { x, y, z } = forwardVec;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return safeFallback;
  }
  if (Math.abs(y) > PDR_VERTICAL_PITCH_Y_THRESHOLD) {
    return safeFallback;
  }
  const horizSq = x * x + z * z;
  if (!Number.isFinite(horizSq) || horizSq <= 1e-6) {
    return safeFallback;
  }
  const horizLen = Math.sqrt(horizSq);
  return { dirX: x / horizLen, dirZ: z / horizLen };
}

export type PdrHeadingInput =
  | number
  | PdrDirectionXZ
  | { x: number; z: number }
  | null
  | undefined;

export interface PdrTrackerOptions {
  /** Largo de paso en metros (defecto 0.70 m, rango 0.45 – 1.00 m) */
  stepLengthMeters?: number;
  /** Umbral dinámico en m/s² para disparar paso (defecto 1.10, rango 0.70 – 2.50) */
  threshold?: number;
  /** Tiempo refractario mínimo entre pasos en ms (defecto 340 ms) */
  refractoryMs?: number;
  /** Duración de la interpolación suave por paso en ms (defecto 180 ms) */
  interpolationMs?: number;
  /** Posición inicial local X en metros (defecto 0) */
  initialX?: number;
  /** Posición inicial local Z en metros (defecto 0) */
  initialZ?: number;
  /** Reloj opcional para pruebas deterministas */
  now?: () => number;
}

export interface PdrState {
  stepsCount: number;
  distanceWalkedMeters: number;
  /** Posición interpolada actual X en coordenadas locales del lote (m) */
  x: number;
  /** Posición interpolada actual Z en coordenadas locales del lote (m) */
  z: number;
  /** Posición objetivo X al terminar la interpolación suave (m) */
  targetX: number;
  /** Posición objetivo Z al terminar la interpolación suave (m) */
  targetZ: number;
  isInterpolating: boolean;
  stepLengthMeters: number;
  threshold: number;
  lastDyn: number;
}

export interface PdrSampleResult {
  stepDetected: boolean;
  mag: number;
  gAvg: number;
  dyn: number;
  state: PdrState;
}

export function clampStepLengthMeters(lengthM: number): number {
  if (!Number.isFinite(lengthM)) return DEFAULT_STEP_LENGTH_M;
  return Number(
    Math.max(MIN_STEP_LENGTH_M, Math.min(MAX_STEP_LENGTH_M, lengthM)).toFixed(2),
  );
}

export function clampStepThreshold(threshold: number): number {
  if (!Number.isFinite(threshold)) return DEFAULT_STEP_THRESHOLD;
  return Number(
    Math.max(MIN_STEP_THRESHOLD, Math.min(MAX_STEP_THRESHOLD, threshold)).toFixed(2),
  );
}

export function loadStepLengthMeters(): number {
  if (typeof window === 'undefined') return DEFAULT_STEP_LENGTH_M;
  try {
    const raw = window.localStorage.getItem(STEP_LENGTH_STORAGE_KEY);
    if (!raw) return DEFAULT_STEP_LENGTH_M;
    return clampStepLengthMeters(Number(raw));
  } catch {
    return DEFAULT_STEP_LENGTH_M;
  }
}

export function saveStepLengthMeters(lengthM: number): number {
  const clamped = clampStepLengthMeters(lengthM);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STEP_LENGTH_STORAGE_KEY, String(clamped));
    } catch {
      // Modo privado / sin cuota
    }
  }
  return clamped;
}

/**
 * Solicita permiso de acelerómetro (`DeviceMotionEvent.requestPermission`) en plataformas iOS 13+.
 * En Android / Web estándar resuelve inmediatamente `'not-required'`.
 */
export async function requestMotionSensorPermission(): Promise<
  'granted' | 'denied' | 'not-required'
> {
  if (typeof window === 'undefined') return 'not-required';
  const DevMotion = window.DeviceMotionEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };
  if (!DevMotion || typeof DevMotion.requestPermission !== 'function') {
    return 'not-required';
  }
  try {
    return await DevMotion.requestPermission();
  } catch {
    return 'denied';
  }
}

function defaultNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export class PdrTracker {
  private stepLengthMeters: number;
  private threshold: number;
  private readonly refractoryMs: number;
  private readonly interpolationMs: number;
  private readonly clock: () => number;

  // Filtro pasa-bajos de gravedad y detector de flanco de bajada
  private gravityInitialized = false;
  private gAvg = 9.81;
  private lastDyn = 0;
  private wasAboveThreshold = false;
  private lastStepTimeMs = -Infinity;

  // Estado de posición e interpolación suave (180 ms por defecto)
  private currentX: number;
  private currentZ: number;
  private interpStartX: number;
  private interpStartZ: number;
  private targetX: number;
  private targetZ: number;
  private interpStartTimeMs = 0;
  private isInterpolating = false;

  // Último vector de dirección horizontal normalizado válido (fallback por defecto: (0, -1))
  private lastValidDirX = 0;
  private lastValidDirZ = -1;

  // Contadores de caminata
  private stepsCount = 0;
  private distanceWalkedMeters = 0;

  constructor(options: PdrTrackerOptions = {}) {
    this.stepLengthMeters = clampStepLengthMeters(
      options.stepLengthMeters ?? DEFAULT_STEP_LENGTH_M,
    );
    this.threshold = clampStepThreshold(options.threshold ?? DEFAULT_STEP_THRESHOLD);
    this.refractoryMs = Math.max(
      150,
      Number.isFinite(options.refractoryMs) ? options.refractoryMs! : DEFAULT_REFRACTORY_MS,
    );
    this.interpolationMs = Math.max(
      0,
      Number.isFinite(options.interpolationMs)
        ? options.interpolationMs!
        : DEFAULT_INTERPOLATION_MS,
    );
    this.clock = options.now ?? defaultNowMs;

    const initX = Number.isFinite(options.initialX) ? options.initialX! : 0;
    const initZ = Number.isFinite(options.initialZ) ? options.initialZ! : 0;
    this.currentX = initX;
    this.currentZ = initZ;
    this.interpStartX = initX;
    this.interpStartZ = initZ;
    this.targetX = initX;
    this.targetZ = initZ;
  }

  public setStepLengthMeters(lengthM: number): number {
    this.stepLengthMeters = clampStepLengthMeters(lengthM);
    return this.stepLengthMeters;
  }

  public setThreshold(threshold: number): number {
    this.threshold = clampStepThreshold(threshold);
    return this.threshold;
  }

  /**
   * Resuelve y normaliza una dirección horizontal `(dirX, dirZ)` desde un vector
   * `{ dirX, dirZ }`, `{ x, z }` o un ángulo `relativeHeadingRad`.
   * Si el valor es `NaN`, `null`, `undefined` o de norma `< 1e-4`, conserva el último rumbo
   * válido o usa `(0, -1)` por defecto — nunca devuelve `NaN` ni descarta el paso.
   */
  private resolveDirectionXZ(heading?: PdrHeadingInput): PdrDirectionXZ {
    if (typeof heading === 'number') {
      if (Number.isFinite(heading)) {
        const dx = Math.cos(heading);
        const dz = Math.sin(heading);
        const norm = Math.hypot(dx, dz);
        if (Number.isFinite(norm) && norm >= MIN_DIR_NORM) {
          this.lastValidDirX = dx / norm;
          this.lastValidDirZ = dz / norm;
          return { dirX: this.lastValidDirX, dirZ: this.lastValidDirZ };
        }
      }
      return { dirX: this.lastValidDirX, dirZ: this.lastValidDirZ };
    }

    if (heading !== null && heading !== undefined && typeof heading === 'object') {
      const rawX = 'dirX' in heading ? heading.dirX : heading.x;
      const rawZ = 'dirZ' in heading ? heading.dirZ : heading.z;
      if (Number.isFinite(rawX) && Number.isFinite(rawZ)) {
        const norm = Math.hypot(rawX, rawZ);
        if (Number.isFinite(norm) && norm >= MIN_DIR_NORM) {
          this.lastValidDirX = rawX / norm;
          this.lastValidDirZ = rawZ / norm;
          return { dirX: this.lastValidDirX, dirZ: this.lastValidDirZ };
        }
      }
      return { dirX: this.lastValidDirX, dirZ: this.lastValidDirZ };
    }

    return { dirX: this.lastValidDirX, dirZ: this.lastValidDirZ };
  }

  /**
   * Aplica un desplazamiento horizontal garantizado sobre `(targetX, targetZ)` e inicia
   * la interpolación suave desde la posición actual.
   */
  private commitStepDisplacement(
    distanceMeters: number,
    heading: PdrHeadingInput,
    nowMs: number,
    countAsStep: boolean,
  ): void {
    const safeNow = Number.isFinite(nowMs) ? nowMs : this.clock();
    this.advanceInterpolation(safeNow);

    const { dirX, dirZ } = this.resolveDirectionXZ(heading);
    const nextTargetX = this.targetX + distanceMeters * dirX;
    const nextTargetZ = this.targetZ + distanceMeters * dirZ;

    if (!Number.isFinite(nextTargetX) || !Number.isFinite(nextTargetZ)) {
      return;
    }

    this.interpStartX = Number.isFinite(this.currentX) ? this.currentX : this.targetX;
    this.interpStartZ = Number.isFinite(this.currentZ) ? this.currentZ : this.targetZ;
    this.targetX = nextTargetX;
    this.targetZ = nextTargetZ;
    this.interpStartTimeMs = safeNow;
    this.isInterpolating = this.interpolationMs > 0;

    if (this.interpolationMs <= 0) {
      this.currentX = this.targetX;
      this.currentZ = this.targetZ;
    }

    if (countAsStep) {
      this.stepsCount += 1;
    }
    this.distanceWalkedMeters += Math.abs(distanceMeters);
  }

  /**
   * Avanza la interpolación suave (~180 ms) hasta el instante `nowMs`.
   */
  public advanceInterpolation(nowMs = this.clock()): void {
    const safeNow = Number.isFinite(nowMs) ? nowMs : this.clock();
    if (!Number.isFinite(this.currentX)) this.currentX = Number.isFinite(this.targetX) ? this.targetX : 0;
    if (!Number.isFinite(this.currentZ)) this.currentZ = Number.isFinite(this.targetZ) ? this.targetZ : 0;
    if (!Number.isFinite(this.targetX)) this.targetX = this.currentX;
    if (!Number.isFinite(this.targetZ)) this.targetZ = this.currentZ;

    if (!this.isInterpolating) return;
    if (this.interpolationMs <= 0) {
      this.currentX = this.targetX;
      this.currentZ = this.targetZ;
      this.isInterpolating = false;
      return;
    }

    const elapsed = Math.max(0, safeNow - this.interpStartTimeMs);
    const t = Math.min(1, elapsed / this.interpolationMs);
    const ease = smoothstep(t);
    const nextX = this.interpStartX + (this.targetX - this.interpStartX) * ease;
    const nextZ = this.interpStartZ + (this.targetZ - this.interpStartZ) * ease;

    if (Number.isFinite(nextX) && Number.isFinite(nextZ)) {
      this.currentX = nextX;
      this.currentZ = nextZ;
    }

    if (t >= 1) {
      this.currentX = this.targetX;
      this.currentZ = this.targetZ;
      this.isInterpolating = false;
    }
  }

  /**
   * Actualiza la interpolación suave en tiempo real y devuelve el estado fresco.
   */
  public update(nowMs = this.clock()): PdrState {
    return this.getState(nowMs);
  }

  /**
   * Re-ancla inmediatamente la posición del usuario a un punto conocido `(localX, localZ)`
   * poniendo la deriva acumulada en 0 cm.
   */
  public resetToPoint(
    localX: number,
    localZ: number,
    options?: { resetCounters?: boolean },
  ): void {
    const safeX = Number.isFinite(localX) ? localX : 0;
    const safeZ = Number.isFinite(localZ) ? localZ : 0;

    this.currentX = safeX;
    this.currentZ = safeZ;
    this.interpStartX = safeX;
    this.interpStartZ = safeZ;
    this.targetX = safeX;
    this.targetZ = safeZ;
    this.isInterpolating = false;

    if (options?.resetCounters) {
      this.stepsCount = 0;
      this.distanceWalkedMeters = 0;
      this.gravityInitialized = false;
      this.gAvg = 9.81;
      this.lastDyn = 0;
      this.wasAboveThreshold = false;
      this.lastStepTimeMs = -Infinity;
      this.lastValidDirX = 0;
      this.lastValidDirZ = -1;
    }
  }

  /**
   * Aplica un desplazamiento manual hacia adelante (por ejemplo botón `+1 Paso`)
   * usando un vector `(dirX, dirZ)` o `relativeHeadingRad` con interpolación suave.
   * Nunca descarta el paso si el rumbo llega como `NaN`/`null`: usa el último rumbo válido o `(0, -1)`.
   */
  public stepManual(
    deltaForwardMeters: number,
    heading?: PdrHeadingInput,
    nowMs = this.clock(),
  ): PdrState {
    const safeNow = Number.isFinite(nowMs) ? nowMs : this.clock();
    if (!Number.isFinite(deltaForwardMeters) || deltaForwardMeters === 0) {
      return this.getState(safeNow);
    }

    this.commitStepDisplacement(deltaForwardMeters, heading, safeNow, deltaForwardMeters > 0);
    return this.getState(safeNow);
  }

  /**
   * Procesa una muestra de acelerómetro `(ax, ay, az)` en m/s² en el instante `timestampMs`
   * usando el vector horizontal `(dirX, dirZ)` o rumbo relativo `relativeHeadingRad`.
   *
   * Algoritmo:
   * - `mag = Math.hypot(ax, ay, az)`
   * - `gAvg = 0.9 * gAvg + 0.1 * mag`
   * - `dyn = mag - gAvg`
   * - Dispara paso cuando `dyn` supera `threshold` y cruza de bajada con tiempo refractario >= 340 ms.
   */
  public processAccelerationSample(
    ax: number,
    ay: number,
    az: number,
    timestampMs: number,
    heading?: PdrHeadingInput,
  ): PdrSampleResult {
    const safeTime = Number.isFinite(timestampMs) ? timestampMs : this.clock();
    this.advanceInterpolation(safeTime);

    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) {
      return {
        stepDetected: false,
        mag: 0,
        gAvg: this.gAvg,
        dyn: 0,
        state: this.getState(safeTime),
      };
    }

    const mag = Math.hypot(ax, ay, az);
    if (!this.gravityInitialized) {
      this.gAvg = mag;
      this.gravityInitialized = true;
    } else {
      this.gAvg = 0.9 * this.gAvg + 0.1 * mag;
    }

    const dyn = mag - this.gAvg;
    this.lastDyn = dyn;

    let stepDetected = false;
    if (dyn > this.threshold) {
      this.wasAboveThreshold = true;
    } else if (this.wasAboveThreshold && dyn <= this.threshold) {
      this.wasAboveThreshold = false;
      const dtSinceLast = safeTime - this.lastStepTimeMs;
      if (dtSinceLast >= this.refractoryMs) {
        this.lastStepTimeMs = safeTime;
        stepDetected = true;
        this.commitStepDisplacement(this.stepLengthMeters, heading, safeTime, true);
      }
    }

    return {
      stepDetected,
      mag,
      gAvg: this.gAvg,
      dyn,
      state: this.getState(safeTime),
    };
  }

  /**
   * Procesa directamente un `DeviceMotionEvent` del navegador/WebView,
   * priorizando `accelerationIncludingGravity` y cayendo a `acceleration` si no está disponible.
   */
  public handleDeviceMotionEvent(
    event: Pick<DeviceMotionEvent, 'accelerationIncludingGravity' | 'acceleration'>,
    heading?: PdrHeadingInput,
    nowMs = this.clock(),
  ): PdrSampleResult {
    const accG = event.accelerationIncludingGravity;
    const hasAccG =
      accG !== null &&
      accG !== undefined &&
      (typeof accG.x === 'number' || typeof accG.y === 'number' || typeof accG.z === 'number');

    const source = hasAccG ? accG : event.acceleration;
    if (
      !source ||
      (source.x === null && source.y === null && source.z === null)
    ) {
      return {
        stepDetected: false,
        mag: 0,
        gAvg: this.gAvg,
        dyn: 0,
        state: this.getState(nowMs),
      };
    }

    const ax = typeof source.x === 'number' && Number.isFinite(source.x) ? source.x : 0;
    const ay = typeof source.y === 'number' && Number.isFinite(source.y) ? source.y : 0;
    const az = typeof source.z === 'number' && Number.isFinite(source.z) ? source.z : 0;
    return this.processAccelerationSample(ax, ay, az, nowMs, heading);
  }

  /**
   * Suscribe un listener `devicemotion` en `window` y devuelve una función de limpieza.
   */
  public attachWindowListener(
    getHeading: () => PdrHeadingInput,
    onStep?: (state: PdrState) => void,
  ): () => void {
    if (typeof window === 'undefined') {
      return () => {};
    }
    const listener = (ev: DeviceMotionEvent) => {
      const heading = getHeading();
      const res = this.handleDeviceMotionEvent(ev, heading, this.clock());
      if (res.stepDetected) {
        onStep?.(res.state);
      }
    };
    window.addEventListener('devicemotion', listener, true);
    return () => {
      window.removeEventListener('devicemotion', listener, true);
    };
  }

  /**
   * Devuelve el estado actual del motor PDR (`stepsCount`, `distanceWalkedMeters`, `x`, `z`).
   */
  public getState(nowMs = this.clock()): PdrState {
    this.advanceInterpolation(nowMs);
    return {
      stepsCount: this.stepsCount,
      distanceWalkedMeters: Number(this.distanceWalkedMeters.toFixed(2)),
      x: this.currentX,
      z: this.currentZ,
      targetX: this.targetX,
      targetZ: this.targetZ,
      isInterpolating: this.isInterpolating,
      stepLengthMeters: this.stepLengthMeters,
      threshold: this.threshold,
      lastDyn: Number(this.lastDyn.toFixed(3)),
    };
  }
}

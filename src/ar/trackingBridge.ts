/**
 * Contrato Puente de Tracking AR preparado para ARCore Nativo (Paso 3) y respaldo 3DoF suavizado.
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import type { Vec3 } from './arMath';

export type ArTrackingBackend = 'arcore-native' | 'webxr' | 'sensors-gps' | 'simulator';

export type ArTrackingQuality = 'good' | 'limited' | 'lost';

export interface QuaternionLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface ArTrackingPose {
  position: Vec3;
  quaternion: QuaternionLike;
  /** Inclinación vertical en grados (+ arriba, - abajo) para el clinómetro topográfico */
  pitchDeg: number;
  /** Rumbo en grados [0..360) */
  headingDeg: number;
  /** true en 6DoF con anclaje real al mundo (ARCore / WebXR); false en 3DoF giroscopio */
  isWorldLocked: boolean;
  trackingQuality: ArTrackingQuality;
}

export interface ArTrackingSession {
  readonly backend: ArTrackingBackend;
  getPose(): ArTrackingPose;
  placeAnchorAtReticle(): { ok: boolean; position: Vec3 };
  recenterFloorHeight(cameraHeightMeters: number): void;
  dispose(): void;
}

interface CapacitorArWindow {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      AgroArCore?: {
        isSupported?: () => Promise<{ supported: boolean }>;
      };
    };
  };
}

/**
 * Detector del plugin nativo ARCore en Capacitor (se instalará en Paso 3).
 * Retorna `false` de forma segura mientras el plugin nativo no esté presente.
 */
export function isNativeArCoreAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as CapacitorArWindow).Capacitor;
    return Boolean(cap?.isNativePlatform?.() && cap?.Plugins?.AgroArCore);
  } catch {
    return false;
  }
}

/**
 * Etiqueta técnica transparente del estado del motor de tracking activo.
 */
export function getTrackingBackendStatusLabel(backend: ArTrackingBackend): string {
  switch (backend) {
    case 'arcore-native':
      return 'Tracking 6DoF (ARCore Nativo · Anclado al suelo)';
    case 'webxr':
      return 'Tracking 6DoF (WebXR ARCore · Hit-Test)';
    case 'sensors-gps':
      return 'Tracking 3DoF (Giroscopio) · 6DoF ARCore disponible en actualización nativa';
    case 'simulator':
      return 'Simulador AR 1ª Persona (6DoF Virtual)';
  }
}

function wrapAngleRadDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Filtro pasa-bajos exponencial para ángulos de orientación (alpha, beta, gamma en radianes).
 * Elimina temblores del giroscopio/brújula sin saltos en el cruce 0° / 360°.
 */
export class LowPassOrientationFilter {
  private alphaFactor: number;
  private initialized = false;
  private alpha = 0;
  private beta = Math.PI / 2;
  private gamma = 0;

  constructor(smoothingAlpha = 0.22) {
    this.alphaFactor = Math.max(0.05, Math.min(0.95, smoothingAlpha));
  }

  public reset(): void {
    this.initialized = false;
    this.alpha = 0;
    this.beta = Math.PI / 2;
    this.gamma = 0;
  }

  public update(rawAlphaRad: number, rawBetaRad: number, rawGammaRad: number): {
    alpha: number;
    beta: number;
    gamma: number;
  } {
    if (!this.initialized) {
      this.alpha = rawAlphaRad;
      this.beta = rawBetaRad;
      this.gamma = rawGammaRad;
      this.initialized = true;
    } else {
      const k = this.alphaFactor;
      this.alpha += wrapAngleRadDiff(rawAlphaRad, this.alpha) * k;
      this.beta += wrapAngleRadDiff(rawBetaRad, this.beta) * k;
      this.gamma += wrapAngleRadDiff(rawGammaRad, this.gamma) * k;
    }
    return {
      alpha: this.alpha,
      beta: this.beta,
      gamma: this.gamma,
    };
  }
}

/**
 * Filtro de actualización suave de posición por GPS en modo `sensors-gps`:
 * solo aplica un desplazamiento cuando el movimiento real supera `minStepMeters` (1.5 m)
 * y la precisión es mejor que `maxAccuracyMeters` (12 m), evitando saltos erráticos en parado.
 */
export class GpsDriftFilter {
  private lastAccepted: { x: number; z: number } | null = null;
  private readonly minStepMeters: number;
  private readonly maxAccuracyMeters: number;
  private readonly blendFactor: number;

  constructor(minStepMeters = 1.5, maxAccuracyMeters = 12, blendFactor = 0.45) {
    this.minStepMeters = minStepMeters;
    this.maxAccuracyMeters = maxAccuracyMeters;
    this.blendFactor = blendFactor;
  }

  public setOrigin(x: number, z: number): void {
    this.lastAccepted = { x, z };
  }

  public reset(): void {
    this.lastAccepted = null;
  }

  public considerSample(
    localX: number,
    localZ: number,
    accuracyM: number,
  ): { accepted: boolean; x: number; z: number; movedMeters: number } {
    if (!Number.isFinite(accuracyM) || accuracyM >= this.maxAccuracyMeters) {
      return {
        accepted: false,
        x: this.lastAccepted?.x ?? localX,
        z: this.lastAccepted?.z ?? localZ,
        movedMeters: 0,
      };
    }

    if (!this.lastAccepted) {
      this.lastAccepted = { x: localX, z: localZ };
      return { accepted: true, x: localX, z: localZ, movedMeters: 0 };
    }

    const dx = localX - this.lastAccepted.x;
    const dz = localZ - this.lastAccepted.z;
    const movedMeters = Math.hypot(dx, dz);
    if (movedMeters <= this.minStepMeters) {
      return {
        accepted: false,
        x: this.lastAccepted.x,
        z: this.lastAccepted.z,
        movedMeters,
      };
    }

    const nextX = this.lastAccepted.x + dx * this.blendFactor;
    const nextZ = this.lastAccepted.z + dz * this.blendFactor;
    this.lastAccepted = { x: nextX, z: nextZ };
    return { accepted: true, x: nextX, z: nextZ, movedMeters };
  }
}

/**
 * Puente TypeScript hacia el plugin Capacitor nativo `AgroArCore` (Java 17 + Google ARCore 1.45).
 * En web o iOS retorna de forma segura `{ available: false, status: 'web', isNative: false }`.
 */

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { FieldWorkStatus } from './arMath';

export interface NativeArCoreAvailability {
  available: boolean;
  status: string;
  isNative: boolean;
  isTransient?: boolean;
}

export interface NativeArTargetPayload {
  id: string;
  kind: 'plant' | 'post';
  localX: number;
  localZ: number;
  terrainY: number;
  height: number;
  label: string;
  status: FieldWorkStatus;
}

export interface NativeArPerimeterPayload {
  id: string;
  localX: number;
  localZ: number;
  terrainY: number;
}

export interface NativeArWirePayload {
  fromX: number;
  fromZ: number;
  fromTerrainY: number;
  fromRoofH: number;
  toX: number;
  toZ: number;
  toTerrainY: number;
  toRoofH: number;
  isPrimary: boolean;
}

export interface NativeArSessionPayload {
  plotName: string;
  cameraHeightMeters: number;
  initialTab?: 'align' | 'corners';
  targets: NativeArTargetPayload[];
  polygon: NativeArPerimeterPayload[];
  wires: NativeArWirePayload[];
}

export interface NativeArCapturedCorner {
  index: number;
  localX: number;
  localZ: number;
  deltaY: number;
}

export interface NativeArSessionResult {
  cancelled?: boolean;
  updatedStatuses?: Record<string, FieldWorkStatus>;
  capturedCorners?: NativeArCapturedCorner[];
  cameraHeightMeters?: number;
}

export interface AgroArCorePluginInterface {
  checkAvailability(): Promise<NativeArCoreAvailability>;
  launchArSession(payload: NativeArSessionPayload): Promise<NativeArSessionResult>;
}

const AgroArCore = registerPlugin<AgroArCorePluginInterface>('AgroArCore');

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Consulta la disponibilidad real de Google ARCore 6DoF en Android nativo.
 * Si corre en navegador web o plataforma no nativa, devuelve `{ available: false, status: 'web', isNative: false }`.
 */
export async function checkNativeArCoreAvailability(): Promise<NativeArCoreAvailability> {
  try {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
      return { available: false, status: 'web', isNative: false };
    }
    let res = await AgroArCore.checkAvailability();
    if (res?.isTransient) {
      await sleepMs(260);
      res = await AgroArCore.checkAvailability();
    }
    return {
      available: Boolean(res?.available),
      status: res?.status ?? 'UNKNOWN',
      isNative: true,
      isTransient: Boolean(res?.isTransient),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      available: false,
      status: `UNAVAILABLE: ${msg}`,
      isNative: Capacitor.isNativePlatform(),
    };
  }
}

/**
 * Abre la actividad nativa ARCore 6DoF (`AgroArActivity`) y devuelve los puntos marcados
 * como `done` y/o las esquinas 3D (X, Y, Z) escaneadas en montaña.
 */
export async function launchNativeArCoreSession(
  payload: NativeArSessionPayload,
): Promise<NativeArSessionResult> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('ARCore 6DoF nativo solo está disponible en la APK de Android.');
  }
  return AgroArCore.launchArSession(payload);
}

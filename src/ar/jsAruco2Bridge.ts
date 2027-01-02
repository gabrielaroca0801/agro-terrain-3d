/**
 * Puente tipado y compatible con Vite/ESM + Vitest para `js-aruco2` (JS puro, sin WASM).
 * Centraliza los imports de `AR` (`Detector`, `Dictionary`) y `POS` (`Posit`).
 */

// @ts-expect-error js-aruco2 no publica declaraciones .d.ts
import arucoModule from 'js-aruco2/src/aruco.js';
// @ts-expect-error js-aruco2 no publica declaraciones .d.ts
import positModule from 'js-aruco2/src/posit1.js';

export type ArucoDictionaryName = 'ARUCO_MIP_36h12' | 'ARUCO';

export const DEFAULT_ARUCO_DICTIONARY: ArucoDictionaryName = 'ARUCO_MIP_36h12';

export interface ArucoCorner2D {
  x: number;
  y: number;
}

export interface RawArucoMarker {
  id: number;
  corners: [ArucoCorner2D, ArucoCorner2D, ArucoCorner2D, ArucoCorner2D];
  hammingDistance?: number;
}

export interface ArucoImageLike {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array | number[];
}

export interface ArucoDictionaryInstance {
  dicName: string;
  nBits: number;
  markSize: number;
  tau: number;
  codeList: string[];
  generateSVG(id: number): string;
}

export interface ArucoDetectorInstance {
  dictionary: ArucoDictionaryInstance;
  detect(image: ArucoImageLike): RawArucoMarker[];
  detectImage(width: number, height: number, data: Uint8ClampedArray | Uint8Array | number[]): RawArucoMarker[];
}

export interface PositPoseResult {
  bestError: number;
  bestRotation: [[number, number, number], [number, number, number], [number, number, number]];
  bestTranslation: [number, number, number];
  alternativeError: number;
  alternativeRotation: [[number, number, number], [number, number, number], [number, number, number]];
  alternativeTranslation: [number, number, number];
}

export interface PositInstance {
  pose(imagePoints: ArucoCorner2D[]): PositPoseResult;
}

interface ArNamespace {
  DICTIONARIES: Record<string, { nBits: number; tau: number; codeList: unknown[] }>;
  Dictionary: new (dicName: string) => ArucoDictionaryInstance;
  Detector: new (config?: {
    dictionaryName?: string;
    maxHammingDistance?: number;
  }) => ArucoDetectorInstance;
}

interface PosNamespace {
  Posit: new (modelSize: number, focalLength: number) => PositInstance;
}

function resolveArNamespace(): ArNamespace {
  const mod = arucoModule as unknown as { AR?: ArNamespace; default?: { AR?: ArNamespace } };
  const globalAR = (globalThis as unknown as { AR?: ArNamespace }).AR;
  const ar = mod?.AR ?? mod?.default?.AR ?? globalAR;
  if (!ar || typeof ar.Detector !== 'function' || typeof ar.Dictionary !== 'function') {
    throw new Error('No se pudo inicializar js-aruco2 (AR.Detector no disponible).');
  }
  return ar;
}

function resolvePosNamespace(): PosNamespace {
  const mod = positModule as unknown as { POS?: PosNamespace; default?: { POS?: PosNamespace } };
  const globalPOS = (globalThis as unknown as { POS?: PosNamespace }).POS;
  const pos = mod?.POS ?? mod?.default?.POS ?? globalPOS;
  if (!pos || typeof pos.Posit !== 'function') {
    throw new Error('No se pudo inicializar js-aruco2 (POS.Posit no disponible).');
  }
  return pos;
}

export function createArucoDictionary(
  dictionaryName: ArucoDictionaryName = DEFAULT_ARUCO_DICTIONARY,
): ArucoDictionaryInstance {
  const AR = resolveArNamespace();
  return new AR.Dictionary(dictionaryName);
}

export function createArucoDetector(options?: {
  dictionaryName?: ArucoDictionaryName;
  maxHammingDistance?: number;
}): ArucoDetectorInstance {
  const AR = resolveArNamespace();
  return new AR.Detector({
    dictionaryName: options?.dictionaryName ?? DEFAULT_ARUCO_DICTIONARY,
    maxHammingDistance: options?.maxHammingDistance,
  });
}

export function createPositSolver(modelSizeMeters: number, focalLengthPx: number): PositInstance {
  const POS = resolvePosNamespace();
  return new POS.Posit(modelSizeMeters, focalLengthPx);
}

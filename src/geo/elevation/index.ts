/**
 * Orquestador multi-fuente de elevación topográfica (TypeScript puro).
 * Soporta cancelación con AbortController, suavizado gaussiano opcional (0–100%)
 * y degradación controlada automática (MapTiler -> AWS Terrarium -> Open-Meteo -> Plano).
 */

import { awsTerrariumProvider } from './awsTerrariumProvider';
import { flatElevationProvider } from './flatProvider';
import { localGeoTiffProvider } from './localGeoTiffProvider';
import { localLidarProvider } from './localLidarProvider';
import { maptilerRgbProvider } from './maptilerRgbProvider';
import { openMeteoFallbackProvider } from './openMeteoProvider';
import { openTopoDemProvider } from './openTopoDemProvider';
import { usgs3depProvider } from './usgs3depProvider';
import { computeElevationMetrics } from './tileMath';
import type {
  ElevationProvider,
  ElevationResult,
  ElevationSourceId,
  LatLngPoint,
} from './types';

export * from './types';
export * from './apiKeys';
export * from './tileMath';
export * from './crsRegistry';
export * from './geotiffSampler';
export * from './fieldCalibrationProvider';
export * from './openTopoDemProvider';
export * from './usgs3depProvider';
export * from './localGeoTiffProvider';
export * from './localLidarProvider';
export { flatElevationProvider } from './flatProvider';
export { awsTerrariumProvider, decodeTerrariumRgb } from './awsTerrariumProvider';
export { maptilerRgbProvider, decodeTerrainRgbV2 } from './maptilerRgbProvider';
export { openMeteoFallbackProvider } from './openMeteoProvider';

export const ELEVATION_PROVIDERS: Partial<Record<ElevationSourceId, ElevationProvider>> = {
  flat: flatElevationProvider,
  'aws-terrarium': awsTerrariumProvider,
  'maptiler-rgb': maptilerRgbProvider,
  'opentopo-dem': openTopoDemProvider,
  'usgs-3dep': usgs3depProvider,
  'local-geotiff': localGeoTiffProvider,
  'local-lidar': localLidarProvider,
  'open-meteo': openMeteoFallbackProvider,
};

export function getElevationProvider(id: ElevationSourceId): ElevationProvider | null {
  return ELEVATION_PROVIDERS[id] ?? null;
}

/**
 * Aplica filtrado gaussiano 3×3 (kernel [1,2,1; 2,4,2; 1,2,1]/16) sobre una grilla regular
 * de elevaciones con intensidad configurable de 0 a 100%, preservando la altitud media
 * y reduciendo ruido satelital de alta frecuencia.
 */
export function applyElevationGridSmoothing(
  elevations: number[],
  cols: number,
  rows: number,
  smoothingPercent: number,
): number[] {
  const clamped = Math.max(0, Math.min(100, smoothingPercent));
  if (clamped <= 0 || cols < 2 || rows < 2 || elevations.length !== cols * rows) {
    return [...elevations];
  }

  const normalized = clamped / 100;
  // Hasta 3 pasadas gaussianas suaves + mezcla continua para una respuesta lineal del slider
  const fullPasses = Math.floor(normalized * 3);
  const partialBlend = normalized * 3 - fullPasses;

  const gaussianPass = (src: number[]): number[] => {
    const out = new Array<number>(src.length);
    for (let r = 0; r < rows; r++) {
      const rUp = Math.max(0, r - 1);
      const rDn = Math.min(rows - 1, r + 1);
      for (let c = 0; c < cols; c++) {
        const cLt = Math.max(0, c - 1);
        const cRt = Math.min(cols - 1, c + 1);

        const sum =
          src[rUp * cols + cLt] * 1 +
          src[rUp * cols + c] * 2 +
          src[rUp * cols + cRt] * 1 +
          src[r * cols + cLt] * 2 +
          src[r * cols + c] * 4 +
          src[r * cols + cRt] * 2 +
          src[rDn * cols + cLt] * 1 +
          src[rDn * cols + c] * 2 +
          src[rDn * cols + cRt] * 1;
        out[r * cols + c] = sum / 16;
      }
    }
    return out;
  };

  let current = [...elevations];
  for (let p = 0; p < fullPasses; p++) {
    current = gaussianPass(current);
  }
  if (partialBlend > 1e-4) {
    const next = gaussianPass(current);
    current = current.map((v, i) => v + (next[i] - v) * partialBlend);
  }

  // Preservar altitud media exacta para evitar deriva del nivel de referencia
  const origMean = elevations.reduce((s, v) => s + v, 0) / elevations.length;
  const nextMean = current.reduce((s, v) => s + v, 0) / current.length;
  const shift = origMean - nextMean;
  return current.map((v) => v + shift);
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

export interface OrchestratorSampleOptions {
  signal?: AbortSignal;
  smoothing?: number;
  cols?: number;
  rows?: number;
}

/**
 * Ejecuta la fuente solicitada con fallback automático en cascada (sin crashear nunca)
 * y suavizado opcional de grilla.
 */
export async function sampleElevationGrid(
  requestedSource: ElevationSourceId,
  points: LatLngPoint[],
  options: OrchestratorSampleOptions = {},
): Promise<ElevationResult> {
  const { signal, smoothing = 0, cols, rows } = options;

  const finalize = (res: ElevationResult): ElevationResult => {
    if (smoothing > 0 && cols && rows && res.elevations.length === cols * rows) {
      const smoothed = applyElevationGridSmoothing(res.elevations, cols, rows, smoothing);
      const metrics = computeElevationMetrics(points, smoothed);
      return {
        ...res,
        elevations: smoothed,
        ...metrics,
      };
    }
    return res;
  };

  if (requestedSource === 'flat' || requestedSource === 'manual') {
    return finalize(await flatElevationProvider.sampleGrid(points, { signal, smoothing }));
  }

  // Construir cadena de respaldo ordenada según la fuente elegida
  const chain: ElevationProvider[] = [];
  if (requestedSource === 'maptiler-rgb') {
    chain.push(maptilerRgbProvider, awsTerrariumProvider, openMeteoFallbackProvider);
  } else if (requestedSource === 'aws-terrarium') {
    chain.push(awsTerrariumProvider, openMeteoFallbackProvider);
  } else if (requestedSource === 'open-meteo') {
    chain.push(openMeteoFallbackProvider);
  } else {
    // Fuentes reservadas para bloques futuros -> usar AWS Terrarium como respaldo temporal
    chain.push(awsTerrariumProvider, openMeteoFallbackProvider);
  }

  const failures: string[] = [];

  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    if (signal?.aborted) {
      throw Object.assign(new Error('Consulta cancelada.'), { name: 'AbortError' });
    }

    if (provider.requiresApiKey && !provider.isAvailable()) {
      failures.push(`${provider.name}: sin API key configurada`);
      continue;
    }

    try {
      const result = await provider.sampleGrid(points, { signal, smoothing });
      const usedFallback = i > 0 || Boolean(result.fallbackUsed);
      const fallbackWarning =
        usedFallback && failures.length > 0
          ? `Respaldo automático activo (${provider.name}): ${failures[0]}.`
          : result.warning;
      return finalize({
        ...result,
        fallbackUsed: usedFallback,
        warning: fallbackWarning,
      });
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : 'Error de red/CORS';
      failures.push(`${provider.name}: ${msg}`);
    }
  }

  // Último respaldo 100% offline: terreno plano 0% sin crashear
  const flatRes = await flatElevationProvider.sampleGrid(points, { signal });
  return {
    ...flatRes,
    fallbackUsed: true,
    warning: `Sin conexión a servidores DEM (${failures[0] ?? 'red/CORS'}). Usando terreno plano 0% como respaldo offline.`,
  };
}

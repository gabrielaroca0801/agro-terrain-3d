/**
 * Motor de Crecimiento Fenológico (Mes 0 a 24) y Auditor de Cierre de Copa (Bloque 8).
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import type { Point2D } from '../geo';

export type GrowthCropId =
  | 'maracuya'
  | 'granadilla'
  | 'aji_pique'
  | 'mora_uchuva'
  | 'cafe'
  | 'aguacate'
  | 'citricos';

export interface GrowthKeyframe {
  month: number;
  stageName: string;
  stemHeightFactor: number;
  canopySpreadFactor: number;
  foliageDensity: number;
  fruitLoadFactor: number;
}

export interface CropPhenologyProfile {
  id: GrowthCropId;
  name: string;
  fruitColorHex: string;
  /** Mes típico de inicio de primera cosecha en clima óptimo */
  firstHarvestMonth: number;
  /** Curva fenológica clave de 0 a 24 meses */
  keyframes: GrowthKeyframe[];
  /** Fracción de la cosecha anual pico generada en cada mes (índices 0..24, 25 elementos) */
  monthlyYieldCurve: number[];
}

export interface CropGrowthState {
  cropId: GrowthCropId;
  cropName: string;
  month: number;
  effectiveMonth: number;
  stageName: string;
  stemHeightFactor: number;
  canopySpreadFactor: number;
  foliageDensity: number;
  fruitLoadFactor: number;
  monthlyYieldShare: number;
  fruitColorHex: string;
  climateDelayPercent: number;
  climateDelayNote: string | null;
}

export interface CanopyClosureAudit {
  month: number;
  effectiveCanopyRadiusM: number;
  coveragePercent: number;
  overlappingPairsCount: number;
  needsThinningPruning: boolean;
  recommendedPruningMonth: number | null;
  statusMessage: string;
}

export const CROP_PHENOLOGY_PROFILES: Record<GrowthCropId, CropPhenologyProfile> = {
  maracuya: {
    id: 'maracuya',
    name: 'Maracuyá',
    fruitColorHex: '#facc15',
    firstHarvestMonth: 7,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.12, canopySpreadFactor: 0.08, foliageDensity: 0.15, fruitLoadFactor: 0.0 },
      { month: 2, stageName: 'Guía y Tutorado', stemHeightFactor: 0.52, canopySpreadFactor: 0.18, foliageDensity: 0.3, fruitLoadFactor: 0.0 },
      { month: 4, stageName: 'Llegada a Alambre', stemHeightFactor: 0.96, canopySpreadFactor: 0.48, foliageDensity: 0.55, fruitLoadFactor: 0.0 },
      { month: 6, stageName: 'Cierre de Techo / Floración', stemHeightFactor: 1.0, canopySpreadFactor: 0.78, foliageDensity: 0.8, fruitLoadFactor: 0.2 },
      { month: 8, stageName: 'Producción Inicial', stemHeightFactor: 1.0, canopySpreadFactor: 0.92, foliageDensity: 0.9, fruitLoadFactor: 0.65 },
      { month: 12, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 1.0, fruitLoadFactor: 1.0 },
      { month: 18, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 0.96, fruitLoadFactor: 0.92 },
      { month: 21, stageName: 'Mantenimiento / Poda', stemHeightFactor: 1.0, canopySpreadFactor: 0.88, foliageDensity: 0.82, fruitLoadFactor: 0.55 },
      { month: 24, stageName: 'Segundo Ciclo Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 0.96, foliageDensity: 0.92, fruitLoadFactor: 0.8 },
    ],
    // Mes 0..24: cosecha inicia mes 7, pico meses 10–19 (~1.0 anual en año 2)
    monthlyYieldCurve: [
      0, 0, 0, 0, 0, 0, 0,
      0.04, 0.07, 0.09, 0.11, 0.12, 0.12,
      0.11, 0.10, 0.10, 0.10, 0.09, 0.09,
      0.08, 0.07, 0.06, 0.07, 0.08, 0.08,
    ],
  },
  granadilla: {
    id: 'granadilla',
    name: 'Granadilla',
    fruitColorHex: '#fb923c',
    firstHarvestMonth: 9,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.12, canopySpreadFactor: 0.08, foliageDensity: 0.15, fruitLoadFactor: 0.0 },
      { month: 3, stageName: 'Guía y Tutorado', stemHeightFactor: 0.55, canopySpreadFactor: 0.2, foliageDensity: 0.32, fruitLoadFactor: 0.0 },
      { month: 6, stageName: 'Cierre de Techo / Floración', stemHeightFactor: 1.0, canopySpreadFactor: 0.65, foliageDensity: 0.68, fruitLoadFactor: 0.05 },
      { month: 9, stageName: 'Producción Inicial', stemHeightFactor: 1.0, canopySpreadFactor: 0.86, foliageDensity: 0.85, fruitLoadFactor: 0.5 },
      { month: 14, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 1.0, fruitLoadFactor: 1.0 },
      { month: 20, stageName: 'Mantenimiento / Poda', stemHeightFactor: 1.0, canopySpreadFactor: 0.92, foliageDensity: 0.88, fruitLoadFactor: 0.72 },
      { month: 24, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 0.98, fruitLoadFactor: 0.95 },
    ],
    monthlyYieldCurve: [
      0, 0, 0, 0, 0, 0, 0, 0, 0,
      0.04, 0.06, 0.08, 0.10,
      0.11, 0.11, 0.10, 0.09, 0.09, 0.08,
      0.07, 0.07, 0.08, 0.09, 0.10, 0.10,
    ],
  },
  aji_pique: {
    id: 'aji_pique',
    name: 'Ají Pique',
    fruitColorHex: '#ef4444',
    firstHarvestMonth: 3,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.15, canopySpreadFactor: 0.12, foliageDensity: 0.2, fruitLoadFactor: 0.0 },
      { month: 1.5, stageName: 'Desarrollo Vegetativo', stemHeightFactor: 0.55, canopySpreadFactor: 0.45, foliageDensity: 0.55, fruitLoadFactor: 0.05 },
      { month: 3, stageName: 'Floración y Producción Inicial', stemHeightFactor: 0.88, canopySpreadFactor: 0.82, foliageDensity: 0.85, fruitLoadFactor: 0.55 },
      { month: 5, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 1.0, fruitLoadFactor: 1.0 },
      { month: 10, stageName: 'Mantenimiento / Poda', stemHeightFactor: 0.92, canopySpreadFactor: 0.88, foliageDensity: 0.82, fruitLoadFactor: 0.6 },
      { month: 14, stageName: 'Segundo Ciclo Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 0.98, foliageDensity: 0.95, fruitLoadFactor: 0.9 },
      { month: 20, stageName: 'Mantenimiento / Renovación', stemHeightFactor: 0.9, canopySpreadFactor: 0.86, foliageDensity: 0.8, fruitLoadFactor: 0.55 },
      { month: 24, stageName: 'Producción Sostenida', stemHeightFactor: 0.95, canopySpreadFactor: 0.92, foliageDensity: 0.88, fruitLoadFactor: 0.75 },
    ],
    monthlyYieldCurve: [
      0, 0, 0,
      0.06, 0.10, 0.13, 0.14, 0.13, 0.11, 0.09, 0.07, 0.06, 0.08,
      0.10, 0.12, 0.12, 0.11, 0.10, 0.09, 0.08, 0.07, 0.08, 0.09, 0.09, 0.08,
    ],
  },
  mora_uchuva: {
    id: 'mora_uchuva',
    name: 'Mora / Uchuva',
    fruitColorHex: '#9333ea',
    firstHarvestMonth: 8,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.14, canopySpreadFactor: 0.1, foliageDensity: 0.18, fruitLoadFactor: 0.0 },
      { month: 3, stageName: 'Guía y Tutorado', stemHeightFactor: 0.5, canopySpreadFactor: 0.36, foliageDensity: 0.45, fruitLoadFactor: 0.0 },
      { month: 6, stageName: 'Cierre en Espaldera / Floración', stemHeightFactor: 0.88, canopySpreadFactor: 0.72, foliageDensity: 0.75, fruitLoadFactor: 0.15 },
      { month: 8, stageName: 'Producción Inicial', stemHeightFactor: 0.96, canopySpreadFactor: 0.88, foliageDensity: 0.88, fruitLoadFactor: 0.55 },
      { month: 13, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 1.0, fruitLoadFactor: 1.0 },
      { month: 19, stageName: 'Mantenimiento / Poda', stemHeightFactor: 0.95, canopySpreadFactor: 0.9, foliageDensity: 0.86, fruitLoadFactor: 0.7 },
      { month: 24, stageName: 'Pico Productivo', stemHeightFactor: 1.0, canopySpreadFactor: 1.0, foliageDensity: 0.98, fruitLoadFactor: 0.95 },
    ],
    monthlyYieldCurve: [
      0, 0, 0, 0, 0, 0, 0, 0,
      0.04, 0.06, 0.08, 0.09, 0.10,
      0.10, 0.10, 0.09, 0.09, 0.08, 0.08,
      0.07, 0.08, 0.09, 0.09, 0.10, 0.10,
    ],
  },
  cafe: {
    id: 'cafe',
    name: 'Café',
    fruitColorHex: '#dc2626',
    firstHarvestMonth: 18,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.14, canopySpreadFactor: 0.1, foliageDensity: 0.18, fruitLoadFactor: 0.0 },
      { month: 6, stageName: 'Levante Vegetativo', stemHeightFactor: 0.42, canopySpreadFactor: 0.34, foliageDensity: 0.44, fruitLoadFactor: 0.0 },
      { month: 12, stageName: 'Formación de Ramas', stemHeightFactor: 0.7, canopySpreadFactor: 0.62, foliageDensity: 0.72, fruitLoadFactor: 0.05 },
      { month: 18, stageName: 'Producción Inicial (Graneo)', stemHeightFactor: 0.88, canopySpreadFactor: 0.84, foliageDensity: 0.88, fruitLoadFactor: 0.45 },
      { month: 24, stageName: 'Primera Cosecha Principal', stemHeightFactor: 1.0, canopySpreadFactor: 0.96, foliageDensity: 0.96, fruitLoadFactor: 0.85 },
    ],
    monthlyYieldCurve: [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0,
      0.04, 0.06, 0.08, 0.10, 0.12, 0.12, 0.10,
    ],
  },
  aguacate: {
    id: 'aguacate',
    name: 'Aguacate',
    fruitColorHex: '#15803d',
    firstHarvestMonth: 22,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.15, canopySpreadFactor: 0.08, foliageDensity: 0.18, fruitLoadFactor: 0.0 },
      { month: 6, stageName: 'Establecimiento Radicular', stemHeightFactor: 0.35, canopySpreadFactor: 0.24, foliageDensity: 0.36, fruitLoadFactor: 0.0 },
      { month: 12, stageName: 'Poda de Formación', stemHeightFactor: 0.58, canopySpreadFactor: 0.48, foliageDensity: 0.58, fruitLoadFactor: 0.0 },
      { month: 18, stageName: 'Desarrollo de Copa', stemHeightFactor: 0.8, canopySpreadFactor: 0.72, foliageDensity: 0.78, fruitLoadFactor: 0.08 },
      { month: 24, stageName: 'Ensayo de Floración / Pre-producción', stemHeightFactor: 0.96, canopySpreadFactor: 0.9, foliageDensity: 0.9, fruitLoadFactor: 0.25 },
    ],
    monthlyYieldCurve: [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0.03, 0.05, 0.06,
    ],
  },
  citricos: {
    id: 'citricos',
    name: 'Cítricos',
    fruitColorHex: '#f59e0b',
    firstHarvestMonth: 18,
    keyframes: [
      { month: 0, stageName: 'Trasplante', stemHeightFactor: 0.15, canopySpreadFactor: 0.1, foliageDensity: 0.2, fruitLoadFactor: 0.0 },
      { month: 6, stageName: 'Formación de Copa', stemHeightFactor: 0.42, canopySpreadFactor: 0.32, foliageDensity: 0.42, fruitLoadFactor: 0.0 },
      { month: 12, stageName: 'Desarrollo Vegetativo', stemHeightFactor: 0.68, canopySpreadFactor: 0.58, foliageDensity: 0.68, fruitLoadFactor: 0.05 },
      { month: 18, stageName: 'Producción Inicial', stemHeightFactor: 0.86, canopySpreadFactor: 0.8, foliageDensity: 0.85, fruitLoadFactor: 0.4 },
      { month: 24, stageName: 'Producción Creciente', stemHeightFactor: 1.0, canopySpreadFactor: 0.95, foliageDensity: 0.95, fruitLoadFactor: 0.72 },
    ],
    monthlyYieldCurve: [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0,
      0.03, 0.05, 0.06, 0.07, 0.08, 0.09, 0.09,
    ],
  },
};

export function resolveGrowthCropId(
  cropProfileId?: string,
  cropZoneMode?: string,
  altitudeMsnm?: number | null,
): GrowthCropId {
  if (cropProfileId === 'granadilla' || cropZoneMode === 'granadilla_only') return 'granadilla';
  if (cropProfileId === 'aji_pique') return 'aji_pique';
  if (cropProfileId === 'mora_uchuva') return 'mora_uchuva';
  if (cropProfileId === 'cafe') return 'cafe';
  if (cropProfileId === 'aguacate') return 'aguacate';
  if (cropProfileId === 'citricos') return 'citricos';
  if (cropProfileId === 'cafe_frutales') {
    if (altitudeMsnm !== null && altitudeMsnm !== undefined) {
      if (altitudeMsnm >= 2050) return 'aguacate';
      if (altitudeMsnm < 1100) return 'citricos';
    }
    return 'cafe';
  }
  return 'maracuya';
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function sampleMonthlyYieldCurve(curve: number[], effectiveMonth: number): number {
  if (effectiveMonth <= 0) return 0;
  const clamped = Math.max(0, Math.min(curve.length - 1, effectiveMonth));
  const m0 = Math.floor(clamped);
  const m1 = Math.min(curve.length - 1, m0 + 1);
  const frac = clamped - m0;
  return Number(lerp(curve[m0] ?? 0, curve[m1] ?? 0, frac).toFixed(4));
}

/**
 * Evalúa el estado fenológico completo de un cultivo en cualquier mes continuo (0 a 24).
 * Soporta factor de retraso climático opcional (ej. +18% en piso frío marginal del Bloque 6).
 */
export function evaluateCropGrowthAtMonth(
  cropId: GrowthCropId,
  month: number,
  climateDelayPercent = 0,
): CropGrowthState {
  const profile = CROP_PHENOLOGY_PROFILES[cropId] ?? CROP_PHENOLOGY_PROFILES.maracuya;
  const clampedMonth = Math.max(0, Math.min(24, month));
  const safeDelayPct = Math.max(0, Math.min(40, climateDelayPercent));
  const effectiveMonth = clampedMonth / (1 + safeDelayPct / 100);

  const kfs = profile.keyframes;
  let k0 = kfs[0];
  let k1 = kfs[kfs.length - 1];
  for (let i = 0; i < kfs.length - 1; i++) {
    if (effectiveMonth >= kfs[i].month && effectiveMonth <= kfs[i + 1].month) {
      k0 = kfs[i];
      k1 = kfs[i + 1];
      break;
    }
  }

  const span = Math.max(1e-4, k1.month - k0.month);
  const t = Math.max(0, Math.min(1, (effectiveMonth - k0.month) / span));

  const stemHeightFactor = Number(
    Math.max(0.1, Math.min(1.0, lerp(k0.stemHeightFactor, k1.stemHeightFactor, t))).toFixed(3),
  );
  const canopySpreadFactor = Number(
    Math.max(0.05, Math.min(1.0, lerp(k0.canopySpreadFactor, k1.canopySpreadFactor, t))).toFixed(3),
  );
  const foliageDensity = Number(
    Math.max(0.1, Math.min(1.0, lerp(k0.foliageDensity, k1.foliageDensity, t))).toFixed(3),
  );
  const fruitLoadFactor = Number(
    Math.max(0.0, Math.min(1.0, lerp(k0.fruitLoadFactor, k1.fruitLoadFactor, t))).toFixed(3),
  );

  const stageName = t < 0.65 ? k0.stageName : k1.stageName;
  const monthlyYieldShare = sampleMonthlyYieldCurve(profile.monthlyYieldCurve, effectiveMonth);

  const climateDelayNote =
    safeDelayPct > 0
      ? `Retraso fenológico aplicado (+${safeDelayPct.toFixed(0)}%) por piso térmico fresco/marginal (primera cosecha estimada ~Mes ${Math.round(profile.firstHarvestMonth * (1 + safeDelayPct / 100))}).`
      : null;

  return {
    cropId: profile.id,
    cropName: profile.name,
    month: Number(clampedMonth.toFixed(2)),
    effectiveMonth: Number(effectiveMonth.toFixed(2)),
    stageName,
    stemHeightFactor,
    canopySpreadFactor,
    foliageDensity,
    fruitLoadFactor,
    monthlyYieldShare,
    fruitColorHex: profile.fruitColorHex,
    climateDelayPercent: safeDelayPct,
    climateDelayNote,
  };
}

function countOverlappingCanopyPairs(points: Point2D[], canopyRadiusM: number): number {
  const threshold = canopyRadiusM * 2 * 0.96;
  const thresholdSq = threshold * threshold;
  const n = points.length;
  // Limitar búsqueda por grilla simple si hay miles de plantas para mantener O(N) rápido
  if (n > 800) {
    const cell = Math.max(0.5, threshold);
    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const gx = Math.floor(points[i].x / cell);
      const gy = Math.floor(points[i].y / cell);
      const key = `${gx},${gy}`;
      const list = grid.get(key);
      if (list) list.push(i);
      else grid.set(key, [i]);
    }
    let pairs = 0;
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const gx = Math.floor(p.x / cell);
      const gy = Math.floor(p.y / cell);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = grid.get(`${gx + dx},${gy + dy}`);
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const ddx = points[j].x - p.x;
            const ddy = points[j].y - p.y;
            if (ddx * ddx + ddy * ddy < thresholdSq) pairs++;
          }
        }
      }
    }
    return pairs;
  }

  let pairs = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = points[j].x - points[i].x;
      const dy = points[j].y - points[i].y;
      if (dx * dx + dy * dy < thresholdSq) pairs++;
    }
  }
  return pairs;
}

/**
 * Audita la cobertura del techo/lote (%) y el número de pares de copas traslapadas en un mes dado,
 * identificando el mes exacto recomendado para programar la poda de aclareo.
 */
export function auditCanopyClosureAtMonth(
  cropId: GrowthCropId,
  month: number,
  activePlantPositions: Point2D[],
  adultCanopyRadiusM: number,
  plotAreaM2: number,
  climateDelayPercent = 0,
): CanopyClosureAudit {
  const growth = evaluateCropGrowthAtMonth(cropId, month, climateDelayPercent);
  const rEff = Number((adultCanopyRadiusM * growth.canopySpreadFactor).toFixed(2));
  const rawCanopyAreaM2 = activePlantPositions.length * Math.PI * rEff * rEff;
  // Factor suave de saturación por solapamiento real de copas (1 - e^-LAI_cov)
  const rawRatio = plotAreaM2 > 0 ? rawCanopyAreaM2 / plotAreaM2 : 0;
  const coveragePercent = Number(
    Math.min(98, (1 - Math.exp(-rawRatio * 1.15)) * 100).toFixed(1),
  );

  const overlappingPairsCount = countOverlappingCanopyPairs(activePlantPositions, rEff);

  // Buscar el primer mes entero (1..24) donde inician los traslapes de copa
  let recommendedPruningMonth: number | null = null;
  for (let m = 1; m <= 24; m++) {
    const gm = evaluateCropGrowthAtMonth(cropId, m, climateDelayPercent);
    const rm = adultCanopyRadiusM * gm.canopySpreadFactor;
    if (countOverlappingCanopyPairs(activePlantPositions, rm) > 0) {
      recommendedPruningMonth = m;
      break;
    }
  }

  const needsThinningPruning = overlappingPairsCount > 0;
  const statusMessage = needsThinningPruning
    ? `${overlappingPairsCount} parejas de plantas traslapan copa (radio ${rEff.toFixed(2)} m): programar poda de aclareo para ventilación.`
    : recommendedPruningMonth !== null
      ? `Sin traslape aún (cobertura ${coveragePercent.toFixed(0)}%). Primer cierre de copa estimado en Mes ${recommendedPruningMonth}.`
      : `Buena aireación entre copas durante todo el ciclo (cobertura ${coveragePercent.toFixed(0)}%).`;

  return {
    month: growth.month,
    effectiveCanopyRadiusM: rEff,
    coveragePercent,
    overlappingPairsCount,
    needsThinningPruning,
    recommendedPruningMonth,
    statusMessage,
  };
}

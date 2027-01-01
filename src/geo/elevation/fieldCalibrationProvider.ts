/**
 * Calibración Real de Campo por Vértices y Puntos de Nivel (TypeScript puro).
 * Usa interpolación IDW (Inverse Distance Weighting, potencia p = 2) sobre las cotas
 * relativas medidas con manguera de niveles / nivel óptico / estación total:
 * - P1 fijado en 0.00 m como referencia.
 * - P2..Pn editables en metros (pasos de 0.05 m).
 * - Puntos internos opcionales (ej. centro o hondonada).
 */

import { getLocalVectorAzimuthDeg } from '../projection';
import type { LocalFrame, Point2D } from '../types';

export interface FieldLevelPoint {
  id: string;
  label: string;
  /** Posición en coordenadas cartesianas locales del lote (metros) */
  pos: Point2D;
  /** Altura relativa en metros respecto a P1 (0.00 m) */
  elevationM: number;
}

export interface FieldCalibrationData {
  /** Mapa de altura relativa en metros por ID de vértice (ej. { P2: -0.45, P3: -0.90 }). P1 siempre es 0.00 m. */
  vertexElevationsM: Record<string, number>;
  /** Puntos de nivel internos opcionales (ej. centro del lote o hondonada) */
  internalPoints: FieldLevelPoint[];
}

export interface FieldControlPoint {
  id: string;
  pos: Point2D;
  elevationM: number;
}

export interface FieldCalibrationStats {
  minRelM: number;
  maxRelM: number;
  deltaM: number;
  avgSlopePct: number;
  avgSlopeDeg: number;
  fallAzimuthDeg: number;
  controlPointCount: number;
}

export const EMPTY_FIELD_CALIBRATION: FieldCalibrationData = {
  vertexElevationsM: {},
  internalPoints: [],
};

/**
 * Construye la lista completa de puntos de control activos (vértices P1..Pn + puntos internos).
 * P1 siempre queda fijado en 0.00 m como referencia.
 */
export function buildFieldControlPoints(
  polygon: Point2D[],
  vertexIds: string[],
  calibration?: FieldCalibrationData | null,
): FieldControlPoint[] {
  const cal = calibration ?? EMPTY_FIELD_CALIBRATION;
  const points: FieldControlPoint[] = [];

  for (let i = 0; i < polygon.length; i++) {
    const id = vertexIds[i] ?? `P${i + 1}`;
    const elev = i === 0 ? 0 : (cal.vertexElevationsM[id] ?? 0);
    points.push({
      id,
      pos: polygon[i],
      elevationM: Number.isFinite(elev) ? elev : 0,
    });
  }

  for (const ip of cal.internalPoints ?? []) {
    if (Number.isFinite(ip.pos.x) && Number.isFinite(ip.pos.y) && Number.isFinite(ip.elevationM)) {
      points.push({
        id: ip.id,
        pos: ip.pos,
        elevationM: ip.elevationM,
      });
    }
  }

  return points;
}

/**
 * Interpolación espacial IDW (Inverse Distance Weighting, potencia p = 2) en metros reales.
 * Exacta en todos los puntos de control (si d < 1e-4 m devuelve directamente la altura medida).
 */
export function interpolateIdwElevation(
  point: Point2D,
  controlPoints: FieldControlPoint[],
  power = 2,
): number {
  if (controlPoints.length === 0) return 0;

  let weightedSum = 0;
  let weightTotal = 0;

  for (let i = 0; i < controlPoints.length; i++) {
    const cp = controlPoints[i];
    const dx = point.x - cp.pos.x;
    const dy = point.y - cp.pos.y;
    const distSq = dx * dx + dy * dy;

    if (distSq < 1e-8) {
      return cp.elevationM;
    }

    const weight = power === 2 ? 1 / distSq : 1 / Math.pow(Math.sqrt(distSq), power);
    weightedSum += weight * cp.elevationM;
    weightTotal += weight;
  }

  return weightTotal > 0 ? weightedSum / weightTotal : 0;
}

/**
 * Calcula estadísticas diagnósticas (Min/Max relativo, Desnivel Δ real, Pendiente media %
 * por ajuste de plano por mínimos cuadrados y azimut de escorrentía) sobre los puntos de control.
 */
export function computeFieldCalibrationStats(
  controlPoints: FieldControlPoint[],
  frame: LocalFrame,
): FieldCalibrationStats {
  if (controlPoints.length === 0) {
    return {
      minRelM: 0,
      maxRelM: 0,
      deltaM: 0,
      avgSlopePct: 0,
      avgSlopeDeg: 0,
      fallAzimuthDeg: 180,
      controlPointCount: 0,
    };
  }

  let minE = Infinity;
  let maxE = -Infinity;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;

  for (const cp of controlPoints) {
    if (cp.elevationM < minE) minE = cp.elevationM;
    if (cp.elevationM > maxE) maxE = cp.elevationM;
    sumX += cp.pos.x;
    sumY += cp.pos.y;
    sumZ += cp.elevationM;
  }

  const n = controlPoints.length;
  const meanX = sumX / n;
  const meanY = sumY / n;
  const meanZ = sumZ / n;

  let sXX = 0;
  let sYY = 0;
  let sXY = 0;
  let sXZ = 0;
  let sYZ = 0;

  for (const cp of controlPoints) {
    const dx = cp.pos.x - meanX;
    const dy = cp.pos.y - meanY;
    const dz = cp.elevationM - meanZ;
    sXX += dx * dx;
    sYY += dy * dy;
    sXY += dx * dy;
    sXZ += dx * dz;
    sYZ += dy * dz;
  }

  const det = sXX * sYY - sXY * sXY;
  let gradX = 0;
  let gradY = 0;
  if (Math.abs(det) > 1e-8) {
    gradX = (sYY * sXZ - sXY * sYZ) / det;
    gradY = (sXX * sYZ - sXY * sXZ) / det;
  }

  const gradMag = Math.hypot(gradX, gradY);
  const avgSlopePct = Number((gradMag * 100).toFixed(1));
  const avgSlopeDeg = Number(((Math.atan(gradMag) * 180) / Math.PI).toFixed(1));
  const fallAzimuthDeg =
    gradMag > 1e-4 ? Math.round(getLocalVectorAzimuthDeg(-gradX, -gradY, frame)) : 180;

  return {
    minRelM: Number(minE.toFixed(2)),
    maxRelM: Number(maxE.toFixed(2)),
    deltaM: Number(Math.max(0, maxE - minE).toFixed(2)),
    avgSlopePct,
    avgSlopeDeg,
    fallAzimuthDeg,
    controlPointCount: n,
  };
}

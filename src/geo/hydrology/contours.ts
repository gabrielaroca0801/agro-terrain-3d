/**
 * Motor de Curvas de Nivel con Marching Squares + Orientación Anti-Erosión (Bloque 6).
 * Implementación 100% en TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import { getLocalVectorAzimuthDeg, localToGps } from '../projection';
import type { GpsCoord, LocalFrame, Point2D } from '../types';
import type {
  ContourAnalysisResult,
  ContourIntervalM,
  ContourPoint,
  ContourPolyline,
  HydroElevationGrid,
  RowAlignmentStatus,
} from './types';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

interface RawSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/**
 * Interpola elevación relativa 1:1 en cualquier punto (x, y) de la grilla (bilineal)
 * para elevar con precisión las curvas de nivel sobre la malla 3D.
 */
function sampleGridScalar(
  grid: HydroElevationGrid,
  values: number[],
  x: number,
  y: number,
): number {
  const spanX = Math.max(1e-6, grid.maxX - grid.minX);
  const spanY = Math.max(1e-6, grid.maxY - grid.minY);
  const fx = Math.max(0, Math.min(1, (x - grid.minX) / spanX)) * (grid.cols - 1);
  const fy = Math.max(0, Math.min(1, (y - grid.minY) / spanY)) * (grid.rows - 1);

  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const v00 = values[r0 * grid.cols + c0] ?? 0;
  const v10 = values[r0 * grid.cols + c1] ?? 0;
  const v01 = values[r1 * grid.cols + c0] ?? 0;
  const v11 = values[r1 * grid.cols + c1] ?? 0;

  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}

/**
 * Interpola GPS (lat, lng) directamente sobre la grilla si no se provee `LocalFrame`.
 */
function sampleGridGps(
  grid: HydroElevationGrid,
  x: number,
  y: number,
  frame?: LocalFrame,
): GpsCoord {
  if (frame) {
    return localToGps({ x, y }, frame);
  }
  const spanX = Math.max(1e-6, grid.maxX - grid.minX);
  const spanY = Math.max(1e-6, grid.maxY - grid.minY);
  const fx = Math.max(0, Math.min(1, (x - grid.minX) / spanX)) * (grid.cols - 1);
  const fy = Math.max(0, Math.min(1, (y - grid.minY) / spanY)) * (grid.rows - 1);
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const g00 = grid.gpsCoords[r0 * grid.cols + c0] ?? { lat: 0, lng: 0 };
  const g10 = grid.gpsCoords[r0 * grid.cols + c1] ?? g00;
  const g01 = grid.gpsCoords[r1 * grid.cols + c0] ?? g00;
  const g11 = grid.gpsCoords[r1 * grid.cols + c1] ?? g00;

  const latTop = g00.lat + (g10.lat - g00.lat) * tx;
  const latBot = g01.lat + (g11.lat - g01.lat) * tx;
  const lngTop = g00.lng + (g10.lng - g00.lng) * tx;
  const lngBot = g01.lng + (g11.lng - g01.lng) * tx;

  return {
    lat: latTop + (latBot - latTop) * ty,
    lng: lngTop + (lngBot - lngTop) * ty,
  };
}

/**
 * Interpola la intersección lineal de un nivel `level` entre dos vértices con elevaciones `za` y `zb`.
 */
function interpEdge(
  ax: number,
  ay: number,
  za: number,
  bx: number,
  by: number,
  zb: number,
  level: number,
): Point2D {
  const denom = zb - za;
  const t = Math.abs(denom) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (level - za) / denom));
  return {
    x: ax + (bx - ax) * t,
    y: ay + (by - ay) * t,
  };
}

/**
 * Une segmentos sueltos de Marching Squares en polilíneas continuas.
 */
function stitchSegments(segments: RawSegment[]): { points: Point2D[]; isClosed: boolean }[] {
  if (segments.length === 0) return [];

  const quantKey = (x: number, y: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;

  // Mapa de adyacencia: clave de vértice -> índices de segmentos incidentes
  const adj = new Map<string, number[]>();
  const addAdj = (key: string, segIdx: number) => {
    const list = adj.get(key);
    if (list) list.push(segIdx);
    else adj.set(key, [segIdx]);
  };

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    addAdj(quantKey(s.ax, s.ay), i);
    addAdj(quantKey(s.bx, s.by), i);
  }

  const used = new Uint8Array(segments.length);
  const chains: { points: Point2D[]; isClosed: boolean }[] = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const s0 = segments[i];
    const pts: Point2D[] = [
      { x: s0.ax, y: s0.ay },
      { x: s0.bx, y: s0.by },
    ];

    // Extender hacia adelante
    let growing = true;
    while (growing) {
      growing = false;
      const tail = pts[pts.length - 1];
      const candidates = adj.get(quantKey(tail.x, tail.y));
      if (!candidates) break;
      for (const idx of candidates) {
        if (used[idx]) continue;
        used[idx] = 1;
        const seg = segments[idx];
        const da = Math.hypot(seg.ax - tail.x, seg.ay - tail.y);
        const db = Math.hypot(seg.bx - tail.x, seg.by - tail.y);
        const nextPt = da <= db ? { x: seg.bx, y: seg.by } : { x: seg.ax, y: seg.ay };
        pts.push(nextPt);
        growing = true;
        break;
      }
    }

    // Extender hacia atrás
    growing = true;
    while (growing) {
      growing = false;
      const head = pts[0];
      const candidates = adj.get(quantKey(head.x, head.y));
      if (!candidates) break;
      for (const idx of candidates) {
        if (used[idx]) continue;
        used[idx] = 1;
        const seg = segments[idx];
        const da = Math.hypot(seg.ax - head.x, seg.ay - head.y);
        const db = Math.hypot(seg.bx - head.x, seg.by - head.y);
        const prevPt = da <= db ? { x: seg.bx, y: seg.by } : { x: seg.ax, y: seg.ay };
        pts.unshift(prevPt);
        growing = true;
        break;
      }
    }

    const first = pts[0];
    const last = pts[pts.length - 1];
    const isClosed = pts.length >= 4 && Math.hypot(first.x - last.x, first.y - last.y) < 0.05;
    if (pts.length >= 2) {
      chains.push({ points: pts, isClosed });
    }
  }

  return chains;
}

/**
 * Suavizado Chaikin ligero (1 pasada) conservando extremos para curvas topográficas limpias.
 */
function smoothPolylineChaikin(points: Point2D[], isClosed: boolean): Point2D[] {
  if (points.length < 3) return points;
  const out: Point2D[] = [];
  if (!isClosed) {
    out.push(points[0]);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (i > 0) {
        out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      }
      if (i < points.length - 2) {
        out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
    }
    out.push(points[points.length - 1]);
    return out;
  }

  // Polilínea cerrada
  const n = points.length - 1;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
    out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }
  if (out.length > 0) out.push(out[0]);
  return out;
}

/**
 * Calcula pendiente media y vector dominante de caída del agua por ajuste de plano
 * por mínimos cuadrados sobre las celdas dentro del polígono.
 */
export function computeMeanSlopeFromGrid(
  grid: HydroElevationGrid,
  frame?: LocalFrame,
): {
  meanSlopeAngleDeg: number;
  meanSlopePct: number;
  dominantFallAzimuthDeg: number;
  downhillVectorLocal: Point2D;
  contourRowAngleDeg: number;
} {
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let count = 0;

  const samples: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < grid.elevations.length; i++) {
    if (!grid.inPlotMask[i]) continue;
    const coord = grid.localCoords[i];
    const z = grid.elevations[i];
    samples.push({ x: coord.x, y: coord.z, z });
    sumX += coord.x;
    sumY += coord.z;
    sumZ += z;
    count++;
  }

  // Fallback si la máscara está vacía
  if (count < 3) {
    samples.length = 0;
    sumX = 0;
    sumY = 0;
    sumZ = 0;
    for (let i = 0; i < grid.elevations.length; i++) {
      const coord = grid.localCoords[i];
      const z = grid.elevations[i];
      samples.push({ x: coord.x, y: coord.z, z });
      sumX += coord.x;
      sumY += coord.z;
      sumZ += z;
    }
    count = samples.length;
  }

  if (count < 3 || grid.isFlatTerrain) {
    return {
      meanSlopeAngleDeg: 0,
      meanSlopePct: 0,
      dominantFallAzimuthDeg: 180,
      downhillVectorLocal: { x: 0, y: 1 },
      contourRowAngleDeg: 0,
    };
  }

  const mx = sumX / count;
  const my = sumY / count;
  const mz = sumZ / count;

  let sXX = 0;
  let sYY = 0;
  let sXY = 0;
  let sXZ = 0;
  let sYZ = 0;
  for (const s of samples) {
    const dx = s.x - mx;
    const dy = s.y - my;
    const dz = s.z - mz;
    sXX += dx * dx;
    sYY += dy * dy;
    sXY += dx * dy;
    sXZ += dx * dz;
    sYZ += dy * dz;
  }

  const det = sXX * sYY - sXY * sXY;
  let gradX = 0;
  let gradY = 0;
  if (Math.abs(det) > 1e-9) {
    gradX = (sYY * sXZ - sXY * sYZ) / det;
    gradY = (sXX * sYZ - sXY * sXZ) / det;
  }

  const gradMag = Math.hypot(gradX, gradY);
  if (gradMag < 1e-4) {
    return {
      meanSlopeAngleDeg: 0,
      meanSlopePct: 0,
      dominantFallAzimuthDeg: 180,
      downhillVectorLocal: { x: 0, y: 1 },
      contourRowAngleDeg: 0,
    };
  }

  // Dirección cuesta abajo = (-gradX, -gradY)
  const downX = -gradX / gradMag;
  const downY = -gradY / gradMag;

  const meanSlopeAngleDeg = Number((Math.atan(gradMag) * RAD_TO_DEG).toFixed(1));
  const meanSlopePct = Number((gradMag * 100).toFixed(1));
  const dominantFallAzimuthDeg = frame
    ? Math.round(getLocalVectorAzimuthDeg(downX, downY, frame))
    : Math.round((((Math.atan2(downX, -downY) * RAD_TO_DEG) % 360) + 360) % 360);

  // Perpendicular a la caída del agua (curva de nivel) en [-90°, 90°]
  let contourDeg = Math.atan2(downX, -downY) * RAD_TO_DEG;
  while (contourDeg > 90) contourDeg -= 180;
  while (contourDeg < -90) contourDeg += 180;
  const contourRowAngleDeg = Math.round(contourDeg);

  return {
    meanSlopeAngleDeg,
    meanSlopePct,
    dominantFallAzimuthDeg,
    downhillVectorLocal: { x: downX, y: downY },
    contourRowAngleDeg,
  };
}

function formatContourLabel(elevationM: number, isAbsoluteMsnm: boolean, intervalM: number): string {
  const decimals = intervalM < 0.5 ? 2 : intervalM < 1 ? 1 : 0;
  const sign = !isAbsoluteMsnm && elevationM > 0.001 ? '+' : '';
  return `${sign}${elevationM.toFixed(decimals)}m`;
}

/**
 * Ejecuta Marching Squares sobre la grilla activa para generar curvas de nivel suaves
 * y calcular el ángulo anti-erosión perpendicular a la pendiente.
 */
export function generateContours(
  grid: HydroElevationGrid,
  intervalMeters: ContourIntervalM,
  frame?: LocalFrame,
): ContourAnalysisResult {
  const slopeStats = computeMeanSlopeFromGrid(grid, frame);

  if (grid.isFlatTerrain || grid.rows < 2 || grid.cols < 2) {
    return {
      intervalMeters,
      isFlatTerrain: true,
      isAbsoluteMsnm: grid.isAbsoluteMsnm,
      contours: [],
      ...slopeStats,
    };
  }

  const safeInterval = Math.max(0.1, intervalMeters);
  const startLevel = Math.ceil(grid.minElevation / safeInterval) * safeInterval;
  const endLevel = Math.floor(grid.maxElevation / safeInterval) * safeInterval;

  const levels: number[] = [];
  const rawCount = Math.floor((endLevel - startLevel) / safeInterval) + 1;
  // Limitar a máximo 60 niveles para garantizar fluidez 60 FPS en montañas muy empinadas
  const stride = rawCount > 60 ? Math.ceil(rawCount / 60) : 1;
  for (let i = 0; i < rawCount; i += stride) {
    const lv = Number((startLevel + i * safeInterval).toFixed(4));
    if (lv > grid.minElevation + 1e-4 && lv < grid.maxElevation - 1e-4) {
      levels.push(lv);
    }
  }

  const contours: ContourPolyline[] = [];
  const { rows, cols, elevations, localCoords, inPlotMask } = grid;
  const majorMultiple = safeInterval <= 0.25 ? 1.0 : safeInterval <= 0.5 ? 2.0 : safeInterval * 5;

  for (let lvIdx = 0; lvIdx < levels.length; lvIdx++) {
    const level = levels[lvIdx];
    const segments: RawSegment[] = [];

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const iTL = r * cols + c;
        const iTR = r * cols + (c + 1);
        const iBR = (r + 1) * cols + (c + 1);
        const iBL = (r + 1) * cols + c;

        // Omitir celdas totalmente fuera del lote para un plano más limpio
        if (!inPlotMask[iTL] && !inPlotMask[iTR] && !inPlotMask[iBR] && !inPlotMask[iBL]) {
          continue;
        }

        const zTL = elevations[iTL];
        const zTR = elevations[iTR];
        const zBR = elevations[iBR];
        const zBL = elevations[iBL];

        const bitTL = zTL >= level ? 8 : 0;
        const bitTR = zTR >= level ? 4 : 0;
        const bitBR = zBR >= level ? 2 : 0;
        const bitBL = zBL >= level ? 1 : 0;
        const code = bitTL | bitTR | bitBR | bitBL;

        if (code === 0 || code === 15) continue;

        const pTL = localCoords[iTL];
        const pTR = localCoords[iTR];
        const pBR = localCoords[iBR];
        const pBL = localCoords[iBL];

        // Bordes: 0=Top(TL-TR), 1=Right(TR-BR), 2=Bottom(BL-BR), 3=Left(TL-BL)
        const edgePt = (edge: 0 | 1 | 2 | 3): Point2D => {
          if (edge === 0) return interpEdge(pTL.x, pTL.z, zTL, pTR.x, pTR.z, zTR, level);
          if (edge === 1) return interpEdge(pTR.x, pTR.z, zTR, pBR.x, pBR.z, zBR, level);
          if (edge === 2) return interpEdge(pBL.x, pBL.z, zBL, pBR.x, pBR.z, zBR, level);
          return interpEdge(pTL.x, pTL.z, zTL, pBL.x, pBL.z, zBL, level);
        };

        const pushPair = (eA: 0 | 1 | 2 | 3, eB: 0 | 1 | 2 | 3) => {
          const a = edgePt(eA);
          const b = edgePt(eB);
          if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-4) {
            segments.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y });
          }
        };

        // Tabla Marching Squares estándar + desambiguación de silla (casos 5 y 10)
        switch (code) {
          case 1:
          case 14:
            pushPair(3, 2);
            break;
          case 2:
          case 13:
            pushPair(2, 1);
            break;
          case 3:
          case 12:
            pushPair(3, 1);
            break;
          case 4:
          case 11:
            pushPair(0, 1);
            break;
          case 5: {
            const centerAvg = (zTL + zTR + zBR + zBL) * 0.25;
            if (centerAvg >= level) {
              pushPair(3, 0);
              pushPair(2, 1);
            } else {
              pushPair(3, 2);
              pushPair(0, 1);
            }
            break;
          }
          case 6:
          case 9:
            pushPair(0, 2);
            break;
          case 7:
          case 8:
            pushPair(3, 0);
            break;
          case 10: {
            const centerAvg = (zTL + zTR + zBR + zBL) * 0.25;
            if (centerAvg >= level) {
              pushPair(3, 2);
              pushPair(0, 1);
            } else {
              pushPair(3, 0);
              pushPair(2, 1);
            }
            break;
          }
        }
      }
    }

    const chains = stitchSegments(segments);
    const isMajor = Math.abs(level / majorMultiple - Math.round(level / majorMultiple)) < 1e-3;
    const label = formatContourLabel(level, grid.isAbsoluteMsnm, safeInterval);

    chains.forEach((chain, cIdx) => {
      const smoothed = smoothPolylineChaikin(chain.points, chain.isClosed);
      if (smoothed.length < 2) return;

      // Descartar trazos diminutos de ruido en esquinas
      let totalLen = 0;
      for (let k = 1; k < smoothed.length; k++) {
        totalLen += Math.hypot(smoothed[k].x - smoothed[k - 1].x, smoothed[k].y - smoothed[k - 1].y);
      }
      if (totalLen < 0.6) return;

      const contourPts: ContourPoint[] = smoothed.map((p) => ({
        x: p.x,
        y: p.y,
        z: p.y,
        relativeY: sampleGridScalar(grid, grid.relativeElevations, p.x, p.y),
        gps: sampleGridGps(grid, p.x, p.y, frame),
      }));

      const midIdx = Math.floor(contourPts.length * 0.5);
      const prevPt = contourPts[Math.max(0, midIdx - 1)];
      const nextPt = contourPts[Math.min(contourPts.length - 1, midIdx + 1)];
      let angleDeg = Math.atan2(nextPt.y - prevPt.y, nextPt.x - prevPt.x) * RAD_TO_DEG;
      if (angleDeg > 90) angleDeg -= 180;
      if (angleDeg < -90) angleDeg += 180;

      contours.push({
        id: `ctr-${lvIdx}-${cIdx}`,
        elevationM: level,
        label,
        isMajor,
        isClosed: chain.isClosed,
        points: contourPts,
        labelPoint: contourPts[midIdx],
        labelAngleDeg: Number(angleDeg.toFixed(1)),
      });
    });
  }

  return {
    intervalMeters,
    isFlatTerrain: false,
    isAbsoluteMsnm: grid.isAbsoluteMsnm,
    contours,
    ...slopeStats,
  };
}

/**
 * Evalúa si la orientación actual de los surcos va a favor de la pendiente (riesgo de erosión)
 * o atravesada siguiendo las curvas de nivel (conservación de suelo).
 */
export function evaluateRowContourAlignment(
  rowAngleDeg: number,
  contourResult: ContourAnalysisResult,
): RowAlignmentStatus {
  const recommended = contourResult.contourRowAngleDeg;
  if (contourResult.isFlatTerrain || contourResult.meanSlopeAngleDeg < 3) {
    return {
      isAligned: true,
      severity: 'ok',
      angleDiffToContourDeg: 0,
      recommendedContourRowAngleDeg: recommended,
      label: 'Pendiente mínima',
      detail: 'Terreno prácticamente plano (< 3°): sin riesgo significativo de erosión por orientación.',
    };
  }

  const rowRad = rowAngleDeg * DEG_TO_RAD;
  const rowUx = Math.cos(rowRad);
  const rowUy = Math.sin(rowRad);
  const down = contourResult.downhillVectorLocal;
  const dot = Math.min(1, Math.abs(rowUx * down.x + rowUy * down.y));
  const angleToFallDeg = Math.acos(dot) * RAD_TO_DEG; // 90° = paralelo a curva de nivel, 0° = a favor pendiente
  const angleDiffToContourDeg = Math.round(Math.abs(90 - angleToFallDeg));

  if (angleToFallDeg < 35) {
    return {
      isAligned: false,
      severity: 'danger',
      angleDiffToContourDeg,
      recommendedContourRowAngleDeg: recommended,
      label: 'Surcos a favor de pendiente',
      detail: `Riesgo alto de erosión (${angleToFallDeg.toFixed(0)}° vs caída del agua). Alinea a ${recommended}° para cortar la escorrentía.`,
    };
  }

  if (angleToFallDeg < 60) {
    return {
      isAligned: false,
      severity: 'warning',
      angleDiffToContourDeg,
      recommendedContourRowAngleDeg: recommended,
      label: 'Surcos diagonales a pendiente',
      detail: `Desviación de ${angleDiffToContourDeg}° respecto a la curva de nivel. Recomendado: ${recommended}°.`,
    };
  }

  return {
    isAligned: true,
    severity: 'ok',
    angleDiffToContourDeg,
    recommendedContourRowAngleDeg: recommended,
    label: 'Atravesados a la pendiente ✓',
    detail: `Orientación conservacionista (${angleToFallDeg.toFixed(0)}° respecto a caída del agua).`,
  };
}

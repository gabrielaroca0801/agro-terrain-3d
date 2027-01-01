import { getLocalVectorAzimuthDeg, gpsToLocal, localToGps } from './projection';
import { computeTurfAreaM2, detectPolygonKinks } from './turfEngine';
import type {
  BoundingBox2D,
  DiagonalMetrics,
  EdgeMetrics,
  LocalFrame,
  Point2D,
  PolygonMetrics,
  TriangulationInput,
  TriangulationResult,
  VertexAngleMetrics,
} from './types';

const TWO_PI = Math.PI * 2;
const RAD_TO_DEG = 180 / Math.PI;

export function distance2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Área con signo (fórmula del cordón / Shoelace).
 * En coordenadas con eje +Y hacia abajo, un polígono en sentido horario visual
 * tiene área con signo positiva.
 */
export function polygonSignedArea(points: Point2D[]): number {
  const n = points.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonArea(points: Point2D[]): number {
  return Math.abs(polygonSignedArea(points));
}

export function polygonPerimeter(points: Point2D[]): number {
  const n = points.length;
  if (n < 2) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += distance2D(points[i], points[(i + 1) % n]);
  }
  return total;
}

/**
 * Centroide geométrico real del polígono (área ponderada), con respaldo al promedio
 * de vértices si el polígono es degenerado.
 */
export function polygonCentroid(points: Point2D[]): Point2D {
  const n = points.length;
  if (n === 0) return { x: 0, y: 0 };
  const signedArea = polygonSignedArea(points);
  if (Math.abs(signedArea) < 1e-9) {
    const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / n, y: sum.y / n };
  }

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  const factor = 1 / (6 * signedArea);
  return { x: cx * factor, y: cy * factor };
}

function segmentsProperlyIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const orient = (p: Point2D, q: Point2D, r: Point2D) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);

  return o1 * o2 < -1e-9 && o3 * o4 < -1e-9;
}

export function isPolygonSelfIntersecting(points: Point2D[]): boolean {
  const n = points.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      // Saltar aristas adyacentes (incluyendo cierre último -> primero)
      if (i === 0 && j === n - 1) continue;
      const c = points[j];
      const d = points[(j + 1) % n];
      if (segmentsProperlyIntersect(a, b, c, d)) {
        return true;
      }
    }
  }
  return false;
}

export function computeBoundingBox(points: Point2D[]): BoundingBox2D {
  if (points.length === 0) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function normalizePositiveRad(rad: number): number {
  return ((rad % TWO_PI) + TWO_PI) % TWO_PI;
}

/**
 * Calcula las métricas completas de un polígono cerrado (lados, ángulos internos,
 * diagonales, área, perímetro, centroide y validez topológica).
 */
export function computePolygonMetrics(
  points: Point2D[],
  ids: string[],
  frame: LocalFrame,
): PolygonMetrics {
  const n = points.length;
  const signedArea = polygonSignedArea(points);
  const gpsCoords = points.map((p) => localToGps(p, frame));
  const kinkCheck = detectPolygonKinks(gpsCoords);
  const isSelfIntersecting = kinkCheck.hasKinks || isPolygonSelfIntersecting(points);
  const kinkPointsLocal = kinkCheck.kinkPoints.map((g) => gpsToLocal(g, frame));
  // Área geodésica real mediante turf.area (respaldo Shoelace si hay auto-intersección)
  const turfArea = computeTurfAreaM2(gpsCoords);
  const areaM2 = !isSelfIntersecting && turfArea > 0 ? turfArea : Math.abs(signedArea);
  const perimeterM = polygonPerimeter(points);
  const centroid = polygonCentroid(points);
  const bounds = computeBoundingBox(points);

  const edges: EdgeMetrics[] = [];
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    edges.push({
      index: i,
      fromId: ids[i] ?? `P${i + 1}`,
      toId: ids[(i + 1) % n] ?? `P${((i + 1) % n) + 1}`,
      length: Math.hypot(dx, dy),
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
      angleRad: Math.atan2(dy, dx),
      azimuthDeg: getLocalVectorAzimuthDeg(dx, dy, frame),
    });
  }

  // En coordenadas Y-abajo: signedArea >= 0 significa orientación horaria visual.
  const isClockwise = signedArea >= 0;
  const angles: VertexAngleMetrics[] = [];
  let isConvex = !isSelfIntersecting;
  let angleSumDeg = 0;

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const aPrev = Math.atan2(prev.y - curr.y, prev.x - curr.x);
    const aNext = Math.atan2(next.y - curr.y, next.x - curr.x);

    const startAngleRad = isClockwise ? aNext : aPrev;
    const endAngleRad = isClockwise ? aPrev : aNext;
    const sweepRad = normalizePositiveRad(endAngleRad - startAngleRad);
    const angleDeg = sweepRad * RAD_TO_DEG;

    if (angleDeg >= 180 - 1e-6) {
      isConvex = false;
    }
    angleSumDeg += angleDeg;

    const bisectorRad = startAngleRad + sweepRad * 0.5;
    angles.push({
      vertexId: ids[i] ?? `P${i + 1}`,
      angleDeg,
      startAngleRad,
      sweepRad,
      bisectorUnit: {
        x: Math.cos(bisectorRad),
        y: Math.sin(bisectorRad),
      },
    });
  }

  const diagonals: DiagonalMetrics[] = [];
  if (n === 4) {
    const d13Len = distance2D(points[0], points[2]);
    const d24Len = distance2D(points[1], points[3]);
    diagonals.push(
      {
        id: `${ids[0]}-${ids[2]}`,
        fromIndex: 0,
        toIndex: 2,
        fromId: ids[0],
        toId: ids[2],
        length: d13Len,
        midpoint: {
          x: (points[0].x + points[2].x) * 0.5,
          y: (points[0].y + points[2].y) * 0.5,
        },
      },
      {
        id: `${ids[1]}-${ids[3]}`,
        fromIndex: 1,
        toIndex: 3,
        fromId: ids[1],
        toId: ids[3],
        length: d24Len,
        midpoint: {
          x: (points[1].x + points[3].x) * 0.5,
          y: (points[1].y + points[3].y) * 0.5,
        },
      },
    );
  }

  return {
    areaM2,
    areaHa: areaM2 / 10000,
    signedArea,
    perimeterM,
    centroid,
    edges,
    angles,
    diagonals,
    isConvex,
    isSelfIntersecting,
    kinkPointsLocal,
    angleSumDeg,
    bounds,
  };
}

/**
 * Ajusta la longitud de una arista moviendo el vértice destino a lo largo de la dirección actual
 * de la arista. Para la arista de cierre (último -> P1), se mantiene anclado P1 en (0, 0)
 * y se mueve el último vértice (P4).
 */
export function adjustEdgeLength(
  points: Point2D[],
  edgeIndex: number,
  targetLength: number,
): Point2D[] {
  if (targetLength <= 0.1 || edgeIndex < 0 || edgeIndex >= points.length) {
    return points;
  }

  const nextPoints = points.map((p) => ({ ...p }));
  const n = points.length;
  const isClosingEdge = edgeIndex === n - 1;

  const anchorIdx = isClosingEdge ? 0 : edgeIndex;
  const movableIdx = isClosingEdge ? n - 1 : (edgeIndex + 1) % n;

  const anchor = points[anchorIdx];
  const movable = points[movableIdx];
  const dx = movable.x - anchor.x;
  const dy = movable.y - anchor.y;
  const currentLen = Math.hypot(dx, dy);

  if (currentLen < 1e-6) {
    nextPoints[movableIdx] = { x: anchor.x + targetLength, y: anchor.y };
    return nextPoints;
  }

  const scale = targetLength / currentLen;
  nextPoints[movableIdx] = {
    x: anchor.x + dx * scale,
    y: anchor.y + dy * scale,
  };
  return nextPoints;
}

/**
 * Reconstruye un cuadrilátero exacto en el plano local usando medidas de cinta métrica / decámetro:
 * los 4 lados (P1-P2, P2-P3, P3-P4, P4-P1) y una diagonal (P1-P3 o P2-P4) mediante Ley de Cosenos.
 * Ancla P1 en (0, 0) y P2 en (s12, 0).
 */
export function reconstructQuadFromSidesAndDiagonal(
  input: TriangulationInput,
): TriangulationResult {
  const { s12, s23, s34, s41 } = input;
  const diagChoice = input.diagonal ?? 'P1-P3';
  const diagLen = input.diagonalLength ?? input.d13 ?? 0;

  const vals = [s12, s23, s34, s41, diagLen];
  if (vals.some((v) => !Number.isFinite(v) || v <= 0.1)) {
    return { ok: false, error: 'Todas las distancias deben ser mayores a 0.10 m.' };
  }

  const p1: Point2D = { x: 0, y: 0 };
  const p2: Point2D = { x: s12, y: 0 };

  if (diagChoice === 'P2-P4') {
    // Triángulo P1-P2-P4
    if (s12 + s41 <= diagLen || s12 + diagLen <= s41 || s41 + diagLen <= s12) {
      return {
        ok: false,
        error: 'El triángulo P1-P2-P4 no cierra: revisa P1-P2, P4-P1 y la diagonal P2-P4.',
      };
    }
    // Triángulo P2-P3-P4
    if (diagLen + s23 <= s34 || diagLen + s34 <= s23 || s23 + s34 <= diagLen) {
      return {
        ok: false,
        error: 'El triángulo P2-P3-P4 no cierra: revisa P2-P3, P3-P4 y la diagonal P2-P4.',
      };
    }

    const x4 = (s12 * s12 + s41 * s41 - diagLen * diagLen) / (2 * s12);
    const y4Sq = s41 * s41 - x4 * x4;
    if (y4Sq <= 1e-6) {
      return { ok: false, error: 'El triángulo P1-P2-P4 es colineal.' };
    }
    const p4: Point2D = { x: x4, y: Math.sqrt(y4Sq) };

    // Vector unitario a lo largo de la diagonal P2 -> P4
    const ux = (p4.x - p2.x) / diagLen;
    const uy = (p4.y - p2.y) / diagLen;
    // Perpendicular hacia el lado de P3 (opuesto a P1 en coords Y-abajo): (uy, -ux)
    const vx = uy;
    const vy = -ux;

    const along = (diagLen * diagLen + s23 * s23 - s34 * s34) / (2 * diagLen);
    const perpSq = s23 * s23 - along * along;
    if (perpSq <= 1e-6) {
      return { ok: false, error: 'El triángulo P2-P3-P4 es colineal.' };
    }
    const perp = Math.sqrt(perpSq);
    const p3: Point2D = {
      x: p2.x + along * ux + perp * vx,
      y: p2.y + along * uy + perp * vy,
    };

    return { ok: true, points: [p1, p2, p3, p4] };
  }

  // Caso por defecto: diagonal P1-P3
  if (s12 + s23 <= diagLen || s12 + diagLen <= s23 || s23 + diagLen <= s12) {
    return {
      ok: false,
      error: 'El triángulo P1-P2-P3 no cierra: revisa P1-P2, P2-P3 y la diagonal P1-P3.',
    };
  }
  if (diagLen + s34 <= s41 || diagLen + s41 <= s34 || s34 + s41 <= diagLen) {
    return {
      ok: false,
      error: 'El triángulo P1-P3-P4 no cierra: revisa P3-P4, P4-P1 y la diagonal P1-P3.',
    };
  }

  const x3 = (s12 * s12 + diagLen * diagLen - s23 * s23) / (2 * s12);
  const y3Sq = diagLen * diagLen - x3 * x3;
  if (y3Sq <= 1e-6) {
    return { ok: false, error: 'El triángulo P1-P2-P3 es colineal.' };
  }
  const p3: Point2D = { x: x3, y: Math.sqrt(y3Sq) };

  const ux = p3.x / diagLen;
  const uy = p3.y / diagLen;
  const vx = -uy;
  const vy = ux;

  const along = (diagLen * diagLen + s41 * s41 - s34 * s34) / (2 * diagLen);
  const perpSq = s41 * s41 - along * along;
  if (perpSq <= 1e-6) {
    return { ok: false, error: 'El triángulo P1-P3-P4 es colineal.' };
  }
  const perp = Math.sqrt(perpSq);
  const p4: Point2D = {
    x: along * ux + perp * vx,
    y: along * uy + perp * vy,
  };

  return { ok: true, points: [p1, p2, p3, p4] };
}

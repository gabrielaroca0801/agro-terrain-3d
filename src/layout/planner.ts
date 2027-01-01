import {
  computeTurfNegativeBuffer,
  distance2D,
  isLocalPointInTurfPolygon,
  localToGps,
  polygonArea,
  polygonSignedArea,
  type LocalFrame,
  type Point2D,
  type TerrainObstacle,
  type TurfPolyFeature,
} from '../geo';
import type {
  CropSpecies,
  OverlapPair,
  OverlapSeverity,
  PlantNode,
  PlantOverrideMap,
  PlantingConfig,
  PlantingLayoutResult,
  PlantingPattern,
  PlantingRowLine,
  ResolvedLayoutParams,
} from './types';

export const OVERLAP_WARNING_THRESHOLD_M = 2.3;
export const OVERLAP_DANGER_THRESHOLD_M = 2.0;
export const DEFAULT_CANOPY_RADIUS_M = 1.2;
export const DEFAULT_BORDER_MARGIN_M = 1.2;

export const DEFAULT_PLANTING_CONFIG: PlantingConfig = {
  cropProfileId: 'maracuya',
  cropName: 'Maracuyá',
  codePrefix: 'M',
  supportSystem: 'trellis',
  plantHeightM: 2.1,
  overlapThresholdM: OVERLAP_WARNING_THRESHOLD_M,
  cropColorHex: '#228b3b',
  fruitColorHex: '#facc15',
  preset: 'target_35_40',
  plantSpacingM: 2.55,
  rowSpacingM: 2.25,
  pattern: 'staggered',
  rowAngleDeg: 0,
  borderMarginM: DEFAULT_BORDER_MARGIN_M,
  cropZoneMode: 'maracuya_only',
  maracuyaRowRatio: 0.5,
  canopyRadiusM: DEFAULT_CANOPY_RADIUS_M,
};

/**
 * Comprueba si un punto está dentro o sobre el borde de un polígono (ray-casting).
 */
export function isPointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
  const n = polygon.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-15) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Distancia euclidiana mínima desde un punto `p` hasta el segmento `a -> b`.
 */
export function distancePointToSegment(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/**
 * Distancia mínima de un punto hacia cualquiera de los bordes del polígono.
 */
export function distancePointToPolygonBoundary(point: Point2D, polygon: Point2D[]): number {
  const n = polygon.length;
  if (n < 2) return Infinity;
  let minD = Infinity;
  for (let i = 0; i < n; i++) {
    const d = distancePointToSegment(point, polygon[i], polygon[(i + 1) % n]);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Comprueba si un punto está dentro de la zona efectiva de siembra
 * (adentro del polígono y al menos a `marginM` metros de cada borde).
 */
export function isInsidePlantableZone(
  point: Point2D,
  polygon: Point2D[],
  marginM: number,
): boolean {
  if (!isPointInPolygon(point, polygon)) return false;
  if (marginM <= 0) return true;
  return distancePointToPolygonBoundary(point, polygon) >= marginM - 1e-5;
}

/**
 * Calcula el polígono interior recortado a una distancia `marginM` hacia adentro
 * mediante recorte por semiplanos (Sutherland-Hodgman). Funciona con exactitud para
 * polígonos convexos y devuelve [] si el retiro consume todo el polígono.
 */
export function computeInsetPolygon(polygon: Point2D[], marginM: number): Point2D[] {
  const n = polygon.length;
  if (n < 3) return [];
  if (marginM <= 1e-5) return polygon.map((p) => ({ ...p }));

  const signedArea = polygonSignedArea(polygon);
  if (Math.abs(signedArea) < 1e-6) return [];
  const isClockwiseYDown = signedArea > 0;

  let clipped = polygon.map((p) => ({ ...p }));

  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;

    // Normal unitaria apuntando hacia el interior del polígono (en coords Y-abajo)
    // En sentido horario visual (signedArea > 0), la normal interior es (-dy/len, dx/len)
    const nx = isClockwiseYDown ? -dy / len : dy / len;
    const ny = isClockwiseYDown ? dx / len : -dx / len;

    // Semiplano desplazado hacia adentro: (P - A) · n >= marginM
    const evalSigned = (p: Point2D) => (p.x - a.x) * nx + (p.y - a.y) * ny - marginM;

    const output: Point2D[] = [];
    for (let j = 0; j < clipped.length; j++) {
      const curr = clipped[j];
      const prev = clipped[(j - 1 + clipped.length) % clipped.length];
      const dCurr = evalSigned(curr);
      const dPrev = evalSigned(prev);
      const currIn = dCurr >= -1e-7;
      const prevIn = dPrev >= -1e-7;

      if (currIn !== prevIn) {
        const denom = dPrev - dCurr;
        if (Math.abs(denom) > 1e-12) {
          const t = dPrev / denom;
          output.push({
            x: prev.x + t * (curr.x - prev.x),
            y: prev.y + t * (curr.y - prev.y),
          });
        }
      }
      if (currIn) {
        output.push(curr);
      }
    }

    clipped = output;
    if (clipped.length < 3) return [];
  }

  return clipped;
}

interface RawSlot {
  rowIndex: number;
  colIndex: number;
  pos: Point2D;
}

function isBlockedByObstacle(point: Point2D, obstacles: TerrainObstacle[]): boolean {
  for (const obs of obstacles) {
    if (distance2D(point, obs.pos) < obs.radiusM) {
      return true;
    }
  }
  return false;
}

/**
 * Genera una malla de puntos candidatos dentro de la zona efectiva del polígono,
 * filtrando con `turf.booleanPointInPolygon` sobre el `turf.buffer` negativo cuando se dispone de `frame`,
 * o con el test geométrico local como respaldo. Soporta polígonos de N vértices en forma de "L" o "U".
 */
function generateCandidateSlots(
  polygon: Point2D[],
  plantSpacingM: number,
  rowSpacingM: number,
  pattern: PlantingPattern,
  rowAngleDeg: number,
  borderMarginM: number,
  obstacles: TerrainObstacle[] = [],
  turfContext?: { frame: LocalFrame; bufferedFeature: TurfPolyFeature | null },
): { slots: RawSlot[]; excludedByObstaclesCount: number } {
  if (polygon.length < 3 || plantSpacingM < 0.5 || rowSpacingM < 0.5) {
    return { slots: [], excludedByObstaclesCount: 0 };
  }
  if (turfContext && !turfContext.bufferedFeature) {
    return { slots: [], excludedByObstaclesCount: 0 };
  }

  const rad = (rowAngleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -uy;
  const vy = ux;

  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const p of polygon) {
    const u = p.x * ux + p.y * uy;
    const v = p.x * vx + p.y * vy;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }

  const toWorld = (u: number, v: number): Point2D => ({
    x: u * ux + v * vx,
    y: u * uy + v * vy,
  });

  const isValidPlantPoint = (pt: Point2D): boolean => {
    // Filtro rápido por polígono exterior local antes de consultar Turf
    if (!isPointInPolygon(pt, polygon)) return false;
    if (turfContext?.bufferedFeature) {
      return isLocalPointInTurfPolygon(pt, turfContext.frame, turfContext.bufferedFeature);
    }
    return borderMarginM <= 0 || distancePointToPolygonBoundary(pt, polygon) >= borderMarginM - 1e-5;
  };

  // En parcelas enormes (> 800 m²) usar menos fases (2x2) para mantener cálculo instantáneo
  const approxArea = polygonArea(polygon);
  const phaseSteps = approxArea > 5000 ? 2 : approxArea > 1200 ? 3 : 5;
  let bestSlots: RawSlot[] = [];
  let bestExcluded = 0;
  let bestScore = -Infinity;

  for (let pu = 0; pu < phaseSteps; pu++) {
    for (let pv = 0; pv < phaseSteps; pv++) {
      const uPhase = (pu / phaseSteps) * plantSpacingM;
      const vPhase = (pv / phaseSteps) * rowSpacingM;

      const uStart = uMin + uPhase;
      const vStart = vMin + vPhase;
      const rowsMap = new Map<number, { col: number; pos: Point2D }[]>();
      let excludedCount = 0;

      let rowCounter = 0;
      for (let v = vStart; v <= vMax + 1e-6; v += rowSpacingM) {
        const staggerOffset =
          pattern === 'staggered' && rowCounter % 2 === 1 ? plantSpacingM * 0.5 : 0;
        let colCounter = 0;
        for (
          let u = uStart - plantSpacingM + staggerOffset;
          u <= uMax + 1e-6;
          u += plantSpacingM
        ) {
          const pt = toWorld(u, v);
          if (isValidPlantPoint(pt)) {
            if (obstacles.length > 0 && isBlockedByObstacle(pt, obstacles)) {
              excludedCount++;
            } else {
              let rowArr = rowsMap.get(rowCounter);
              if (!rowArr) {
                rowArr = [];
                rowsMap.set(rowCounter, rowArr);
              }
              rowArr.push({ col: colCounter, pos: pt });
            }
          }
          colCounter++;
        }
        rowCounter++;
      }

      const orderedRowKeys = Array.from(rowsMap.keys()).sort((a, b) => a - b);
      const slots: RawSlot[] = [];
      let marginSum = 0;

      orderedRowKeys.forEach((rk, normalizedRow) => {
        const items = rowsMap.get(rk)!;
        items.forEach((item, normalizedCol) => {
          slots.push({
            rowIndex: normalizedRow,
            colIndex: normalizedCol,
            pos: item.pos,
          });
          marginSum += distancePointToPolygonBoundary(item.pos, polygon);
        });
      });

      const avgMargin = slots.length > 0 ? marginSum / slots.length : 0;
      const score = slots.length * 1000 + avgMargin;
      if (score > bestScore) {
        bestScore = score;
        bestSlots = slots;
        bestExcluded = excludedCount;
      }
    }
  }

  return { slots: bestSlots, excludedByObstaclesCount: bestExcluded };
}

/**
 * Índice espacial 2D en rejilla para consultas O(1) amortizadas de vecinos (soporta >10.000 plantas).
 */
class SpatialHashGrid<T extends { pos: Point2D }> {
  private readonly cellSize: number;
  private readonly cells = new Map<string, T[]>();

  constructor(cellSize: number) {
    this.cellSize = Math.max(0.5, cellSize);
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  insert(item: T): void {
    const cx = Math.floor(item.pos.x / this.cellSize);
    const cy = Math.floor(item.pos.y / this.cellSize);
    const k = this.key(cx, cy);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = [];
      this.cells.set(k, bucket);
    }
    bucket.push(item);
  }

  queryRadius(point: Point2D, radius: number): T[] {
    const cx = Math.floor(point.x / this.cellSize);
    const cy = Math.floor(point.y / this.cellSize);
    const span = Math.ceil(radius / this.cellSize);
    const result: T[] = [];
    for (let dx = -span; dx <= span; dx++) {
      for (let dy = -span; dy <= span; dy++) {
        const bucket = this.cells.get(this.key(cx + dx, cy + dy));
        if (bucket) {
          for (let i = 0; i < bucket.length; i++) {
            result.push(bucket[i]);
          }
        }
      }
    }
    return result;
  }
}

/**
 * Calcula la distancia mínima entre pares en una lista de posiciones usando hash espacial O(N).
 */
function computeMinPairDistance(points: Point2D[], approxSpacingM: number): number {
  if (points.length < 2) return 0;
  const searchR = Math.max(approxSpacingM * 1.5, 3.0);
  const grid = new SpatialHashGrid<{ idx: number; pos: Point2D }>(searchR);
  for (let i = 0; i < points.length; i++) {
    grid.insert({ idx: i, pos: points[i] });
  }

  let minD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const neighbors = grid.queryRadius(p, searchR);
    for (let k = 0; k < neighbors.length; k++) {
      const nb = neighbors[k];
      if (nb.idx <= i) continue;
      const d = distance2D(p, nb.pos);
      if (d < minD) minD = d;
    }
  }
  return minD === Infinity ? 0 : minD;
}

/**
 * Resuelve automáticamente el preset "Meta 35–40 plantas":
 * explora separaciones entre 2.40 m y 2.70 m (cuadrícula y tresbolillo/triángulo)
 * para ubicar entre 35 y 40 plántulas maximizando la distancia mínima real entre vecinos.
 */
export function solveTargetPlantCountPreset(
  polygon: Point2D[],
  borderMarginM: number,
  rowAngleDeg: number,
  targetMin = 35,
  targetMax = 40,
  obstacles: TerrainObstacle[] = [],
  turfContext?: { frame: LocalFrame; bufferedFeature: TurfPolyFeature | null },
): ResolvedLayoutParams {
  interface Candidate {
    plantSpacingM: number;
    rowSpacingM: number;
    pattern: PlantingPattern;
    count: number;
    minNeighborDistM: number;
  }

  const candidates: Candidate[] = [];
  const spacings: number[] = [];
  for (let s = 2.7; s >= 2.399; s -= 0.05) {
    spacings.push(Number(s.toFixed(2)));
  }

  for (const s of spacings) {
    const gridSlots = generateCandidateSlots(
      polygon,
      s,
      s,
      'grid',
      rowAngleDeg,
      borderMarginM,
      obstacles,
      turfContext,
    ).slots;
    candidates.push({
      plantSpacingM: s,
      rowSpacingM: s,
      pattern: 'grid',
      count: gridSlots.length,
      minNeighborDistM: computeMinPairDistance(
        gridSlots.map((sl) => sl.pos),
        s,
      ),
    });

    const triRow = Number((s * 0.866).toFixed(2));
    const triSlots = generateCandidateSlots(
      polygon,
      s,
      triRow,
      'staggered',
      rowAngleDeg,
      borderMarginM,
      obstacles,
      turfContext,
    ).slots;
    candidates.push({
      plantSpacingM: s,
      rowSpacingM: triRow,
      pattern: 'staggered',
      count: triSlots.length,
      minNeighborDistM: computeMinPairDistance(
        triSlots.map((sl) => sl.pos),
        s,
      ),
    });

    const stagEqSlots = generateCandidateSlots(
      polygon,
      s,
      s,
      'staggered',
      rowAngleDeg,
      borderMarginM,
      obstacles,
      turfContext,
    ).slots;
    candidates.push({
      plantSpacingM: s,
      rowSpacingM: s,
      pattern: 'staggered',
      count: stagEqSlots.length,
      minNeighborDistM: computeMinPairDistance(
        stagEqSlots.map((sl) => sl.pos),
        s,
      ),
    });
  }

  const inRange = candidates.filter((c) => c.count >= targetMin && c.count <= targetMax);
  const idealMid = (targetMin + targetMax) * 0.5;

  if (inRange.length > 0) {
    // Preferir mayor separación mínima entre plantas (menos riesgo de hongos) y luego más cerca del centro de 35-40
    inRange.sort((a, b) => {
      const distDiff = b.minNeighborDistM - a.minNeighborDistM;
      if (Math.abs(distDiff) > 0.02) return distDiff;
      return Math.abs(a.count - idealMid) - Math.abs(b.count - idealMid);
    });
    const best = inRange[0];
    return {
      plantSpacingM: best.plantSpacingM,
      rowSpacingM: best.rowSpacingM,
      pattern: best.pattern,
      rowAngleDeg,
      borderMarginM,
    };
  }

  // Si el lote fue redimensionado drásticamente y ningún valor en 2.4–2.7m cae en 35–40,
  // devolver el más cercano a la meta dentro del rango permitido.
  candidates.sort((a, b) => {
    const diffA = Math.abs(a.count - idealMid);
    const diffB = Math.abs(b.count - idealMid);
    if (diffA !== diffB) return diffA - diffB;
    return b.minNeighborDistM - a.minNeighborDistM;
  });

  const fallback = candidates[0];
  return {
    plantSpacingM: fallback?.plantSpacingM ?? 2.55,
    rowSpacingM: fallback?.rowSpacingM ?? 2.25,
    pattern: fallback?.pattern ?? 'staggered',
    rowAngleDeg,
    borderMarginM,
  };
}

function resolveParamsForConfig(
  polygon: Point2D[],
  config: PlantingConfig,
  obstacles: TerrainObstacle[] = [],
  turfContext?: { frame: LocalFrame; bufferedFeature: TurfPolyFeature | null },
): ResolvedLayoutParams {
  if (config.preset === 'optimal_3x3') {
    return {
      plantSpacingM: 3.0,
      rowSpacingM: 3.0,
      pattern: 'grid',
      rowAngleDeg: config.rowAngleDeg,
      borderMarginM: config.borderMarginM,
    };
  }

  if (config.preset === 'target_35_40') {
    return solveTargetPlantCountPreset(
      polygon,
      config.borderMarginM,
      config.rowAngleDeg,
      35,
      40,
      obstacles,
      turfContext,
    );
  }

  return {
    plantSpacingM: config.plantSpacingM,
    rowSpacingM: config.rowSpacingM,
    pattern: config.pattern,
    rowAngleDeg: config.rowAngleDeg,
    borderMarginM: config.borderMarginM,
  };
}

function getSpeciesForRow(
  rowIndex: number,
  totalRows: number,
  mode: PlantingConfig['cropZoneMode'],
  maracuyaRowRatio: number,
): CropSpecies {
  if (mode === 'maracuya_only') return 'maracuya';
  if (mode === 'granadilla_only') return 'granadilla';
  if (totalRows <= 1) return 'maracuya';

  // División estricta por surcos completos para nunca mezclar especies en la misma fila
  const maracuyaRowCount = Math.max(
    1,
    Math.min(totalRows - 1, Math.round(totalRows * maracuyaRowRatio)),
  );
  return rowIndex < maracuyaRowCount ? 'maracuya' : 'granadilla';
}

function formatPlantCode(
  species: CropSpecies,
  indexOneBased: number,
  customPrefix?: string,
): string {
  const prefix = customPrefix || (species === 'maracuya' ? 'M' : 'G');
  return `${prefix}-${String(indexOneBased).padStart(2, '0')}`;
}

/**
 * Motor principal de distribución agronómica de plantas sobre polígonos de N vértices
 * usando `turf.buffer` negativo y `turf.booleanPointInPolygon` (soporta formas L, U e irregulares).
 */
export function computePlantingLayout(
  polygon: Point2D[],
  config: PlantingConfig,
  overrides: PlantOverrideMap = {},
  obstacles: TerrainObstacle[] = [],
  frame?: LocalFrame,
): PlantingLayoutResult {
  // Calcular buffer negativo real con Turf.js si hay marco geográfico disponible
  let turfContext: { frame: LocalFrame; bufferedFeature: TurfPolyFeature | null } | undefined;
  let insetPolygons: Point2D[][] = [];

  if (frame && polygon.length >= 3) {
    const gpsCoords = polygon.map((p) => localToGps(p, frame));
    const turfInset = computeTurfNegativeBuffer(gpsCoords, config.borderMarginM, frame);
    turfContext = { frame, bufferedFeature: turfInset.feature };
    insetPolygons = turfInset.localRings;
  } else {
    const fallbackRing = computeInsetPolygon(polygon, config.borderMarginM);
    insetPolygons = fallbackRing.length >= 3 ? [fallbackRing] : [];
  }

  const resolved = resolveParamsForConfig(polygon, config, obstacles, turfContext);
  const insetPolygon = insetPolygons[0] ?? [];

  const { slots: rawSlots, excludedByObstaclesCount } = generateCandidateSlots(
    polygon,
    resolved.plantSpacingM,
    resolved.rowSpacingM,
    resolved.pattern,
    resolved.rowAngleDeg,
    resolved.borderMarginM,
    obstacles,
    turfContext,
  );

  const totalRows =
    rawSlots.length > 0 ? Math.max(...rawSlots.map((s) => s.rowIndex)) + 1 : 0;

  let maracuyaSeq = 0;
  let granadillaSeq = 0;

  const plants: PlantNode[] = rawSlots.map((slot) => {
    const slotKey = `r${slot.rowIndex}_c${slot.colIndex}`;
    const species = getSpeciesForRow(
      slot.rowIndex,
      totalRows,
      config.cropZoneMode,
      config.maracuyaRowRatio,
    );
    const seq = species === 'maracuya' ? ++maracuyaSeq : ++granadillaSeq;
    const ov = overrides[slotKey];
    const active = ov?.active ?? true;
    const offsetX = ov?.offsetX ?? 0;
    const offsetY = ov?.offsetY ?? 0;
    const shiftM = Math.hypot(offsetX, offsetY);

    const singlePrefix = config.cropZoneMode === 'split_blocks' ? undefined : config.codePrefix;
    return {
      slotKey,
      code: formatPlantCode(species, seq, singlePrefix),
      species,
      rowIndex: slot.rowIndex,
      colIndex: slot.colIndex,
      basePos: slot.pos,
      pos: { x: slot.pos.x + offsetX, y: slot.pos.y + offsetY },
      active,
      isMoved: shiftM > 0.005,
      manualShiftCm: Math.round(shiftM * 100),
      nearestNeighborDistM: null,
      overlapSeverity: 'none',
    };
  });

  // Análisis O(N) con Spatial Hash Grid para distancias y alertas de solapamiento adaptadas al cultivo
  const activePlants = plants.filter((p) => p.active);
  const overlaps: OverlapPair[] = [];
  let globalMinDist: number | null = null;
  const warnThreshold = config.overlapThresholdM ?? OVERLAP_WARNING_THRESHOLD_M;
  const dangerThreshold =
    warnThreshold === OVERLAP_WARNING_THRESHOLD_M
      ? OVERLAP_DANGER_THRESHOLD_M
      : Number((warnThreshold * 0.85).toFixed(2));

  if (activePlants.length >= 2) {
    const queryRadius = Math.max(
      warnThreshold + 0.5,
      Math.max(resolved.plantSpacingM, resolved.rowSpacingM) * 1.45,
    );
    const spatialGrid = new SpatialHashGrid<{ idx: number; node: PlantNode; pos: Point2D }>(
      queryRadius,
    );
    for (let i = 0; i < activePlants.length; i++) {
      spatialGrid.insert({ idx: i, node: activePlants[i], pos: activePlants[i].pos });
    }

    for (let i = 0; i < activePlants.length; i++) {
      const a = activePlants[i];
      const candidates = spatialGrid.queryRadius(a.pos, queryRadius);
      for (let k = 0; k < candidates.length; k++) {
        const cand = candidates[k];
        if (cand.idx <= i) continue;
        const b = cand.node;
        const dist = distance2D(a.pos, b.pos);

        if (globalMinDist === null || dist < globalMinDist) {
          globalMinDist = dist;
        }
        if (a.nearestNeighborDistM === null || dist < a.nearestNeighborDistM) {
          a.nearestNeighborDistM = dist;
        }
        if (b.nearestNeighborDistM === null || dist < b.nearestNeighborDistM) {
          b.nearestNeighborDistM = dist;
        }

        if (dist < warnThreshold) {
          const severity: Exclude<OverlapSeverity, 'none'> =
            dist < dangerThreshold ? 'danger' : 'warning';
          overlaps.push({
            plantAKey: a.slotKey,
            plantBKey: b.slotKey,
            codeA: a.code,
            codeB: b.code,
            posA: a.pos,
            posB: b.pos,
            distanceM: dist,
            severity,
          });

          if (severity === 'danger' || a.overlapSeverity === 'none') {
            a.overlapSeverity = severity;
          }
          if (severity === 'danger' || b.overlapSeverity === 'none') {
            b.overlapSeverity = severity;
          }
        }
      }
    }
  }

  // Construir líneas guía por surco
  const rowsByIdx = new Map<number, { species: CropSpecies; points: Point2D[] }>();
  for (const p of plants) {
    let r = rowsByIdx.get(p.rowIndex);
    if (!r) {
      r = { species: p.species, points: [] };
      rowsByIdx.set(p.rowIndex, r);
    }
    r.points.push(p.basePos);
  }
  const rows: PlantingRowLine[] = Array.from(rowsByIdx.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rowIndex, val]) => ({
      rowIndex,
      species: val.species,
      points: val.points,
    }));

  const maracuyaCount = activePlants.filter((p) => p.species === 'maracuya').length;
  const granadillaCount = activePlants.filter((p) => p.species === 'granadilla').length;
  const maracuyaRows = rows.filter((r) => r.species === 'maracuya').length;
  const granadillaRows = rows.filter((r) => r.species === 'granadilla').length;
  const disabledCount = plants.length - activePlants.length;
  const movedCount = plants.filter((p) => p.isMoved).length;

  const plotAreaM2 = polygonArea(polygon);
  const densityPlantsPerHa = plotAreaM2 > 1 ? (activePlants.length / plotAreaM2) * 10000 : 0;

  const warningPairCount = overlaps.filter((o) => o.severity === 'warning').length;
  const dangerPairCount = overlaps.filter((o) => o.severity === 'danger').length;

  return {
    config,
    resolved,
    insetPolygon,
    insetPolygons,
    plants,
    rows,
    overlaps,
    stats: {
      totalGenerated: plants.length,
      activeCount: activePlants.length,
      disabledCount,
      movedCount,
      maracuyaCount,
      granadillaCount,
      maracuyaRows,
      granadillaRows,
      totalRows: rows.length,
      densityPlantsPerHa,
      minNeighborDistM: globalMinDist,
      warningPairCount,
      dangerPairCount,
      hasOverlapAlert: overlaps.length > 0,
      excludedByObstaclesCount,
    },
  };
}

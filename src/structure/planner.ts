import {
  DEFAULT_SLOPE_CONFIG,
  computeBoundingBox,
  distance2D,
  getMaxTerrainElevation,
  getRoofElevation,
  getTerrainElevation,
  polygonArea,
  polygonCentroid,
  type LocalFrame,
  type Point2D,
  type TerrainObstacle,
  type TerrainSlopeConfig,
} from '../geo';
import {
  distancePointToSegment,
  isPointInPolygon,
  type PlantingLayoutResult,
} from '../layout';
import type {
  GuyWireAnchor,
  PostRole,
  PostSpec,
  StructuralAlert,
  StructureConfig,
  TrellisStructureSummary,
  WireSpan,
} from './types';

export const RECOMMENDED_MAX_SPAN_M = 5.5;
export const CRITICAL_SPAN_LOAD_KG = 140;
export const WARNING_SPAN_LOAD_KG = 105;
export const CRITICAL_POST_LOAD_KG = 240;
export const WARNING_POST_LOAD_KG = 185;

export const DEFAULT_STRUCTURE_CONFIG: StructureConfig = {
  supportSystem: 'trellis',
  perimeterPostSpacingM: 5.0,
  interiorMaxSpanM: 5.0,
  embedDepthM: 0.7,
  canopyHeightM: 2.1,
  secondaryMeshSpacingM: 0.6,
  plantWeightKg: 50,
  guyWireOffsetM: 1.45,
};

interface LineHit {
  t: number;
  point: Point2D;
  edgeIndex: number;
  edgeS: number;
}

function cross2D(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

/**
 * Intersecta una recta infinita `origin + t * dir` contra los bordes de un polígono cerrado.
 * Devuelve los puntos de intersección ordenados por `t` (sin duplicados en vértices).
 */
export function intersectInfiniteLineWithPolygon(
  origin: Point2D,
  dir: Point2D,
  polygon: Point2D[],
): LineHit[] {
  const n = polygon.length;
  const hits: LineHit[] = [];

  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const denom = cross2D(dir.x, dir.y, ex, ey);
    if (Math.abs(denom) < 1e-9) continue;

    const dx = a.x - origin.x;
    const dy = a.y - origin.y;
    const t = cross2D(dx, dy, ex, ey) / denom;
    const s = cross2D(dx, dy, dir.x, dir.y) / denom;

    if (s >= -1e-5 && s <= 1 + 1e-5) {
      const clampedS = Math.max(0, Math.min(1, s));
      hits.push({
        t,
        point: { x: origin.x + t * dir.x, y: origin.y + t * dir.y },
        edgeIndex: i,
        edgeS: clampedS,
      });
    }
  }

  hits.sort((h1, h2) => h1.t - h2.t);

  // Eliminar duplicados muy cercanos (cuando la recta corta exactamente un vértice)
  const deduped: LineHit[] = [];
  for (const h of hits) {
    const last = deduped[deduped.length - 1];
    if (!last || Math.abs(h.t - last.t) > 1e-3) {
      deduped.push(h);
    }
  }
  return deduped;
}

interface InternalPostDraft {
  tempId: string;
  role: PostRole;
  pos: Point2D;
  edgeIndex: number | null;
  edgeS: number | null;
  rowIndex: number | null;
  isRowHeaderEnd: boolean;
  rowOutwardDirs: Point2D[];
}

function getDiameterForRole(role: PostRole): number {
  switch (role) {
    case 'corner':
      return 16;
    case 'header':
      return 15;
    case 'perimeter':
      return 13;
    case 'interior':
      return 11;
  }
}

function formatPostCode(indexOneBased: number): string {
  return `P-${String(indexOneBased).padStart(2, '0')}`;
}

export interface StructureComputeOptions {
  obstacles?: TerrainObstacle[];
  slope?: TerrainSlopeConfig;
  frame?: LocalFrame;
}

function findBlockingObstacle(
  pt: Point2D,
  obstacles: TerrainObstacle[],
): TerrainObstacle | null {
  for (const obs of obstacles) {
    if (distance2D(pt, obs.pos) < obs.radiusM) {
      return obs;
    }
  }
  return null;
}

/**
 * Calcula toda la estructura del emparrado (postes, tensores, alambre principal calibre 12,
 * malla secundaria calibre 14/16 cada 60 cm, área tributaria, pendiente y obstáculos).
 */
export function computeTrellisStructure(
  polygon: Point2D[],
  layout: PlantingLayoutResult,
  config: StructureConfig = DEFAULT_STRUCTURE_CONFIG,
  options: StructureComputeOptions = {},
): TrellisStructureSummary {
  const obstacles = options.obstacles ?? [];
  const slope = options.slope ?? DEFAULT_SLOPE_CONFIG;
  const frame = options.frame;
  const supportSystem = config.supportSystem ?? layout.config.supportSystem ?? 'trellis';
  const hasTerrainRelief =
    Boolean(frame) && ((slope.mode === 'dem' && Boolean(slope.demGrid)) || slope.slopeDeg > 0.01);
  const centroid = polygonCentroid(polygon);
  const maxGroundY = hasTerrainRelief && frame
    ? getMaxTerrainElevation(polygon, centroid, frame, slope)
    : 0;
  let postsAdjustedByObstacles = 0;

  const n = polygon.length;
  // Cultivos sin estructura de alambre (Ají pique, Café / Aguacate / Cítricos)
  if (n < 3 || supportSystem === 'open_field' || supportSystem === 'orchard_none') {
    return {
      config,
      posts: [],
      anchors: [],
      primaryWires: [],
      secondaryWires: [],
      alerts: [],
      stats: {
        totalPosts: 0,
        cornerPosts: 0,
        headerPosts: 0,
        perimeterPosts: 0,
        interiorPosts: 0,
        totalAnchors: 0,
        primaryWireTotalM: 0,
        secondaryWireTotalM: 0,
        guyWireTotalM: 0,
        totalCanopyLoadKg: 0,
        maxPostLoadKg: 0,
        maxSpanM: 0,
        maxSpanLoadKg: 0,
        criticalPostCount: 0,
        criticalSpanCount: 0,
        hasCriticalAlerts: false,
        postsAdjustedByObstacles: 0,
        minPostLengthM: 0,
        maxPostLengthM: 0,
      },
    };
  }

  const isEspaldera = supportSystem === 'espaldera';
  const drafts: InternalPostDraft[] = [];
  let seqCounter = 0;
  const makeTempId = () => `tmp_${++seqCounter}`;

  // 1. Postes de esquina en los vértices del polígono (solo para emparrado techado)
  const cornerDrafts: InternalPostDraft[] = isEspaldera
    ? []
    : polygon.map((pt, idx) => {
        const d: InternalPostDraft = {
          tempId: makeTempId(),
          role: 'corner',
          pos: { ...pt },
          edgeIndex: idx,
          edgeS: 0,
          rowIndex: null,
          isRowHeaderEnd: false,
          rowOutwardDirs: [],
        };
        drafts.push(d);
        return d;
      });

  // Dirección unitaria de los surcos desde el layout de plantas
  const rowRad = (layout.resolved.rowAngleDeg * Math.PI) / 180;
  const uDir: Point2D = { x: Math.cos(rowRad), y: Math.sin(rowRad) };
  const vDir: Point2D = { x: -uDir.y, y: uDir.x };

  // 2. Postes de cabecera (inicio y fin de cada surco sobre el borde del lote)
  interface RowEndpoints {
    rowIndex: number;
    startPost: InternalPostDraft;
    endPost: InternalPostDraft;
  }
  const rowEndpointsList: RowEndpoints[] = [];

  const findOrAddHeaderPost = (
    hit: LineHit,
    rowIndex: number,
    outwardDir: Point2D,
  ): InternalPostDraft => {
    // Reutilizar un poste de borde ya existente si está a menos de 0.85 m
    let nearest: InternalPostDraft | null = null;
    let minD = 0.85;
    for (const d of drafts) {
      if (d.role === 'corner' || d.role === 'header') {
        const dist = distance2D(d.pos, hit.point);
        if (dist < minD) {
          minD = dist;
          nearest = d;
        }
      }
    }

    if (nearest) {
      nearest.isRowHeaderEnd = true;
      nearest.rowOutwardDirs.push(outwardDir);
      return nearest;
    }

    const header: InternalPostDraft = {
      tempId: makeTempId(),
      role: 'header',
      pos: hit.point,
      edgeIndex: hit.edgeIndex,
      edgeS: hit.edgeS,
      rowIndex,
      isRowHeaderEnd: true,
      rowOutwardDirs: [outwardDir],
    };
    drafts.push(header);
    return header;
  };

  for (const row of layout.rows) {
    if (row.points.length === 0) continue;
    const anchorPt = row.points[0];
    const hits = intersectInfiniteLineWithPolygon(anchorPt, uDir, polygon);
    if (hits.length < 2) continue;

    // Emparejar intersecciones consecutivas cuyo punto medio esté dentro del polígono
    // (soporta terrenos cóncavos en forma de "L" o "U" sin cruzar patios vacíos)
    for (let h = 0; h < hits.length - 1; h++) {
      const startHit = hits[h];
      const endHit = hits[h + 1];
      if (distance2D(startHit.point, endHit.point) < 1.0) continue;
      const midPt = {
        x: (startHit.point.x + endHit.point.x) * 0.5,
        y: (startHit.point.y + endHit.point.y) * 0.5,
      };
      if (!isPointInPolygon(midPt, polygon)) continue;

      const startPost = findOrAddHeaderPost(startHit, row.rowIndex, { x: -uDir.x, y: -uDir.y });
      const endPost = findOrAddHeaderPost(endHit, row.rowIndex, { x: uDir.x, y: uDir.y });

      if (startPost.tempId !== endPost.tempId) {
        rowEndpointsList.push({
          rowIndex: row.rowIndex,
          startPost,
          endPost,
        });
      }
    }
  }

  // 3. Postes perimetrales intermedios (solo en emparrado techado, no en espaldera por surcos)
  const perimeterOrderedSpans: { from: InternalPostDraft; to: InternalPostDraft }[] = [];

  if (!isEspaldera) {
  for (let eIdx = 0; eIdx < n; eIdx++) {
    const a = polygon[eIdx];
    const b = polygon[(eIdx + 1) % n];
    const edgeLen = distance2D(a, b);
    if (edgeLen < 1e-4) continue;

    // Recolectar postes ya situados sobre esta arista (incluye esquinas inicio/fin y cabeceras)
    const onEdge: { s: number; post: InternalPostDraft }[] = [
      { s: 0, post: cornerDrafts[eIdx] },
      { s: 1, post: cornerDrafts[(eIdx + 1) % n] },
    ];

    for (const d of drafts) {
      if (d.role === 'header' && d.edgeIndex === eIdx && d.edgeS !== null) {
        onEdge.push({ s: d.edgeS, post: d });
      }
    }
    onEdge.sort((x, y) => x.s - y.s);

    const edgeSequence: InternalPostDraft[] = [onEdge[0].post];
    for (let k = 0; k < onEdge.length - 1; k++) {
      const pA = onEdge[k];
      const pB = onEdge[k + 1];
      const segLen = distance2D(pA.post.pos, pB.post.pos);

      if (segLen > config.perimeterPostSpacingM + 0.05) {
        const subCount = Math.ceil(segLen / config.perimeterPostSpacingM);
        for (let m = 1; m < subCount; m++) {
          const frac = m / subCount;
          const pos: Point2D = {
            x: pA.post.pos.x + (pB.post.pos.x - pA.post.pos.x) * frac,
            y: pA.post.pos.y + (pB.post.pos.y - pA.post.pos.y) * frac,
          };
          if (obstacles.length > 0 && findBlockingObstacle(pos, obstacles)) {
            postsAdjustedByObstacles++;
            continue;
          }
          const perimPost: InternalPostDraft = {
            tempId: makeTempId(),
            role: 'perimeter',
            pos,
            edgeIndex: eIdx,
            edgeS: pA.s + (pB.s - pA.s) * frac,
            rowIndex: null,
            isRowHeaderEnd: false,
            rowOutwardDirs: [],
          };
          drafts.push(perimPost);
          edgeSequence.push(perimPost);
        }
      }
      edgeSequence.push(pB.post);
    }

    for (let k = 0; k < edgeSequence.length - 1; k++) {
      perimeterOrderedSpans.push({ from: edgeSequence[k], to: edgeSequence[k + 1] });
    }
  }
  }

  // 4. Postes internos de soporte alineados con cada surco (vano máximo configurable 4..6 m)
  const activePlants = layout.plants.filter((p) => p.active);
  const activePlantsByRow = new Map<number, typeof activePlants>();
  for (const pl of activePlants) {
    let list = activePlantsByRow.get(pl.rowIndex);
    if (!list) {
      list = [];
      activePlantsByRow.set(pl.rowIndex, list);
    }
    list.push(pl);
  }
  const rowWireDrafts: { from: InternalPostDraft; to: InternalPostDraft; rowIndex: number }[] = [];

  for (const rEnd of rowEndpointsList) {
    const startPos = rEnd.startPost.pos;
    const endPos = rEnd.endPost.pos;
    const totalLen = distance2D(startPos, endPos);
    const dx = endPos.x - startPos.x;
    const dy = endPos.y - startPos.y;
    const dirX = dx / (totalLen || 1);
    const dirY = dy / (totalLen || 1);
    const rowPlants = activePlantsByRow.get(rEnd.rowIndex) ?? [];

    const rowSeq: InternalPostDraft[] = [rEnd.startPost];

    if (totalLen > config.interiorMaxSpanM + 0.05) {
      const spanCount = Math.ceil(totalLen / config.interiorMaxSpanM);
      for (let m = 1; m < spanCount; m++) {
        let tDist = (totalLen * m) / spanCount;
        let cand: Point2D = {
          x: startPos.x + dirX * tDist,
          y: startPos.y + dirY * tDist,
        };

        // Evitar que el hueco del poste caiga exactamente encima del tallo de una plántula (< 0.30 m)
        const collidingPlant = rowPlants.find((pl) => distance2D(pl.pos, cand) < 0.3);
        if (collidingPlant) {
          const shiftPlus = tDist + 0.35;
          const shiftMinus = tDist - 0.35;
          const candPlus = {
            x: startPos.x + dirX * shiftPlus,
            y: startPos.y + dirY * shiftPlus,
          };
          const candMinus = {
            x: startPos.x + dirX * shiftMinus,
            y: startPos.y + dirY * shiftMinus,
          };
          const clearPlus = !rowPlants.some((pl) => distance2D(pl.pos, candPlus) < 0.28);
          if (clearPlus && shiftPlus < totalLen - 0.8) {
            tDist = shiftPlus;
            cand = candPlus;
          } else if (shiftMinus > 0.8) {
            tDist = shiftMinus;
            cand = candMinus;
          }
        }

        // Evitar obstáculos reales (árboles, piedras, zonas húmedas): desplazar o excluir poste
        if (obstacles.length > 0) {
          const obs = findBlockingObstacle(cand, obstacles);
          if (obs) {
            postsAdjustedByObstacles++;
            const clearOffset = obs.radiusM + 0.25;
            const candPlus = {
              x: startPos.x + dirX * (tDist + clearOffset),
              y: startPos.y + dirY * (tDist + clearOffset),
            };
            const candMinus = {
              x: startPos.x + dirX * (tDist - clearOffset),
              y: startPos.y + dirY * (tDist - clearOffset),
            };
            if (tDist + clearOffset < totalLen - 0.8 && !findBlockingObstacle(candPlus, obstacles)) {
              cand = candPlus;
            } else if (tDist - clearOffset > 0.8 && !findBlockingObstacle(candMinus, obstacles)) {
              cand = candMinus;
            } else {
              continue;
            }
          }
        }

        const intPost: InternalPostDraft = {
          tempId: makeTempId(),
          role: 'interior',
          pos: cand,
          edgeIndex: null,
          edgeS: null,
          rowIndex: rEnd.rowIndex,
          isRowHeaderEnd: false,
          rowOutwardDirs: [],
        };
        drafts.push(intPost);
        rowSeq.push(intPost);
      }
    }

    rowSeq.push(rEnd.endPost);
    for (let k = 0; k < rowSeq.length - 1; k++) {
      rowWireDrafts.push({ from: rowSeq[k], to: rowSeq[k + 1], rowIndex: rEnd.rowIndex });
    }
  }

  // 5. Ordenar postes y asignar numeración única P-01, P-02...
  const roleOrder: Record<PostRole, number> = {
    corner: 0,
    header: 1,
    perimeter: 2,
    interior: 3,
  };
  const sortedDrafts = [...drafts].sort((a, b) => {
    if (roleOrder[a.role] !== roleOrder[b.role]) {
      return roleOrder[a.role] - roleOrder[b.role];
    }
    if (a.edgeIndex !== null && b.edgeIndex !== null) {
      if (a.edgeIndex !== b.edgeIndex) return a.edgeIndex - b.edgeIndex;
      return (a.edgeS ?? 0) - (b.edgeS ?? 0);
    }
    if (a.rowIndex !== null && b.rowIndex !== null && a.rowIndex !== b.rowIndex) {
      return a.rowIndex - b.rowIndex;
    }
    return a.pos.x - b.pos.x;
  });

  const tempIdToCode = new Map<string, string>();
  const posts: PostSpec[] = sortedDrafts.map((d, idx) => {
    const id = formatPostCode(idx + 1);
    tempIdToCode.set(d.tempId, id);
    const groundY =
      hasTerrainRelief && frame ? getTerrainElevation(d.pos, centroid, frame, slope) : 0;
    const roofY =
      hasTerrainRelief && frame
        ? getRoofElevation(d.pos, centroid, maxGroundY, frame, slope, config.canopyHeightM)
        : config.canopyHeightM;
    const freeHeightM = Number(Math.max(config.canopyHeightM, roofY - groundY).toFixed(2));
    return {
      id,
      role: d.role,
      pos: d.pos,
      diameterCm: getDiameterForRole(d.role),
      heightM: freeHeightM,
      embedDepthM: config.embedDepthM,
      totalLengthM: Number((freeHeightM + config.embedDepthM).toFixed(2)),
      groundY: Number(groundY.toFixed(3)),
      roofY: Number(roofY.toFixed(3)),
      rowIndex: d.rowIndex,
      tributaryAreaM2: 0,
      loadKg: 0,
      status: 'ok',
    };
  });

  const postById = new Map<string, PostSpec>(posts.map((p) => [p.id, p]));

  // 6. Tensores / vientos diagonales desde esquinas y cabeceras hacia afuera
  const anchors: GuyWireAnchor[] = [];
  let anchorSeq = 0;
  const attachHeightM = Math.max(1.5, config.canopyHeightM - 0.1);
  const guyCableLen = Math.hypot(config.guyWireOffsetM, attachHeightM);

  for (let i = 0; i < sortedDrafts.length; i++) {
    const d = sortedDrafts[i];
    const postId = tempIdToCode.get(d.tempId)!;
    const candidateDirs: Point2D[] = [];

    if (d.role === 'corner') {
      // Encontrar el índice del vértice en el polígono para proyectar 2 vientos en prolongación de bordes
      const vIdx = d.edgeIndex ?? 0;
      const prevV = polygon[(vIdx - 1 + n) % n];
      const currV = polygon[vIdx];
      const nextV = polygon[(vIdx + 1) % n];

      const d1x = currV.x - prevV.x;
      const d1y = currV.y - prevV.y;
      const l1 = Math.hypot(d1x, d1y) || 1;
      candidateDirs.push({ x: d1x / l1, y: d1y / l1 });

      const d2x = currV.x - nextV.x;
      const d2y = currV.y - nextV.y;
      const l2 = Math.hypot(d2x, d2y) || 1;
      candidateDirs.push({ x: d2x / l2, y: d2y / l2 });
    } else if (d.role === 'header') {
      for (const dir of d.rowOutwardDirs) {
        candidateDirs.push(dir);
      }
    }

    const postAnchorPositions: Point2D[] = [];
    for (const dir of candidateDirs) {
      const anchorPos: Point2D = {
        x: d.pos.x + dir.x * config.guyWireOffsetM,
        y: d.pos.y + dir.y * config.guyWireOffsetM,
      };
      // Asegurar que el tensor salga hacia afuera del lote y no duplique otro cercano del mismo poste
      if (isPointInPolygon(anchorPos, polygon)) continue;
      if (postAnchorPositions.some((ap) => distance2D(ap, anchorPos) < 0.55)) continue;

      postAnchorPositions.push(anchorPos);
      anchors.push({
        id: `T-${String(++anchorSeq).padStart(2, '0')}`,
        postId,
        postPos: d.pos,
        anchorPos,
        cableLengthM: guyCableLen,
        tensionKgf: 0,
      });
    }
  }

  // 7. Cables principales calibre 12 (perímetro + cargues de surco sobre postes)
  const primaryWires: WireSpan[] = [];
  let wireSeq = 0;

  for (const sp of perimeterOrderedSpans) {
    const fromId = tempIdToCode.get(sp.from.tempId)!;
    const toId = tempIdToCode.get(sp.to.tempId)!;
    const len = distance2D(sp.from.pos, sp.to.pos);
    primaryWires.push({
      id: `W12-${++wireSeq}`,
      kind: 'perimeter_cable',
      fromPostId: fromId,
      toPostId: toId,
      from: sp.from.pos,
      to: sp.to.pos,
      gaugeBwg: 12,
      lengthM: len,
      carriedLoadKg: 0,
      estimatedTensionKgf: 0,
      status: 'ok',
    });
  }

  for (const rw of rowWireDrafts) {
    const fromId = tempIdToCode.get(rw.from.tempId)!;
    const toId = tempIdToCode.get(rw.to.tempId)!;
    const len = distance2D(rw.from.pos, rw.to.pos);
    primaryWires.push({
      id: `W12-${++wireSeq}`,
      kind: 'primary_wire',
      fromPostId: fromId,
      toPostId: toId,
      from: rw.from.pos,
      to: rw.to.pos,
      gaugeBwg: 12,
      lengthM: len,
      carriedLoadKg: 0,
      estimatedTensionKgf: 0,
      status: 'ok',
    });
  }

  // 8. Malla secundaria calibre 14/16 formando el techo cada 60 cm (solo emparrado techado, no espaldera)
  const secondaryWires: WireSpan[] = [];
  if (!isEspaldera) {
  const meshStep = Math.max(0.3, config.secondaryMeshSpacingM);
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const p of polygon) {
    const u = p.x * uDir.x + p.y * uDir.y;
    const v = p.x * vDir.x + p.y * vDir.y;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }

  let meshSeq = 0;
  // Líneas paralelas a los surcos cada 60 cm (soporta terrenos cóncavos L/U con múltiples tramos)
  for (let v = vMin + meshStep * 0.5; v < vMax; v += meshStep) {
    const origin: Point2D = { x: v * vDir.x, y: v * vDir.y };
    const hits = intersectInfiniteLineWithPolygon(origin, uDir, polygon);
    for (let h = 0; h < hits.length - 1; h++) {
      const a = hits[h].point;
      const b = hits[h + 1].point;
      const len = distance2D(a, b);
      if (len <= 0.3) continue;
      if (!isPointInPolygon({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }, polygon)) continue;
      secondaryWires.push({
        id: `M14-${++meshSeq}`,
        kind: 'secondary_mesh',
        from: a,
        to: b,
        gaugeBwg: 14,
        lengthM: len,
        carriedLoadKg: 0,
        estimatedTensionKgf: 0,
        status: 'ok',
      });
    }
  }

  // Líneas transversales a los surcos cada 60 cm (soporta terrenos cóncavos L/U)
  for (let u = uMin + meshStep * 0.5; u < uMax; u += meshStep) {
    const origin: Point2D = { x: u * uDir.x, y: u * uDir.y };
    const hits = intersectInfiniteLineWithPolygon(origin, vDir, polygon);
    for (let h = 0; h < hits.length - 1; h++) {
      const a = hits[h].point;
      const b = hits[h + 1].point;
      const len = distance2D(a, b);
      if (len <= 0.3) continue;
      if (!isPointInPolygon({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }, polygon)) continue;
      secondaryWires.push({
        id: `M14-${++meshSeq}`,
        kind: 'secondary_mesh',
        from: a,
        to: b,
        gaugeBwg: 16,
        lengthM: len,
        carriedLoadKg: 0,
        estimatedTensionKgf: 0,
        status: 'ok',
      });
    }
  }
  }

  // 9. Simulación O(N) de área tributaria y cargas en postes y tramos (escalable a >10.000 plantas)
  const bounds = computeBoundingBox(polygon);
  const lotAreaM2 = Math.max(1, polygonArea(polygon));
  // Paso adaptativo: 0.35 m en lotes pequeños, escalando para mantener <= ~4.500 muestras en fincas grandes
  const sampleStep = Math.max(0.35, Math.sqrt(lotAreaM2 / 4200));
  const cellArea = sampleStep * sampleStep;

  if (posts.length > 0) {
    // Índice espacial para búsqueda O(1) del poste más cercano
    const postCellSize = Math.max(config.interiorMaxSpanM, config.perimeterPostSpacingM, 4.5);
    const postBuckets = new Map<string, PostSpec[]>();
    for (const post of posts) {
      const cx = Math.floor(post.pos.x / postCellSize);
      const cy = Math.floor(post.pos.y / postCellSize);
      const k = `${cx},${cy}`;
      let list = postBuckets.get(k);
      if (!list) {
        list = [];
        postBuckets.set(k, list);
      }
      list.push(post);
    }

    const findNearestPosts = (pt: Point2D): [PostSpec, number, PostSpec | null, number] => {
      const cx = Math.floor(pt.x / postCellSize);
      const cy = Math.floor(pt.y / postCellSize);
      let best1: PostSpec | null = null;
      let d1Sq = Infinity;
      let best2: PostSpec | null = null;
      let d2Sq = Infinity;

      const scanRadius = (rad: number) => {
        for (let dx = -rad; dx <= rad; dx++) {
          for (let dy = -rad; dy <= rad; dy++) {
            const bucket = postBuckets.get(`${cx + dx},${cy + dy}`);
            if (!bucket) continue;
            for (let i = 0; i < bucket.length; i++) {
              const p = bucket[i];
              const dSq = (p.pos.x - pt.x) * (p.pos.x - pt.x) + (p.pos.y - pt.y) * (p.pos.y - pt.y);
              if (dSq < d1Sq) {
                best2 = best1;
                d2Sq = d1Sq;
                best1 = p;
                d1Sq = dSq;
              } else if (dSq < d2Sq) {
                best2 = p;
                d2Sq = dSq;
              }
            }
          }
        }
      };

      scanRadius(1);
      if (!best1) {
        // Respaldo exacto si la celda local estaba vacía
        for (let i = 0; i < posts.length; i++) {
          const p = posts[i];
          const dSq = (p.pos.x - pt.x) * (p.pos.x - pt.x) + (p.pos.y - pt.y) * (p.pos.y - pt.y);
          if (dSq < d1Sq) {
            best2 = best1;
            d2Sq = d1Sq;
            best1 = p;
            d1Sq = dSq;
          } else if (dSq < d2Sq) {
            best2 = p;
            d2Sq = dSq;
          }
        }
      }

      return [best1 ?? posts[0], Math.sqrt(d1Sq), best2, Math.sqrt(d2Sq)];
    };

    for (let x = bounds.minX + sampleStep * 0.5; x <= bounds.maxX; x += sampleStep) {
      for (let y = bounds.minY + sampleStep * 0.5; y <= bounds.maxY; y += sampleStep) {
        const pt = { x, y };
        if (!isPointInPolygon(pt, polygon)) continue;
        const [nearestPost] = findNearestPosts(pt);
        nearestPost.tributaryAreaM2 += cellArea;
      }
    }

    // Peso propio de la malla metálica + alambres (~0.45 kg/m²)
    for (const post of posts) {
      post.loadKg = post.tributaryAreaM2 * 0.45;
    }

    // Índice espacial de tramos de alambre principal para asignación O(1) de carga de cada planta
    const rowPrimarySpans = primaryWires.filter((w) => w.kind === 'primary_wire');
    const loadBearingSpans = rowPrimarySpans.length > 0 ? rowPrimarySpans : primaryWires;
    const spanCellSize = Math.max(config.interiorMaxSpanM, 5.0);
    const spanBuckets = new Map<string, WireSpan[]>();
    for (const sp of loadBearingSpans) {
      const minCx = Math.floor(Math.min(sp.from.x, sp.to.x) / spanCellSize);
      const maxCx = Math.floor(Math.max(sp.from.x, sp.to.x) / spanCellSize);
      const minCy = Math.floor(Math.min(sp.from.y, sp.to.y) / spanCellSize);
      const maxCy = Math.floor(Math.max(sp.from.y, sp.to.y) / spanCellSize);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const k = `${cx},${cy}`;
          let list = spanBuckets.get(k);
          if (!list) {
            list = [];
            spanBuckets.set(k, list);
          }
          list.push(sp);
        }
      }
    }

    for (const plant of activePlants) {
      // a) Asignar carga de la planta al tramo de alambre principal más cercano (O(1) local)
      if (loadBearingSpans.length > 0) {
        const cx = Math.floor(plant.pos.x / spanCellSize);
        const cy = Math.floor(plant.pos.y / spanCellSize);
        let bestSpan: WireSpan | null = null;
        let minSegD = Infinity;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const bucket = spanBuckets.get(`${cx + dx},${cy + dy}`);
            if (!bucket) continue;
            for (let i = 0; i < bucket.length; i++) {
              const sp = bucket[i];
              const d = distancePointToSegment(plant.pos, sp.from, sp.to);
              if (d < minSegD) {
                minSegD = d;
                bestSpan = sp;
              }
            }
          }
        }
        if (!bestSpan) {
          for (let i = 0; i < loadBearingSpans.length; i++) {
            const sp = loadBearingSpans[i];
            const d = distancePointToSegment(plant.pos, sp.from, sp.to);
            if (d < minSegD) {
              minSegD = d;
              bestSpan = sp;
            }
          }
        }
        if (bestSpan) {
          bestSpan.carriedLoadKg += config.plantWeightKg;
        }
      }

      // b) Asignar carga vertical tributaria a los 2 postes más cercanos
      const [p1, d1, p2, d2] = findNearestPosts(plant.pos);
      if (!p2) {
        p1.loadKg += config.plantWeightKg;
      } else {
        const w0 = 1 / (d1 + 0.35);
        const w1 = 1 / (d2 + 0.35);
        const wSum = w0 + w1;
        p1.loadKg += config.plantWeightKg * (w0 / wSum);
        p2.loadKg += config.plantWeightKg * (w1 / wSum);
      }
    }
  }

  // 10. Evaluación de alertas estructurales (vanos > 5.5 m o cargas críticas)
  const alerts: StructuralAlert[] = [];

  for (const sp of primaryWires) {
    // Tensión parabólica aproximada para 5% de flecha: T ≈ 2.5 * W + tensión de templado inicial (25 kgf)
    sp.estimatedTensionKgf = Number((25 + sp.carriedLoadKg * 2.5).toFixed(1));
    sp.carriedLoadKg = Number(sp.carriedLoadKg.toFixed(1));

    const exceedsSpan = sp.lengthM > RECOMMENDED_MAX_SPAN_M + 0.01;
    const exceedsLoad = sp.carriedLoadKg > CRITICAL_SPAN_LOAD_KG;
    const warnLoad = sp.carriedLoadKg > WARNING_SPAN_LOAD_KG;

    if (exceedsSpan || exceedsLoad) {
      sp.status = 'critical';
      const reasons: string[] = [];
      if (exceedsSpan) reasons.push(`vano ${sp.lengthM.toFixed(2)} m (> ${RECOMMENDED_MAX_SPAN_M} m)`);
      if (exceedsLoad) reasons.push(`carga ${sp.carriedLoadKg.toFixed(0)} kg (> ${CRITICAL_SPAN_LOAD_KG} kg)`);
      sp.alertReason = reasons.join(' y ');
      alerts.push({
        id: `alert-${sp.id}`,
        targetType: 'span',
        targetId: `${sp.fromPostId ?? ''}–${sp.toPostId ?? ''}`,
        severity: 'critical',
        message: `Tramo ${sp.fromPostId}→${sp.toPostId}: ${sp.alertReason}.`,
        suggestion: 'Agregar poste intermedio o reducir vano máximo.',
      });
    } else if (warnLoad) {
      sp.status = 'warning';
      sp.alertReason = `carga elevada (${sp.carriedLoadKg.toFixed(0)} kg)`;
    }
  }

  for (const post of posts) {
    post.tributaryAreaM2 = Number(post.tributaryAreaM2.toFixed(1));
    post.loadKg = Number(post.loadKg.toFixed(1));

    if (post.loadKg > CRITICAL_POST_LOAD_KG) {
      post.status = 'critical';
      alerts.push({
        id: `alert-${post.id}`,
        targetType: 'post',
        targetId: post.id,
        severity: 'critical',
        message: `Poste ${post.id} soporta ${post.loadKg.toFixed(0)} kg (${post.tributaryAreaM2.toFixed(1)} m²).`,
        suggestion: 'Agregar poste intermedio cercano o usar poste de mayor diámetro.',
      });
    } else if (post.loadKg > WARNING_POST_LOAD_KG) {
      post.status = 'warning';
    }
  }

  // Estimar tensión en cada tensor/viento en O(1) usando índice por poste
  const maxTensionByPostId = new Map<string, number>();
  for (const w of primaryWires) {
    if (w.fromPostId) {
      const prev = maxTensionByPostId.get(w.fromPostId) ?? 0;
      if (w.estimatedTensionKgf > prev) maxTensionByPostId.set(w.fromPostId, w.estimatedTensionKgf);
    }
    if (w.toPostId) {
      const prev = maxTensionByPostId.get(w.toPostId) ?? 0;
      if (w.estimatedTensionKgf > prev) maxTensionByPostId.set(w.toPostId, w.estimatedTensionKgf);
    }
  }
  const cosAngle = config.guyWireOffsetM / (guyCableLen || 1);
  for (const anc of anchors) {
    const maxConnTension = Math.max(45, maxTensionByPostId.get(anc.postId) ?? 45);
    anc.tensionKgf = Number((maxConnTension / Math.max(0.45, cosAngle)).toFixed(0));
  }

  // Estadísticas y resumen de materiales
  const cornerPosts = posts.filter((p) => p.role === 'corner').length;
  const headerPosts = posts.filter((p) => p.role === 'header').length;
  const perimeterPosts = posts.filter((p) => p.role === 'perimeter').length;
  const interiorPosts = posts.filter((p) => p.role === 'interior').length;

  const primaryWireTotalM = primaryWires.reduce((sum, w) => sum + w.lengthM, 0);
  const secondaryWireTotalM = secondaryWires.reduce((sum, w) => sum + w.lengthM, 0);
  const guyWireTotalM = anchors.reduce((sum, a) => sum + a.cableLengthM, 0);
  const totalCanopyLoadKg = activePlants.length * config.plantWeightKg;
  const maxPostLoadKg = posts.reduce((m, p) => Math.max(m, p.loadKg), 0);
  const maxSpanM = primaryWires.reduce((m, w) => Math.max(m, w.lengthM), 0);
  const maxSpanLoadKg = primaryWires.reduce((m, w) => Math.max(m, w.carriedLoadKg), 0);
  const criticalPostCount = posts.filter((p) => p.status === 'critical').length;
  const criticalSpanCount = primaryWires.filter((w) => w.status === 'critical').length;
  const minPostLengthM = posts.reduce((m, p) => Math.min(m, p.totalLengthM), Infinity);
  const maxPostLengthM = posts.reduce((m, p) => Math.max(m, p.totalLengthM), 0);

  void postById;

  return {
    config,
    posts,
    anchors,
    primaryWires,
    secondaryWires,
    alerts,
    stats: {
      totalPosts: posts.length,
      cornerPosts,
      headerPosts,
      perimeterPosts,
      interiorPosts,
      totalAnchors: anchors.length,
      primaryWireTotalM,
      secondaryWireTotalM,
      guyWireTotalM,
      totalCanopyLoadKg,
      maxPostLoadKg,
      maxSpanM,
      maxSpanLoadKg,
      criticalPostCount,
      criticalSpanCount,
      hasCriticalAlerts: criticalPostCount > 0 || criticalSpanCount > 0,
      postsAdjustedByObstacles,
      minPostLengthM: Number.isFinite(minPostLengthM) ? minPostLengthM : 0,
      maxPostLengthM,
    },
  };
}

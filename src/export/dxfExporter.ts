/**
 * Exportador DXF ASCII estándar (AC1015 / AutoCAD R2000) en metros reales (Bloque 9).
 * Origen local en P1 (0, 0), eje +X alineado a P1 → P2, organizado en LAYERS con colores ACI.
 * 100% TypeScript puro (CERO dependencias externas).
 */

import type { Point2D } from '../geo';
import { slugifyFilename, type EngineeringProjectSnapshot } from './types';

interface DxfLayerSpec {
  name: string;
  aciColor: number;
}

const DXF_LAYERS: readonly DxfLayerSpec[] = [
  { name: 'LOTE_PERIMETRO', aciColor: 3 }, // Verde
  { name: 'MARGEN_SEGURIDAD', aciColor: 4 }, // Cian
  { name: 'PLANTAS', aciColor: 92 }, // Verde hoja
  { name: 'POSTES_CABECERA', aciColor: 30 }, // Naranja/Marrón cabecera
  { name: 'POSTES_INTERNOS', aciColor: 42 }, // Ocre/Madera interna
  { name: 'CABLES_ESTRUCTURA', aciColor: 8 }, // Gris oscuro
  { name: 'CURVAS_NIVEL', aciColor: 40 }, // Ámbar topográfico
  { name: 'RIEGO_MATRIZ', aciColor: 5 }, // Azul intenso
  { name: 'RIEGO_LATERALES', aciColor: 140 }, // Azul cielo
  { name: 'DRENAJE_SUGERIDO', aciColor: 150 }, // Cian drenaje
] as const;

function sanitizeDxfText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

/**
 * Mapeo local (X derecha, Y abajo) -> CAD estándar (X derecha, Y arriba) preservando
 * origen exacto en P1 (0,0), eje +X sobre P1->P2 y proporciones métricas 1:1.
 */
function cadX(pt: Point2D): string {
  return pt.x.toFixed(4);
}
function cadY(pt: Point2D): string {
  return (-pt.y).toFixed(4);
}

function pushLwPolyline(
  out: string[],
  layer: string,
  points: Point2D[],
  closed: boolean,
  elevationZ = 0,
): void {
  if (points.length < 2) return;
  out.push(
    '0',
    'LWPOLYLINE',
    '8',
    layer,
    '90',
    String(points.length),
    '70',
    closed ? '1' : '0',
    '38',
    elevationZ.toFixed(3),
  );
  for (const pt of points) {
    out.push('10', cadX(pt), '20', cadY(pt));
  }
}

function pushLine(out: string[], layer: string, a: Point2D, b: Point2D): void {
  out.push(
    '0',
    'LINE',
    '8',
    layer,
    '10',
    cadX(a),
    '20',
    cadY(a),
    '30',
    '0.0',
    '11',
    cadX(b),
    '21',
    cadY(b),
    '31',
    '0.0',
  );
}

function pushCircle(out: string[], layer: string, center: Point2D, radiusM: number): void {
  out.push(
    '0',
    'CIRCLE',
    '8',
    layer,
    '10',
    cadX(center),
    '20',
    cadY(center),
    '30',
    '0.0',
    '40',
    Math.max(0.02, radiusM).toFixed(4),
  );
}

function pushPoint(out: string[], layer: string, pt: Point2D): void {
  out.push('0', 'POINT', '8', layer, '10', cadX(pt), '20', cadY(pt), '30', '0.0');
}

function pushText(
  out: string[],
  layer: string,
  pt: Point2D,
  text: string,
  heightM = 0.32,
  rotationDeg = 0,
): void {
  out.push(
    '0',
    'TEXT',
    '8',
    layer,
    '10',
    cadX(pt),
    '20',
    cadY(pt),
    '30',
    '0.0',
    '40',
    heightM.toFixed(3),
    '1',
    sanitizeDxfText(text),
    '50',
    rotationDeg.toFixed(1),
  );
}

/**
 * Construye el contenido completo de un archivo DXF ASCII (AC1015 / R2000) en metros reales.
 */
export function buildDxfContent(snapshot: EngineeringProjectSnapshot): string {
  const out: string[] = [];

  // 1. HEADER SECTION
  out.push(
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1015',
    '9',
    '$INSUNITS',
    '70',
    '6', // Metros
    '9',
    '$MEASUREMENT',
    '70',
    '1', // Sistema métrico
    '0',
    'ENDSEC',
  );

  // 2. TABLES SECTION (Definición de LAYERS y colores ACI)
  out.push(
    '0',
    'SECTION',
    '2',
    'TABLES',
    '0',
    'TABLE',
    '2',
    'LAYER',
    '70',
    String(DXF_LAYERS.length),
  );

  for (const layer of DXF_LAYERS) {
    out.push(
      '0',
      'LAYER',
      '2',
      layer.name,
      '70',
      '0',
      '62',
      String(layer.aciColor),
      '6',
      'CONTINUOUS',
    );
  }

  out.push('0', 'ENDTAB', '0', 'ENDSEC');

  // 3. ENTITIES SECTION
  out.push('0', 'SECTION', '2', 'ENTITIES');

  // 3.1 LOTE_PERIMETRO: polilínea cerrada + cotas de bordes + etiquetas de vértices
  const polyPts = snapshot.vertices.map((v) => v.pos);
  pushLwPolyline(out, 'LOTE_PERIMETRO', polyPts, true, 0);

  for (const edge of snapshot.metrics.edges) {
    const rotCad = (-edge.angleRad * 180) / Math.PI;
    pushText(
      out,
      'LOTE_PERIMETRO',
      edge.midpoint,
      `${edge.fromId}-${edge.toId}: ${edge.length.toFixed(2)} m`,
      0.38,
      rotCad,
    );
  }
  for (const v of snapshot.vertices) {
    pushCircle(out, 'LOTE_PERIMETRO', v.pos, 0.16);
    pushText(out, 'LOTE_PERIMETRO', { x: v.pos.x + 0.25, y: v.pos.y - 0.25 }, v.id, 0.42, 0);
  }

  // 3.2 MARGEN_SEGURIDAD: anillos internos de retiro
  for (const ring of snapshot.plantingLayout.insetPolygons) {
    if (ring.length >= 3) {
      pushLwPolyline(out, 'MARGEN_SEGURIDAD', ring, true, 0);
    }
  }

  // 3.3 PLANTAS: radio de copa + punto central + texto ID
  const canopyR = snapshot.plantingLayout.config.canopyRadiusM;
  for (const plant of snapshot.plantingLayout.plants) {
    if (!plant.active) continue;
    pushCircle(out, 'PLANTAS', plant.pos, canopyR);
    pushPoint(out, 'PLANTAS', plant.pos);
    pushText(out, 'PLANTAS', { x: plant.pos.x + 0.15, y: plant.pos.y - 0.12 }, plant.code, 0.28, 0);
  }

  // 3.4 POSTES_CABECERA y POSTES_INTERNOS
  for (const post of snapshot.structure.posts) {
    const isHeavy = post.role === 'corner' || post.role === 'header';
    const layer = isHeavy ? 'POSTES_CABECERA' : 'POSTES_INTERNOS';
    const radiusM = Math.max(0.06, (post.diameterCm / 100) * 0.5);
    pushCircle(out, layer, post.pos, radiusM);
    pushText(
      out,
      layer,
      { x: post.pos.x + 0.16, y: post.pos.y + 0.2 },
      `${post.id} (${post.totalLengthM.toFixed(2)}m)`,
      0.26,
      0,
    );
  }

  // 3.5 CABLES_ESTRUCTURA: cables principales y tensores
  for (const wire of snapshot.structure.primaryWires) {
    pushLine(out, 'CABLES_ESTRUCTURA', wire.from, wire.to);
  }
  for (const anc of snapshot.structure.anchors) {
    pushLine(out, 'CABLES_ESTRUCTURA', anc.postPos, anc.anchorPos);
    pushCircle(out, 'CABLES_ESTRUCTURA', anc.anchorPos, 0.12);
  }

  // 3.6 CURVAS_NIVEL (con cota Z real en metros)
  if (!snapshot.contourAnalysis.isFlatTerrain) {
    for (const ctr of snapshot.contourAnalysis.contours) {
      pushLwPolyline(
        out,
        'CURVAS_NIVEL',
        ctr.points.map((p) => ({ x: p.x, y: p.y })),
        ctr.isClosed,
        ctr.elevationM,
      );
      if (ctr.isMajor) {
        pushText(
          out,
          'CURVAS_NIVEL',
          { x: ctr.labelPoint.x, y: ctr.labelPoint.y },
          ctr.label,
          0.26,
          -ctr.labelAngleDeg,
        );
      }
    }
  }

  // 3.7 RIEGO_MATRIZ y RIEGO_LATERALES (si el usuario tiene riego activo/incluido)
  if (snapshot.showIrrigationInCad || snapshot.includeIrrigationInBudget) {
    const ir = snapshot.irrigation;
    pushCircle(out, 'RIEGO_MATRIZ', ir.resolvedSourcePos, 0.55);
    pushText(
      out,
      'RIEGO_MATRIZ',
      { x: ir.resolvedSourcePos.x + 0.65, y: ir.resolvedSourcePos.y },
      `TANQUE ${ir.bom.recommendedTankLiters}L (+${ir.config.tankElevationMeters.toFixed(1)}m)`,
      0.34,
      0,
    );
    if (ir.feederLineLocal.length >= 2) {
      pushLwPolyline(out, 'RIEGO_MATRIZ', ir.feederLineLocal, false, 0);
    }
    if (ir.headerLineLocal.length >= 2) {
      pushLwPolyline(out, 'RIEGO_MATRIZ', ir.headerLineLocal, false, 0);
    }
    for (const lat of ir.laterals) {
      pushLwPolyline(out, 'RIEGO_LATERALES', lat.pointsLocal, false, 0);
    }
  }

  // 3.8 DRENAJE_SUGERIDO (si existen corredores de zanja detectados)
  if (!snapshot.flowAnalysis.isFlatTerrain) {
    for (const trench of snapshot.flowAnalysis.drainageTrenches) {
      pushLwPolyline(out, 'DRENAJE_SUGERIDO', trench.pointsLocal, false, 0);
    }
  }

  out.push('0', 'ENDSEC', '0', 'EOF');
  return `${out.join('\r\n')}\r\n`;
}

export function downloadDxfFile(snapshot: EngineeringProjectSnapshot): void {
  const content = buildDxfContent(snapshot);
  const blob = new Blob([content], { type: 'application/dxf;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugifyFilename(snapshot.plotName)}.dxf`;
  a.click();
  URL.revokeObjectURL(url);
}

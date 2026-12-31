export interface GpsCoord {
  lat: number;
  lng: number;
}

export interface EnuPoint {
  east: number;
  north: number;
}

/**
 * Coordenadas cartesianas locales en metros para replanteo en campo:
 * - Origen (0, 0) en P1.
 * - Eje +X alineado al borde P1 -> P2.
 * - Eje +Y perpendicular hacia el interior del lote (hacia abajo/Sur-Suroeste en el plano 2D).
 */
export interface Point2D {
  x: number;
  y: number;
}

export type VertexId = 'P1' | 'P2' | 'P3' | 'P4';

export interface GpsVertexSeed {
  id: VertexId;
  shortLabel: string;
  photoRef: string;
  cardinalHint: string;
  gps: GpsCoord;
}

export interface PlotVertex {
  id: VertexId;
  shortLabel: string;
  photoRef: string;
  cardinalHint: string;
  /** Posición local en metros en el plano de replanteo */
  pos: Point2D;
  /** Coordenada geográfica equivalente proyectada inversamente */
  gps: GpsCoord;
}

export interface LocalFrame {
  originGps: GpsCoord;
  /** Metros por grado de latitud en la latitud de origen (elipsoide WGS84) */
  metersPerDegLat: number;
  /** Metros por grado de longitud en la latitud de origen (elipsoide WGS84) */
  metersPerDegLng: number;
  /** Vector unitario del eje +X local expresado en coordenadas ENU (Este, Norte) */
  xAxisEnu: EnuPoint;
  /** Vector unitario del eje +Y local expresado en coordenadas ENU (perpendicular a la derecha de +X) */
  yAxisEnu: EnuPoint;
  /** Azimut geográfico del eje +X (borde P1 -> P2) en grados desde el Norte (0° = N, 90° = E) */
  baselineAzimuthDeg: number;
}

export interface EdgeMetrics {
  index: number;
  fromId: string;
  toId: string;
  length: number;
  midpoint: Point2D;
  /** Ángulo en radianes en el plano 2D local (Y hacia abajo) */
  angleRad: number;
  /** Azimut geográfico real en grados desde el Norte */
  azimuthDeg: number;
}

export interface VertexAngleMetrics {
  vertexId: string;
  /** Ángulo interno real en grados (soporta ángulos cóncavos > 180°) */
  angleDeg: number;
  /** Ángulo inicial para arco SVG (radianes) */
  startAngleRad: number;
  /** Barrido angular en sentido horario SVG (radianes) */
  sweepRad: number;
  /** Vector unitario bisectriz apuntando hacia el interior del polígono */
  bisectorUnit: Point2D;
}

export interface DiagonalMetrics {
  id: string;
  fromIndex: number;
  toIndex: number;
  fromId: string;
  toId: string;
  length: number;
  midpoint: Point2D;
}

export interface BoundingBox2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export interface PolygonMetrics {
  areaM2: number;
  areaHa: number;
  signedArea: number;
  perimeterM: number;
  centroid: Point2D;
  edges: EdgeMetrics[];
  angles: VertexAngleMetrics[];
  diagonals: DiagonalMetrics[];
  isConvex: boolean;
  isSelfIntersecting: boolean;
  angleSumDeg: number;
  bounds: BoundingBox2D;
}

export interface TriangulationInput {
  s12: number;
  s23: number;
  s34: number;
  s41: number;
  d13: number;
}

export type TriangulationResult =
  | { ok: true; points: [Point2D, Point2D, Point2D, Point2D] }
  | { ok: false; error: string };

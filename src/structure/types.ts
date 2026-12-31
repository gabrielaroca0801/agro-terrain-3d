import type { Point2D } from '../geo';

/**
 * Tipos base para el Paso 2/3: cálculo estructural del emparrado (techado de alambre):
 * postes esquineros, perimetrales, internos, tensores/vientos y red de alambres.
 */
export type PostRole = 'corner' | 'perimeter' | 'interior';

export interface PostSpec {
  id: string;
  role: PostRole;
  pos: Point2D;
  /** Altura útil sobre el terreno (m), típico 2.0 - 2.3 m */
  heightM: number;
  /** Profundidad de enterrado (m) */
  embedDepthM: number;
}

export interface GuyWireAnchor {
  id: string;
  postId: string;
  anchorPos: Point2D;
  tensionKgf: number;
}

export interface WireSpan {
  id: string;
  kind: 'perimeter_cable' | 'primary_wire' | 'secondary_mesh';
  from: Point2D;
  to: Point2D;
  gaugeBwg: number;
  lengthM: number;
}

export interface TrellisStructureSummary {
  posts: PostSpec[];
  anchors: GuyWireAnchor[];
  wires: WireSpan[];
  estimatedCanopyLoadKg: number;
}

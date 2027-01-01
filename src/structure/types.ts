import type { Point2D } from '../geo';
import type { SupportSystemType } from '../layout';

export type PostRole = 'corner' | 'header' | 'perimeter' | 'interior';

export type StructuralStatus = 'ok' | 'warning' | 'critical';

export interface StructureConfig {
  /** Sistema de soporte según cultivo: emparrado completo, espaldera por surco o sin estructura */
  supportSystem?: SupportSystemType;
  /** Separación máxima entre postes perimetrales intermedios (4.0 - 6.0 m) */
  perimeterPostSpacingM: number;
  /** Vano máximo permitido entre postes internos sobre el surco (4.0 - 6.0 m) */
  interiorMaxSpanM: number;
  /** Profundidad de enterrado de los postes (0.60 - 0.80 m) */
  embedDepthM: number;
  /** Altura libre del techo de alambre sobre el terreno (2.00 - 2.20 m) */
  canopyHeightM: number;
  /** Espaciamiento de la malla secundaria calibre 14/16 del techo (m, por defecto 0.60 m) */
  secondaryMeshSpacingM: number;
  /** Peso estimado por planta adulta con fruta mojada (kg/planta, por defecto 50 kg) */
  plantWeightKg: number;
  /** Distancia horizontal desde el poste hasta el anclaje del tensor/viento (m) */
  guyWireOffsetM: number;
}

export interface PostSpec {
  id: string;
  role: PostRole;
  pos: Point2D;
  /** Diámetro recomendado del poste en cm (esquina/cabecera más gruesos) */
  diameterCm: number;
  /** Altura libre sobre el terreno (m) — en techo nivelado crece cuesta abajo */
  heightM: number;
  /** Profundidad de enterrado (m) */
  embedDepthM: number;
  /** Longitud total del poste = heightM + embedDepthM (m) */
  totalLengthM: number;
  /** Elevación del terreno en la base del poste respecto al centroide del lote (m) */
  groundY: number;
  /** Elevación del techo de alambre en la cabeza del poste (m) */
  roofY: number;
  /** Índice del surco si pertenece a un surco de cultivo */
  rowIndex: number | null;
  /** Área tributaria estimada del techo soportada por este poste (m²) */
  tributaryAreaM2: number;
  /** Carga vertical aproximada soportada por el poste (kg) */
  loadKg: number;
  /** Estado estructural según carga crítica */
  status: StructuralStatus;
}

export interface GuyWireAnchor {
  id: string;
  postId: string;
  postPos: Point2D;
  anchorPos: Point2D;
  /** Longitud real diagonal del cable tensor desde la cabeza del poste hasta el anclaje (m) */
  cableLengthM: number;
  /** Tensión estimada de trabajo en kgf */
  tensionKgf: number;
}

export type WireKind = 'perimeter_cable' | 'primary_wire' | 'secondary_mesh';

export interface WireSpan {
  id: string;
  kind: WireKind;
  fromPostId?: string;
  toPostId?: string;
  from: Point2D;
  to: Point2D;
  gaugeBwg: number;
  lengthM: number;
  /** Carga tributaria asignada a este tramo de alambre principal (kg) */
  carriedLoadKg: number;
  /** Tensión horizontal estimada en el cable principal asumiendo 5% de flecha (kgf) */
  estimatedTensionKgf: number;
  /** Estado estructural del tramo */
  status: StructuralStatus;
  /** Motivo de alerta crítica si aplica */
  alertReason?: string;
}

export interface StructuralAlert {
  id: string;
  targetType: 'post' | 'span';
  targetId: string;
  severity: 'warning' | 'critical';
  message: string;
  suggestion: string;
}

export interface TrellisStructureSummary {
  config: StructureConfig;
  posts: PostSpec[];
  anchors: GuyWireAnchor[];
  primaryWires: WireSpan[];
  secondaryWires: WireSpan[];
  alerts: StructuralAlert[];
  stats: {
    totalPosts: number;
    cornerPosts: number;
    headerPosts: number;
    perimeterPosts: number;
    interiorPosts: number;
    totalAnchors: number;
    primaryWireTotalM: number;
    secondaryWireTotalM: number;
    guyWireTotalM: number;
    totalCanopyLoadKg: number;
    maxPostLoadKg: number;
    maxSpanM: number;
    maxSpanLoadKg: number;
    criticalPostCount: number;
    criticalSpanCount: number;
    hasCriticalAlerts: boolean;
    postsAdjustedByObstacles: number;
    minPostLengthM: number;
    maxPostLengthM: number;
  };
}

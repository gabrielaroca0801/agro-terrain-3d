import {
  distance2D,
  localToGps,
  polygonSignedArea,
  type GpsCoord,
  type LocalFrame,
  type PlotVertex,
  type Point2D,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';
import type { PostRole, TrellisStructureSummary } from './types';

export type StakingFilter = 'all' | 'posts' | 'plants';

export type StakingCategory = 'post' | 'plant';

export interface StakingRow {
  id: string;
  category: StakingCategory;
  typeLabel: string;
  detail: string;
  /** Avance a lo largo de la línea base P1 -> P2 (m) */
  avanceBaselineM: number;
  /** Entrada perpendicular a 90° hacia adentro del lote (m) */
  entradaPerpM: number;
  /** Distancia directa en línea recta desde P1 (Foto 2) en metros */
  distFromP1M: number;
  /** Distancia directa en línea recta desde P2 (Foto 1) en metros */
  distFromP2M: number;
  /** Coordenada geográfica proyectada inversamente */
  gps: GpsCoord;
  /** Posición local en metros */
  pos: Point2D;
  /** Indica alerta crítica (poste sobrecargado o planta con riesgo de sombra) */
  hasAlert: boolean;
}

export interface StakingTableResult {
  baselineLengthM: number;
  p1Pos: Point2D;
  p2Pos: Point2D;
  rows: StakingRow[];
  postCount: number;
  plantCount: number;
}

export interface BillOfMaterials {
  /** Postes gruesos: esquinas + cabeceras de surco (Ø 15–16 cm) */
  heavyPostsCount: number;
  cornerPostsCount: number;
  headerPostsCount: number;
  /** Postes medianos: perimetrales intermedios + internos de soporte (Ø 11–13 cm) */
  mediumPostsCount: number;
  perimeterPostsCount: number;
  interiorPostsCount: number;
  totalPostsCount: number;
  postTotalLengthM: number;
  /** Alambre galvanizado calibre 12 (perímetro + cargues + tensores) */
  wire12NetM: number;
  wire12WithWasteM: number;
  wire12ApproxKg: number;
  /** Alambre galvanizado calibre 14/16 para tejido del techo cada 60 cm */
  wire1416NetM: number;
  wire1416WithWasteM: number;
  wire1416ApproxKg: number;
  /** Anclajes / muertos para tensores */
  anchorsCount: number;
  /** Grapas galvanizadas estimadas (unidades y kg aprox.) */
  staplesCount: number;
  staplesApproxKg: number;
  /** Piola / fibra agrícola para tutoreo de plántulas activas */
  activePlantsCount: number;
  twineNetM: number;
  twineWithWasteM: number;
}

const POST_ROLE_LABELS: Record<PostRole, string> = {
  corner: 'Poste esquinero',
  header: 'Poste cabecera',
  perimeter: 'Poste perimetral',
  interior: 'Poste interno',
};

/**
 * Calcula la tabla exacta de replanteo para campo tomando P1 (Foto 2) como origen (0,0)
 * y el borde P1 -> P2 (Foto 2 hacia Foto 1) como línea base, incluyendo triangulación directa
 * desde P1 y P2 y coordenada GPS inversa.
 */
export function computeStakingTable(
  vertices: PlotVertex[],
  frame: LocalFrame,
  layout: PlantingLayoutResult,
  structure: TrellisStructureSummary,
): StakingTableResult {
  const p1 = vertices[0]?.pos ?? { x: 0, y: 0 };
  const p2 = vertices[1]?.pos ?? { x: 1, y: 0 };
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const baselineLengthM = Math.hypot(dx, dy);

  const ux = baselineLengthM > 1e-6 ? dx / baselineLengthM : 1;
  const uy = baselineLengthM > 1e-6 ? dy / baselineLengthM : 0;

  // En coordenadas Y-abajo, si el polígono es horario (signedArea >= 0), la perpendicular
  // hacia adentro del lote respecto a P1 -> P2 es (-uy, ux).
  const signedArea = polygonSignedArea(vertices.map((v) => v.pos));
  const isClockwise = signedArea >= 0;
  const vx = isClockwise ? -uy : uy;
  const vy = isClockwise ? ux : -ux;

  const projectPoint = (pt: Point2D) => {
    const relX = pt.x - p1.x;
    const relY = pt.y - p1.y;
    return {
      avanceBaselineM: relX * ux + relY * uy,
      entradaPerpM: relX * vx + relY * vy,
      distFromP1M: distance2D(pt, p1),
      distFromP2M: distance2D(pt, p2),
      gps: localToGps(pt, frame),
    };
  };

  const rows: StakingRow[] = [];

  for (const post of structure.posts) {
    const proj = projectPoint(post.pos);
    rows.push({
      id: post.id,
      category: 'post',
      typeLabel: POST_ROLE_LABELS[post.role],
      detail: `Ø${post.diameterCm}cm · ${post.totalLengthM.toFixed(2)}m · ${post.loadKg.toFixed(0)}kg`,
      avanceBaselineM: proj.avanceBaselineM,
      entradaPerpM: proj.entradaPerpM,
      distFromP1M: proj.distFromP1M,
      distFromP2M: proj.distFromP2M,
      gps: proj.gps,
      pos: post.pos,
      hasAlert: post.status === 'critical',
    });
  }

  const activePlants = layout.plants.filter((p) => p.active);
  for (const plant of activePlants) {
    const proj = projectPoint(plant.pos);
    rows.push({
      id: plant.code,
      category: 'plant',
      typeLabel: plant.species === 'maracuya' ? 'Planta maracuyá' : 'Planta granadilla',
      detail: `Surco ${plant.rowIndex + 1}${plant.isMoved ? ` · +${plant.manualShiftCm}cm` : ''}`,
      avanceBaselineM: proj.avanceBaselineM,
      entradaPerpM: proj.entradaPerpM,
      distFromP1M: proj.distFromP1M,
      distFromP2M: proj.distFromP2M,
      gps: proj.gps,
      pos: plant.pos,
      hasAlert: plant.overlapSeverity !== 'none',
    });
  }

  return {
    baselineLengthM,
    p1Pos: p1,
    p2Pos: p2,
    rows,
    postCount: structure.posts.length,
    plantCount: activePlants.length,
  };
}

/**
 * Calcula en tiempo real la Lista de Materiales (BOM) con 10% de desperdicio para alambres y piola.
 */
export function computeBillOfMaterials(
  layout: PlantingLayoutResult,
  structure: TrellisStructureSummary,
): BillOfMaterials {
  const { stats, config } = structure;

  const heavyPostsCount = stats.cornerPosts + stats.headerPosts;
  const mediumPostsCount = stats.perimeterPosts + stats.interiorPosts;
  const totalPostsCount = stats.totalPosts;
  const postTotalLengthM = Number((config.canopyHeightM + config.embedDepthM).toFixed(2));

  // Alambre calibre 12: cables principales (perímetro + cargues) + tensores diagonales + 10% amarres
  const wire12NetM = stats.primaryWireTotalM + stats.guyWireTotalM;
  const wire12WithWasteM = wire12NetM * 1.1;
  // Peso aproximado alambre galvanizado BWG 12 (Ø 2.77 mm ≈ 0.0473 kg/m)
  const wire12ApproxKg = wire12WithWasteM * 0.0473;

  // Alambre calibre 14/16: tejido del techo cada 60 cm + 10% desperdicio
  const wire1416NetM = stats.secondaryWireTotalM;
  const wire1416WithWasteM = wire1416NetM * 1.1;
  // Peso promedio entre BWG 14 (0.0274 kg/m) y BWG 16 (0.0168 kg/m) ≈ 0.022 kg/m
  const wire1416ApproxKg = wire1416WithWasteM * 0.022;

  // Grapas galvanizadas estimadas (amarre de cables y tensores a postes + 15% repuesto)
  const rawStaples =
    heavyPostsCount * 6 + stats.perimeterPosts * 4 + stats.interiorPosts * 3 + stats.totalAnchors * 2;
  const staplesCount = Math.ceil((rawStaples * 1.15) / 10) * 10;
  // Aproximadamente 180 grapas de 1.5" por kilogramo
  const staplesApproxKg = staplesCount / 180;

  // Piola agrícola para guiar cada plántula activa: altura techo + 0.65 m (nudos base y techo) + 10%
  const activePlantsCount = layout.stats.activeCount;
  const twinePerPlantM = config.canopyHeightM + 0.65;
  const twineNetM = activePlantsCount * twinePerPlantM;
  const twineWithWasteM = twineNetM * 1.1;

  return {
    heavyPostsCount,
    cornerPostsCount: stats.cornerPosts,
    headerPostsCount: stats.headerPosts,
    mediumPostsCount,
    perimeterPostsCount: stats.perimeterPosts,
    interiorPostsCount: stats.interiorPosts,
    totalPostsCount,
    postTotalLengthM,
    wire12NetM,
    wire12WithWasteM,
    wire12ApproxKg,
    wire1416NetM,
    wire1416WithWasteM,
    wire1416ApproxKg,
    anchorsCount: stats.totalAnchors,
    staplesCount,
    staplesApproxKg,
    activePlantsCount,
    twineNetM,
    twineWithWasteM,
  };
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Genera el contenido CSV (con BOM UTF-8 para compatibilidad directa con Excel en español).
 */
export function generateStakingCsv(rows: StakingRow[]): string {
  const header = [
    'ID',
    'Categoria',
    'Tipo',
    'Avance_P1_P2_m',
    'Entrada_90deg_m',
    'Dist_desde_P1_m',
    'Dist_desde_P2_m',
    'Latitud_GPS',
    'Longitud_GPS',
    'Detalle',
  ];

  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [
        r.id,
        r.category === 'post' ? 'Poste' : 'Planta',
        r.typeLabel,
        r.avanceBaselineM.toFixed(2),
        r.entradaPerpM.toFixed(2),
        r.distFromP1M.toFixed(2),
        r.distFromP2M.toFixed(2),
        r.gps.lat.toFixed(7),
        r.gps.lng.toFixed(7),
        r.detail,
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];

  return `\uFEFF${lines.join('\r\n')}`;
}

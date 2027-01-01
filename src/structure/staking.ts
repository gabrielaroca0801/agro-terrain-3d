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
  const customCropLabel =
    layout.config.cropZoneMode === 'split_blocks' ? null : layout.config.cropName;
  for (const plant of activePlants) {
    const proj = projectPoint(plant.pos);
    rows.push({
      id: plant.code,
      category: 'plant',
      typeLabel:
        customCropLabel
          ? `Planta ${customCropLabel}`
          : plant.species === 'maracuya'
            ? 'Planta maracuyá'
            : 'Planta granadilla',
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

  // Piola agrícola para guiar cada plántula activa (0 si es cultivo sin estructura de alambre)
  const activePlantsCount = layout.stats.activeCount;
  const usesWireStructure =
    (config.supportSystem ?? layout.config.supportSystem ?? 'trellis') === 'trellis' ||
    (config.supportSystem ?? layout.config.supportSystem ?? 'trellis') === 'espaldera';
  const twinePerPlantM = usesWireStructure ? config.canopyHeightM + 0.65 : 0;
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
    staplesCount: usesWireStructure ? staplesCount : 0,
    staplesApproxKg: usesWireStructure ? staplesApproxKg : 0,
    activePlantsCount,
    twineNetM,
    twineWithWasteM,
  };
}

export type CurrencyCode = 'COP' | 'USD';

export interface BudgetUnitPrices {
  heavyPost: number;
  mediumPost: number;
  wire12Roll: number;
  wire1416Roll: number;
  anchor: number;
  staplesKg: number;
  twineRoll: number;
  seedling: number;
  laborDay: number;
}

export const COP_PER_USD = 4100;

export const DEFAULT_UNIT_PRICES_COP: BudgetUnitPrices = {
  heavyPost: 32000,
  mediumPost: 22000,
  wire12Roll: 185000, // Rollo 25 kg (~528 m)
  wire1416Roll: 175000, // Rollo 25 kg (~1.135 m)
  anchor: 12000,
  staplesKg: 14000,
  twineRoll: 12000, // Rollo 100 m piola agrícola
  seedling: 3500,
  laborDay: 65000, // Jornal rural Cauca
};

export const DEFAULT_UNIT_PRICES_USD: BudgetUnitPrices = {
  heavyPost: 8.0,
  mediumPost: 5.5,
  wire12Roll: 45.0,
  wire1416Roll: 42.5,
  anchor: 3.0,
  staplesKg: 3.5,
  twineRoll: 3.0,
  seedling: 0.9,
  laborDay: 16.0,
};

export type BudgetItemKey = keyof BudgetUnitPrices;

export interface BudgetLineItem {
  key: BudgetItemKey;
  label: string;
  spec: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface ProjectBudgetSummary {
  currency: CurrencyCode;
  items: BudgetLineItem[];
  totalCost: number;
  costPerPlant: number;
  costPerM2: number;
  estimatedLaborDays: number;
}

/**
 * Calcula el presupuesto económico estimado del montaje en COP o USD a partir del BOM real.
 */
export function computeProjectBudget(
  bom: BillOfMaterials,
  areaM2: number,
  currency: CurrencyCode,
  prices: BudgetUnitPrices,
): ProjectBudgetSummary {
  const wire12Rolls = bom.wire12WithWasteM > 1 ? Math.max(1, Math.ceil(bom.wire12ApproxKg / 25)) : 0;
  const wire1416Rolls =
    bom.wire1416WithWasteM > 1 ? Math.max(1, Math.ceil(bom.wire1416ApproxKg / 25)) : 0;
  const staplesKg = bom.staplesCount > 0 ? Math.max(1, Math.ceil(bom.staplesApproxKg)) : 0;
  const twineRolls = bom.twineWithWasteM > 1 ? Math.max(1, Math.ceil(bom.twineWithWasteM / 100)) : 0;

  // Jornales estimados: ahoyado/postes + tendido de alambres + siembra de plántulas
  const estimatedLaborDays = Math.max(
    1,
    Math.ceil(
      bom.totalPostsCount / 8 +
        (bom.wire12WithWasteM + bom.wire1416WithWasteM) / 450 +
        bom.activePlantsCount / 40,
    ),
  );

  const rawItems: Omit<BudgetLineItem, 'subtotal'>[] = [
    {
      key: 'heavyPost',
      label: 'Postes gruesos (esquinas y cabeceras)',
      spec: `Ø 15–16 cm × ${bom.postTotalLengthM.toFixed(2)} m`,
      unit: 'und.',
      quantity: bom.heavyPostsCount,
      unitPrice: prices.heavyPost,
    },
    {
      key: 'mediumPost',
      label: 'Postes medianos (internos y perimetrales)',
      spec: `Ø 11–13 cm × ${bom.postTotalLengthM.toFixed(2)} m`,
      unit: 'und.',
      quantity: bom.mediumPostsCount,
      unitPrice: prices.mediumPost,
    },
    {
      key: 'wire12Roll',
      label: 'Rollos alambre galv. cal. 12 (25 kg)',
      spec: `${Math.ceil(bom.wire12WithWasteM)} m (+10%) · ~${bom.wire12ApproxKg.toFixed(1)} kg`,
      unit: 'rollo',
      quantity: wire12Rolls,
      unitPrice: prices.wire12Roll,
    },
    {
      key: 'wire1416Roll',
      label: 'Rollos alambre cal. 14/16 techo (25 kg)',
      spec: `${Math.ceil(bom.wire1416WithWasteM)} m (+10%) · ~${bom.wire1416ApproxKg.toFixed(1)} kg`,
      unit: 'rollo',
      quantity: wire1416Rolls,
      unitPrice: prices.wire1416Roll,
    },
    {
      key: 'anchor',
      label: 'Anclajes / muertos para tensores',
      spec: 'Bloques enterrados + amarre',
      unit: 'und.',
      quantity: bom.anchorsCount,
      unitPrice: prices.anchor,
    },
    {
      key: 'staplesKg',
      label: 'Grapas galvanizadas 1.5"',
      spec: `~${bom.staplesCount} grapas (+15% repuesto)`,
      unit: 'kg',
      quantity: staplesKg,
      unitPrice: prices.staplesKg,
    },
    {
      key: 'twineRoll',
      label: 'Piola / fibra agrícola guía (100 m)',
      spec: `${Math.ceil(bom.twineWithWasteM)} m (+10% nudos)`,
      unit: 'rollo',
      quantity: twineRolls,
      unitPrice: prices.twineRoll,
    },
    {
      key: 'seedling',
      label: 'Plántulas de vivero',
      spec: `${bom.activePlantsCount} plantas activas en diseño`,
      unit: 'und.',
      quantity: bom.activePlantsCount,
      unitPrice: prices.seedling,
    },
    {
      key: 'laborDay',
      label: 'Jornales estimados (trazado, montaje y siembra)',
      spec: 'Mano de obra en campo',
      unit: 'jornal',
      quantity: estimatedLaborDays,
      unitPrice: prices.laborDay,
    },
  ];

  const items: BudgetLineItem[] = rawItems.map((it) => ({
    ...it,
    subtotal: Number((it.quantity * it.unitPrice).toFixed(2)),
  }));

  const totalCost = Number(items.reduce((sum, it) => sum + it.subtotal, 0).toFixed(2));
  const costPerPlant =
    bom.activePlantsCount > 0 ? Number((totalCost / bom.activePlantsCount).toFixed(2)) : 0;
  const costPerM2 = areaM2 > 0 ? Number((totalCost / areaM2).toFixed(2)) : 0;

  return {
    currency,
    items,
    totalCost,
    costPerPlant,
    costPerM2,
    estimatedLaborDays,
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

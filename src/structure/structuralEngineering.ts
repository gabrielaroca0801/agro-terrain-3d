/**
 * Ingeniería Estructural Avanzada y Optimizador de Corte de Madera/Guadua (Bloque 7):
 * a) Catenaria real de cables, tensión horizontal H, tensión máxima T_max y factor de seguridad FS >= 2.0.
 * b) Fuerza de tiro en cabeceras, ángulo de tensor y dimensionamiento de "muerto" (anclaje).
 * c) Evaluación de esbeltez de postes y carga lateral de viento.
 * d) Cutting Stock 1D determinista (First-Fit Decreasing) para varas comerciales de 3m, 4m o 6m.
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import type { PostSpec, StructuralStatus, TrellisStructureSummary } from './types';

export type WireCableSpecId = 'bwg12' | 'bwg10' | 'guaya_3_16';
export type CommercialPoleLengthM = 3.0 | 4.0 | 6.0;

export interface WireCableSpec {
  id: WireCableSpecId;
  label: string;
  shortLabel: string;
  /** Carga de rotura mínima certificada (kgf) */
  breakingLoadKgf: number;
  /** Peso propio lineal aproximado (kg/m) */
  unitWeightKgPerM: number;
}

export const WIRE_CABLE_SPECS: Record<WireCableSpecId, WireCableSpec> = {
  bwg12: {
    id: 'bwg12',
    label: 'Alambre Galv. Calibre 12 (~420 kgf)',
    shortLabel: 'Calibre 12',
    breakingLoadKgf: 420,
    unitWeightKgPerM: 0.0473,
  },
  bwg10: {
    id: 'bwg10',
    label: 'Alambre Galv. Calibre 10 (~650 kgf)',
    shortLabel: 'Calibre 10',
    breakingLoadKgf: 650,
    unitWeightKgPerM: 0.072,
  },
  guaya_3_16: {
    id: 'guaya_3_16',
    label: 'Guaya Acero 3/16" (~1.200 kgf)',
    shortLabel: 'Guaya 3/16"',
    breakingLoadKgf: 1200,
    unitWeightKgPerM: 0.105,
  },
};

export const COMMERCIAL_POLE_LENGTHS: readonly CommercialPoleLengthM[] = [3.0, 4.0, 6.0] as const;

export interface StructuralEngineeringConfig {
  wireSpecId: WireCableSpecId;
  /** Flecha permitida en porcentaje del vano (3% a 5%) */
  allowedSagPercent: number;
  /** Velocidad de ráfaga de diseño (0 a 90 km/h) */
  windSpeedKmh: number;
  /** Largo comercial de la vara/poste en depósito (3.0, 4.0 o 6.0 m) */
  commercialPoleLengthM: CommercialPoleLengthM;
}

export const DEFAULT_ENGINEERING_CONFIG: StructuralEngineeringConfig = {
  wireSpecId: 'bwg12',
  allowedSagPercent: 4.0,
  windSpeedKmh: 35,
  commercialPoleLengthM: 6.0,
};

export interface SpanCatenaryAnalysis {
  spanId: string;
  lengthM: number;
  verticalLoadKgPerM: number;
  windLoadKgPerM: number;
  resultantLoadKgPerM: number;
  /** Flecha real de catenaria (cm) */
  sagCm: number;
  /** Tensión horizontal en el centro del vano H (kgf) */
  horizontalTensionKgf: number;
  /** Tensión máxima en el apoyo T_max (kgf) */
  maxTensionKgf: number;
  /** Factor de seguridad = carga_rotura / T_max (requerido >= 2.0) */
  safetyFactor: number;
  status: StructuralStatus;
}

export interface PostSlendernessAnalysis {
  postId: string;
  role: PostSpec['role'];
  diameterCm: number;
  freeHeightM: number;
  embedDepthM: number;
  /** Relación de esbeltez λ = L / r_g (maderas/guadua recomendable < 120) */
  slendernessRatio: number;
  /** Empuje lateral de viento transferido a la cabeza del poste (kgf) */
  lateralWindForceKgf: number;
  /** Momento de vuelco en la base (kgf·m) */
  overturningMomentKgfM: number;
  /** Momento resistente aproximado del empotramiento en suelo franco (kgf·m) */
  embedResistanceKgfM: number;
  status: StructuralStatus;
  warningReason?: string;
}

export interface HeaderAnchorRecommendation {
  maxHeaderPullKgf: number;
  recommendedGuyAngleDeg: number;
  recommendedAnchorOffsetM: number;
  recommendedDeadmanDepthM: number;
  recommendedDeadmanSpec: string;
}

export interface WoodCutPiece {
  postId: string;
  role: PostSpec['role'];
  lengthM: number;
}

export interface WoodStockPolePlan {
  poleNumber: number;
  group: 'heavy' | 'medium';
  stockLengthM: CommercialPoleLengthM;
  cuts: WoodCutPiece[];
  usedLengthM: number;
  wasteLengthM: number;
  utilizationPct: number;
  /** Texto compacto ej. "Vara #1 (6.0 m): P-01 (2.85 m) + P-04 (2.75 m) → sobrante 0.40 m" */
  summaryText: string;
}

export interface CuttingStockResult {
  stockLengthM: CommercialPoleLengthM;
  heavyPoles: WoodStockPolePlan[];
  mediumPoles: WoodStockPolePlan[];
  heavyPolesCount: number;
  mediumPolesCount: number;
  totalCommercialPoles: number;
  totalPostPiecesCount: number;
  totalRequiredLengthM: number;
  totalPurchasedLengthM: number;
  totalWasteLengthM: number;
  wastePercent: number;
  /** Postes cuya longitud supera la vara comercial seleccionada */
  oversizedPosts: WoodCutPiece[];
}

export interface StructuralEngineeringReport {
  hasOverheadStructure: boolean;
  noStructureNotice?: string;
  config: StructuralEngineeringConfig;
  wireSpec: WireCableSpec;
  spans: SpanCatenaryAnalysis[];
  maxTensionKgf: number;
  maxHorizontalTensionKgf: number;
  maxSagCm: number;
  minSafetyFactor: number;
  overallStatus: StructuralStatus;
  unsafeSpanIds: string[];
  postEvaluations: PostSlendernessAnalysis[];
  unsafePostIds: string[];
  windPressureKgfPerM2: number;
  headerAnchor: HeaderAnchorRecommendation;
  cuttingStock: CuttingStockResult;
  recommendations: string[];
}

const SAW_KERF_M = 0.005; // 5 mm por corte de motosierra/serrucho

/**
 * Ejecuta First-Fit Decreasing (FFD) determinista sobre un conjunto de piezas de madera/guadua.
 */
function runFirstFitDecreasing(
  pieces: WoodCutPiece[],
  stockLengthM: CommercialPoleLengthM,
  group: 'heavy' | 'medium',
  startPoleNum = 1,
): { poles: WoodStockPolePlan[]; oversized: WoodCutPiece[] } {
  const sorted = [...pieces].sort((a, b) => {
    if (Math.abs(b.lengthM - a.lengthM) > 1e-4) return b.lengthM - a.lengthM;
    return a.postId.localeCompare(b.postId, undefined, { numeric: true });
  });

  interface OpenBin {
    cuts: WoodCutPiece[];
    usedM: number;
  }

  const bins: OpenBin[] = [];
  const oversized: WoodCutPiece[] = [];

  for (const piece of sorted) {
    if (piece.lengthM > stockLengthM + 1e-4) {
      oversized.push(piece);
      continue;
    }

    let placed = false;
    for (const bin of bins) {
      const kerf = bin.cuts.length > 0 ? SAW_KERF_M : 0;
      if (bin.usedM + kerf + piece.lengthM <= stockLengthM + 1e-4) {
        bin.cuts.push(piece);
        bin.usedM += kerf + piece.lengthM;
        placed = true;
        break;
      }
    }

    if (!placed) {
      bins.push({
        cuts: [piece],
        usedM: piece.lengthM,
      });
    }
  }

  const poles: WoodStockPolePlan[] = bins.map((bin, idx) => {
    const poleNumber = startPoleNum + idx;
    const usedRounded = Number(Math.min(stockLengthM, bin.usedM).toFixed(2));
    const wasteRounded = Number(Math.max(0, stockLengthM - bin.usedM).toFixed(2));
    const utilizationPct = Number(((usedRounded / stockLengthM) * 100).toFixed(1));
    const cutsText = bin.cuts
      .map((c) => `${c.postId} (${c.lengthM.toFixed(2)} m)`)
      .join(' + ');
    return {
      poleNumber,
      group,
      stockLengthM,
      cuts: bin.cuts,
      usedLengthM: usedRounded,
      wasteLengthM: wasteRounded,
      utilizationPct,
      summaryText: `Vara #${poleNumber} (${stockLengthM.toFixed(1)} m): ${cutsText} → sobrante ${wasteRounded.toFixed(2)} m`,
    };
  });

  return { poles, oversized };
}

/**
 * Optimiza el despiece de todos los postes del diseño en varas comerciales (3m, 4m o 6m)
 * separando postes gruesos (esquinas + cabeceras) de medianos (internos + perimetrales).
 */
export function optimizeWoodCuttingStock(
  posts: PostSpec[],
  stockLengthM: CommercialPoleLengthM,
): CuttingStockResult {
  const heavyPieces: WoodCutPiece[] = [];
  const mediumPieces: WoodCutPiece[] = [];

  for (const p of posts) {
    const piece: WoodCutPiece = {
      postId: p.id,
      role: p.role,
      lengthM: Number(p.totalLengthM.toFixed(2)),
    };
    if (p.role === 'corner' || p.role === 'header') {
      heavyPieces.push(piece);
    } else {
      mediumPieces.push(piece);
    }
  }

  const heavyRes = runFirstFitDecreasing(heavyPieces, stockLengthM, 'heavy', 1);
  const mediumRes = runFirstFitDecreasing(mediumPieces, stockLengthM, 'medium', 1);

  const totalCommercialPoles = heavyRes.poles.length + mediumRes.poles.length;
  const fittedPieces = [...heavyRes.poles, ...mediumRes.poles].flatMap((p) => p.cuts);
  const totalRequiredLengthM = Number(
    fittedPieces.reduce((sum, c) => sum + c.lengthM, 0).toFixed(2),
  );
  const totalPurchasedLengthM = Number((totalCommercialPoles * stockLengthM).toFixed(2));
  const totalWasteLengthM = Number(Math.max(0, totalPurchasedLengthM - totalRequiredLengthM).toFixed(2));
  const wastePercent =
    totalPurchasedLengthM > 0
      ? Number(((totalWasteLengthM / totalPurchasedLengthM) * 100).toFixed(1))
      : 0;

  return {
    stockLengthM,
    heavyPoles: heavyRes.poles,
    mediumPoles: mediumRes.poles,
    heavyPolesCount: heavyRes.poles.length,
    mediumPolesCount: mediumRes.poles.length,
    totalCommercialPoles,
    totalPostPiecesCount: posts.length,
    totalRequiredLengthM,
    totalPurchasedLengthM,
    totalWasteLengthM,
    wastePercent,
    oversizedPosts: [...heavyRes.oversized, ...mediumRes.oversized],
  };
}

/**
 * Ejecuta el análisis de ingeniería estructural avanzada:
 * catenaria real de alambres, carga de viento, esbeltez de postes y optimizador FFD de madera/guadua.
 */
export function computeStructuralEngineering(
  structure: TrellisStructureSummary,
  config: StructuralEngineeringConfig,
): StructuralEngineeringReport {
  const supportSystem = structure.config.supportSystem ?? 'trellis';
  const wireSpec = WIRE_CABLE_SPECS[config.wireSpecId];
  const cuttingStock = optimizeWoodCuttingStock(structure.posts, config.commercialPoleLengthM);

  const hasOverheadStructure =
    (supportSystem === 'trellis' || supportSystem === 'espaldera') && structure.posts.length > 0;

  if (!hasOverheadStructure) {
    return {
      hasOverheadStructure: false,
      noStructureNotice:
        'Sin estructura aérea: el cultivo seleccionado no requiere emparrado ni espaldera de alambre.',
      config,
      wireSpec,
      spans: [],
      maxTensionKgf: 0,
      maxHorizontalTensionKgf: 0,
      maxSagCm: 0,
      minSafetyFactor: 99,
      overallStatus: 'ok',
      unsafeSpanIds: [],
      postEvaluations: [],
      unsafePostIds: [],
      windPressureKgfPerM2: 0,
      headerAnchor: {
        maxHeaderPullKgf: 0,
        recommendedGuyAngleDeg: 45,
        recommendedAnchorOffsetM: 0,
        recommendedDeadmanDepthM: 0,
        recommendedDeadmanSpec: 'No aplica',
      },
      cuttingStock,
      recommendations: [],
    };
  }

  // Presión dinámica del viento q = 0.5 * rho * v² (rho = 1.225 kg/m³) en kgf/m²
  const vMs = Math.max(0, config.windSpeedKmh) / 3.6;
  const windPressurePa = 0.5 * 1.225 * vMs * vMs;
  const windPressureKgfPerM2 = Number((windPressurePa / 9.80665).toFixed(2));
  // Carga distribuida de viento sobre el borde/cortina de follaje por metro de cable (Cd=1.1, altura efectiva expuesta 0.42 m)
  const windLoadPerMeterKgf = Number((windPressureKgfPerM2 * 1.1 * 0.42).toFixed(2));

  const sagRatio = Math.max(0.02, Math.min(0.08, config.allowedSagPercent / 100));

  // 1. Catenaria y tensión en cada tramo principal
  const spans: SpanCatenaryAnalysis[] = [];
  const unsafeSpanIds: string[] = [];
  let maxTensionKgf = 0;
  let maxHorizontalTensionKgf = 0;
  let maxSagCm = 0;
  let minSafetyFactor = Infinity;

  // Mapa para acumular el tiro horizontal de cables sobre cada poste de cabecera/esquina
  const postPullMap = new Map<string, number>();

  for (const sp of structure.primaryWires) {
    const L = Math.max(0.5, sp.lengthM);
    const wVert = sp.carriedLoadKg / L + wireSpec.unitWeightKgPerM;
    const wWind = windLoadPerMeterKgf;
    const wResultant = Math.hypot(wVert, wWind);

    // Flecha objetivo f = sagRatio * L
    const targetSagM = Math.max(0.03, sagRatio * L);
    // Tensión horizontal H = w * L² / (8 * f)
    const H = (wResultant * L * L) / (8 * targetSagM);
    // Reacción vertical en el apoyo V = w * L / 2
    const V = (wResultant * L) * 0.5;
    // Tensión máxima en el apoyo T_max = sqrt(H² + V²)
    const Tmax = Math.hypot(H, V);

    // Flecha exacta de catenaria a * (cosh(L / (2a)) - 1) con a = H / w
    const catA = wResultant > 1e-4 ? H / wResultant : 1e6;
    const exactCatSagM =
      catA < 1e5 ? catA * (Math.cosh(L / (2 * catA)) - 1) : targetSagM;
    const sagCm = Number((exactCatSagM * 100).toFixed(1));

    const safetyFactor = Tmax > 0.1 ? Number((wireSpec.breakingLoadKgf / Tmax).toFixed(2)) : 99;
    const status: StructuralStatus =
      safetyFactor < 2.0 ? 'critical' : safetyFactor < 2.5 ? 'warning' : 'ok';

    if (status === 'critical') unsafeSpanIds.push(sp.id);
    if (Tmax > maxTensionKgf) maxTensionKgf = Tmax;
    if (H > maxHorizontalTensionKgf) maxHorizontalTensionKgf = H;
    if (sagCm > maxSagCm) maxSagCm = sagCm;
    if (safetyFactor < minSafetyFactor) minSafetyFactor = safetyFactor;

    if (sp.fromPostId) {
      postPullMap.set(sp.fromPostId, Math.max(postPullMap.get(sp.fromPostId) ?? 0, H));
    }
    if (sp.toPostId) {
      postPullMap.set(sp.toPostId, Math.max(postPullMap.get(sp.toPostId) ?? 0, H));
    }

    spans.push({
      spanId: sp.id,
      lengthM: Number(L.toFixed(2)),
      verticalLoadKgPerM: Number(wVert.toFixed(1)),
      windLoadKgPerM: Number(wWind.toFixed(1)),
      resultantLoadKgPerM: Number(wResultant.toFixed(1)),
      sagCm,
      horizontalTensionKgf: Number(H.toFixed(1)),
      maxTensionKgf: Number(Tmax.toFixed(1)),
      safetyFactor,
      status,
    });
  }

  if (!Number.isFinite(minSafetyFactor)) minSafetyFactor = 99;

  // 2. Fuerza de tiro en postes de cabecera y dimensionamiento de tensores / muertos
  let maxHeaderPullKgf = 0;
  for (const post of structure.posts) {
    if (post.role === 'corner' || post.role === 'header') {
      const pull = postPullMap.get(post.id) ?? maxHorizontalTensionKgf;
      if (pull > maxHeaderPullKgf) maxHeaderPullKgf = pull;
    }
  }
  if (maxHeaderPullKgf <= 0) maxHeaderPullKgf = maxHorizontalTensionKgf;

  const recommendedGuyAngleDeg = maxHeaderPullKgf > 300 ? 45 : 50;
  const canopyH = structure.config.canopyHeightM;
  const recommendedAnchorOffsetM = Number(
    (canopyH / Math.tan((recommendedGuyAngleDeg * Math.PI) / 180)).toFixed(2),
  );
  const recommendedDeadmanDepthM =
    maxHeaderPullKgf > 420 ? 1.1 : maxHeaderPullKgf > 260 ? 0.95 : 0.8;
  const recommendedDeadmanSpec =
    maxHeaderPullKgf > 420
      ? 'Bloque de concreto 45×25×25 cm o doble muerto con varilla corrugada'
      : maxHeaderPullKgf > 260
        ? 'Bloque de concreto 40×20×20 cm o tronco inmunizado Ø18×75 cm'
        : 'Tronco inmunizado Ø15×60 cm o piedra pesada enterrada';

  // 3. Evaluación de esbeltez de postes y resistencia al vuelco por viento
  const postEvaluations: PostSlendernessAnalysis[] = [];
  const unsafePostIds: string[] = [];

  for (const post of structure.posts) {
    const diameterM = post.diameterCm / 100;
    const radiusOfGyrationM = diameterM / 4; // Sección circular llena (conservador)
    const slendernessRatio = Number((post.heightM / Math.max(0.01, radiusOfGyrationM)).toFixed(1));

    // Área frontal tributaria expuesta al viento en cada poste
    const exposedAreaM2 = Math.max(0.8, Math.sqrt(Math.max(1, post.tributaryAreaM2)) * 0.45);
    const lateralWindForceKgf = Number((windPressureKgfPerM2 * 1.15 * exposedAreaM2).toFixed(1));
    const overturningMomentKgfM = Number((lateralWindForceKgf * post.heightM * 0.85).toFixed(1));

    // Capacidad resistente pasiva aproximada de suelo franco-arcilloso (Kp ≈ 3.0, gamma ≈ 1600 kg/m³)
    // M_res ≈ 0.5 * gamma * Kp * D * d^3 / 2 (con factor de trabajo 0.7)
    const embedResistanceKgfM = Number(
      (0.5 * 1600 * 3.0 * diameterM * Math.pow(post.embedDepthM, 3) * 0.35).toFixed(1),
    );

    const isHeader = post.role === 'corner' || post.role === 'header';
    // Los postes con tensor absorben gran parte del momento lateral mediante el anclaje
    const effectiveMoment = isHeader ? overturningMomentKgfM * 0.45 : overturningMomentKgfM;

    let status: StructuralStatus = post.status;
    let warningReason: string | undefined;

    if (slendernessRatio > 115) {
      status = 'critical';
      warningReason = `Esbeltez alta (λ=${slendernessRatio}): aumentar diámetro de poste o reducir altura libre.`;
    } else if (effectiveMoment > embedResistanceKgfM * 1.05) {
      status = 'critical';
      warningReason = `Empuje de viento (${config.windSpeedKmh} km/h) excede resistencia de enterrado (${post.embedDepthM.toFixed(2)} m): profundizar a 0.80 m o reforzar.`;
    } else if (slendernessRatio > 95 || effectiveMoment > embedResistanceKgfM * 0.8) {
      if (status === 'ok') status = 'warning';
      warningReason = `Margen justo frente a viento ${config.windSpeedKmh} km/h: vigilar compactación del suelo.`;
    }

    if (status === 'critical') unsafePostIds.push(post.id);

    postEvaluations.push({
      postId: post.id,
      role: post.role,
      diameterCm: post.diameterCm,
      freeHeightM: Number(post.heightM.toFixed(2)),
      embedDepthM: Number(post.embedDepthM.toFixed(2)),
      slendernessRatio,
      lateralWindForceKgf,
      overturningMomentKgfM: Number(effectiveMoment.toFixed(1)),
      embedResistanceKgfM,
      status,
      warningReason,
    });
  }

  // 4. Recomendaciones concretas accionables
  const recommendations: string[] = [];
  if (minSafetyFactor < 2.0) {
    const nextCable =
      config.wireSpecId === 'bwg12'
        ? 'Calibre 10 (650 kgf) o Guaya 3/16"'
        : config.wireSpecId === 'bwg10'
          ? 'Guaya 3/16" (1.200 kgf)'
          : 'reducir el vano máximo entre postes a 4.0 m';
    recommendations.push(
      `Factor de seguridad crítico (FS = ${minSafetyFactor.toFixed(2)} < 2.0) en ${unsafeSpanIds.length} tramos. Sube a ${nextCable} o reduce el vano interno.`,
    );
  } else {
    recommendations.push(
      `Cableado ${wireSpec.shortLabel} dentro de norma (FS mín = ${minSafetyFactor.toFixed(2)} ≥ 2.0 · Tmáx = ${maxTensionKgf.toFixed(0)} kgf).`,
    );
  }

  if (config.windSpeedKmh >= 45) {
    recommendations.push(
      `Ráfaga de diseño alta (${config.windSpeedKmh} km/h): instala tensores a ${recommendedGuyAngleDeg}° (${recommendedAnchorOffsetM.toFixed(1)} m desde la base) y muertos enterrados a ${recommendedDeadmanDepthM.toFixed(2)} m.`,
    );
  }

  if (cuttingStock.oversizedPosts.length > 0) {
    recommendations.push(
      `${cuttingStock.oversizedPosts.length} postes superan el largo comercial de ${config.commercialPoleLengthM.toFixed(1)} m (por desnivel del terreno). Selecciona varas de 4.0 m o 6.0 m.`,
    );
  } else {
    recommendations.push(
      `Corte optimizado (FFD): ${cuttingStock.totalCommercialPoles} varas de ${config.commercialPoleLengthM.toFixed(1)} m (${cuttingStock.heavyPolesCount} gruesas + ${cuttingStock.mediumPolesCount} medianas) con solo ${cuttingStock.wastePercent.toFixed(1)}% de desperdicio.`,
    );
  }

  const overallStatus: StructuralStatus =
    unsafeSpanIds.length > 0 || unsafePostIds.length > 0 || cuttingStock.oversizedPosts.length > 0
      ? 'critical'
      : minSafetyFactor < 2.5
        ? 'warning'
        : 'ok';

  return {
    hasOverheadStructure: true,
    config,
    wireSpec,
    spans,
    maxTensionKgf: Number(maxTensionKgf.toFixed(1)),
    maxHorizontalTensionKgf: Number(maxHorizontalTensionKgf.toFixed(1)),
    maxSagCm: Number(maxSagCm.toFixed(1)),
    minSafetyFactor: Number(minSafetyFactor.toFixed(2)),
    overallStatus,
    unsafeSpanIds,
    postEvaluations,
    unsafePostIds,
    windPressureKgfPerM2,
    headerAnchor: {
      maxHeaderPullKgf: Number(maxHeaderPullKgf.toFixed(1)),
      recommendedGuyAngleDeg,
      recommendedAnchorOffsetM,
      recommendedDeadmanDepthM,
      recommendedDeadmanSpec,
    },
    cuttingStock,
    recommendations,
  };
}

/**
 * Motor Hidráulico y Trazado Automático de Riego por Goteo (Bloque 7).
 * Ecuación de Hazen-Williams + factor de Christiansen + desnivel topográfico real 1:1.
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import {
  distance2D,
  getTerrainElevation,
  localToGps,
  type GpsCoord,
  type LocalFrame,
  type PlotVertex,
  type Point2D,
  type TerrainSlopeConfig,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';

export type MainPipeDiameterMm = 32 | 40 | 50;
export type LateralPipeDiameterMm = 16 | 20;
export type EmittersPerPlantOption = 1 | 2 | 4;
export type EmitterFlowLphOption = 2 | 4 | 8;
export type IrrigationZonesOption = 1 | 2 | 3 | 4;
export type TankAutonomyDaysOption = 1 | 2 | 3;

export interface IrrigationConfig {
  /** Posición manual del tanque / toma de agua; null = automático en el vértice más alto (o P1 si plano) */
  waterSourcePos: Point2D | null;
  /** Altura de la torre / base elevada del tanque sobre el nivel del suelo (0 a 8 m) */
  tankElevationMeters: number;
  /** Demanda hídrica diaria por planta (L/planta/día) */
  litersPerPlantDay: number;
  /** Número de goteros por planta (1, 2 o 4) */
  emittersPerPlant: EmittersPerPlantOption;
  /** Caudal nominal por gotero (2, 4 u 8 L/h) */
  emitterFlowLph: EmitterFlowLphOption;
  /** Diámetro nominal comercial de la tubería matriz PVC/PE (32, 40 o 50 mm) */
  mainPipeDiameterMm: MainPipeDiameterMm;
  /** Diámetro nominal comercial de la manguera lateral LDPE (16 o 20 mm) */
  lateralPipeDiameterMm: LateralPipeDiameterMm;
  /** Número de sectores / válvulas de riego simultáneos (1 a 4) */
  zonesCount: IrrigationZonesOption;
  /** Días de autonomía del tanque de reserva (1 a 3 días) */
  autonomyDays: TankAutonomyDaysOption;
  /** Presión mínima requerida en el gotero más crítico (5 m.c.a. baja presión u 8–10 m.c.a. estándar) */
  minOperatingPressureMca: number;
}

export const MAIN_PIPE_SPECS: Record<
  MainPipeDiameterMm,
  { label: string; inchLabel: string; innerDiameterMm: number; hazenWilliamsC: number }
> = {
  32: { label: '32 mm (1")', inchLabel: '1"', innerDiameterMm: 26.6, hazenWilliamsC: 145 },
  40: { label: '40 mm (1¼")', inchLabel: '1¼"', innerDiameterMm: 34.0, hazenWilliamsC: 145 },
  50: { label: '50 mm (1½")', inchLabel: '1½"', innerDiameterMm: 42.6, hazenWilliamsC: 150 },
};

export const LATERAL_PIPE_SPECS: Record<
  LateralPipeDiameterMm,
  { label: string; innerDiameterMm: number; hazenWilliamsC: number }
> = {
  16: { label: '16 mm LDPE', innerDiameterMm: 13.6, hazenWilliamsC: 140 },
  20: { label: '20 mm LDPE', innerDiameterMm: 17.2, hazenWilliamsC: 140 },
};

export const DEFAULT_IRRIGATION_CONFIG: IrrigationConfig = {
  waterSourcePos: null,
  tankElevationMeters: 2.0,
  litersPerPlantDay: 12.0,
  emittersPerPlant: 2,
  emitterFlowLph: 4,
  mainPipeDiameterMm: 32,
  lateralPipeDiameterMm: 16,
  zonesCount: 1,
  autonomyDays: 2,
  minOperatingPressureMca: 8.0,
};

/**
 * Sugiere la demanda hídrica diaria y goteros por planta según el cultivo activo y clima.
 */
export function getRecommendedCropIrrigationPreset(
  cropProfileId?: string,
  annualAvgTempC?: number | null,
  annualPrecipMm?: number | null,
): { litersPerPlantDay: number; emittersPerPlant: EmittersPerPlantOption; emitterFlowLph: EmitterFlowLphOption } {
  let baseLiters = 12.0;
  let emitters: EmittersPerPlantOption = 2;
  let flow: EmitterFlowLphOption = 4;

  switch (cropProfileId) {
    case 'maracuya':
    case 'granadilla':
      baseLiters = 12.0;
      emitters = 2;
      flow = 4;
      break;
    case 'aji_pique':
      baseLiters = 2.5;
      emitters = 1;
      flow = 2;
      break;
    case 'mora_uchuva':
      baseLiters = 6.0;
      emitters = 2;
      flow = 4;
      break;
    case 'cafe':
    case 'cafe_frutales':
      baseLiters = 10.0;
      emitters = 2;
      flow = 4;
      break;
    case 'aguacate':
      baseLiters = 35.0;
      emitters = 4;
      flow = 8;
      break;
    case 'citricos':
      baseLiters = 25.0;
      emitters = 4;
      flow = 4;
      break;
    default:
      baseLiters = 12.0;
      emitters = 2;
      flow = 4;
  }

  // Ajuste fino según clima real si está disponible (temperatura media / lluvia anual)
  let factor = 1.0;
  if (typeof annualAvgTempC === 'number' && Number.isFinite(annualAvgTempC)) {
    if (annualAvgTempC >= 25) factor += 0.15;
    else if (annualAvgTempC <= 15) factor -= 0.12;
  }
  if (typeof annualPrecipMm === 'number' && Number.isFinite(annualPrecipMm)) {
    if (annualPrecipMm < 1000) factor += 0.15;
    else if (annualPrecipMm > 2200) factor -= 0.1;
  }

  const adjusted = Math.max(1.0, Number((baseLiters * factor).toFixed(1)));
  return { litersPerPlantDay: adjusted, emittersPerPlant: emitters, emitterFlowLph: flow };
}

export interface IrrigationLateralLine {
  id: string;
  rowIndex: number;
  zoneIndex: number;
  tapPoint: Point2D;
  pointsLocal: Point2D[];
  pointsGps: GpsCoord[];
  lengthM: number;
  plantCount: number;
  emittersCount: number;
  flowLph: number;
  headLossM: number;
}

export interface IrrigationEmitterNode {
  plantSlotKey: string;
  plantCode: string;
  pos: Point2D;
  gps: GpsCoord;
  emittersCount: number;
  zoneIndex: number;
}

export type HydraulicStatusLevel = 'gravity_ok' | 'raise_tank' | 'pump_required';

export interface IrrigationBom {
  mainPipeDiameterMm: MainPipeDiameterMm;
  mainPipeLabel: string;
  mainPipeNetM: number;
  mainPipeWithWasteM: number;
  lateralPipeDiameterMm: LateralPipeDiameterMm;
  lateralPipeLabel: string;
  lateralPipeNetM: number;
  lateralPipeWithWasteM: number;
  emittersCount: number;
  emitterFlowLph: EmitterFlowLphOption;
  takeoffConnectorsCount: number;
  endPlugsCount: number;
  zoneValvesCount: number;
  filterCount: number;
  airValveCount: number;
  recommendedTankLiters: number;
  needsPump: boolean;
  recommendedPumpHp: number;
}

export interface IrrigationDesignResult {
  config: IrrigationConfig;
  /** Posición resuelta del tanque/toma (auto en vértice más alto o manual del usuario) */
  resolvedSourcePos: Point2D;
  resolvedSourceGps: GpsCoord;
  sourceGroundElevM: number;
  sourceIsAutoHighestVertex: boolean;
  sourceVertexLabel: string;
  /** Segmento de alimentación (tanque -> inicio de matriz) + tubería matriz perpendicular a surcos */
  feederLineLocal: Point2D[];
  feederLineGps: GpsCoord[];
  headerLineLocal: Point2D[];
  headerLineGps: GpsCoord[];
  laterals: IrrigationLateralLine[];
  emitters: IrrigationEmitterNode[];
  /** Parámetros hidráulicos calculados */
  hydraulics: {
    activePlantsCount: number;
    activeRowsCount: number;
    dailyIrrigationMinutes: number;
    dailyTotalWaterLiters: number;
    totalFlowLph: number;
    totalFlowLs: number;
    zoneFlowLph: number;
    zoneFlowLs: number;
    mainHeadLossM: number;
    criticalLateralHeadLossM: number;
    minorLossesM: number;
    totalHeadLossM: number;
    /** Desnivel estático del terreno ΔH = cota_tanque_suelo - cota_planta_crítica (m) */
    terrainElevationDeltaM: number;
    /** Carga estática total (incluyendo torre del tanque) hasta el gotero crítico (m) */
    totalStaticHeadM: number;
    /** Presión disponible por gravedad en el gotero más desfavorable */
    criticalPressureMca: number;
    criticalPressurePsi: number;
    criticalPlantCode: string | null;
    criticalPlantPos: Point2D | null;
    status: HydraulicStatusLevel;
    statusLabel: string;
    statusDetail: string;
    recommendedExtraTankHeightM: number;
    /** Altura Dinámica Total (m) y potencia sugerida (HP) si requiere motobomba */
    adtMeters: number;
    requiredHydraulicHp: number;
    recommendedPumpHp: number;
    recommendedTankLiters: number;
  };
  bom: IrrigationBom;
}

const COMMERCIAL_TANK_SIZES_L = [500, 1000, 2000, 2500, 5000, 10000, 15000, 20000] as const;
const COMMERCIAL_PUMP_HPS = [0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 5.0] as const;

/**
 * Ecuación exacta de Hazen-Williams (SI):
 * hf = 10.67 * L * Q^1.852 / (C^1.852 * D^4.87)
 * @param lengthM Longitud de tubería (m)
 * @param flowLph Caudal (L/h)
 * @param innerDiameterMm Diámetro interno real (mm)
 * @param hazenC Coeficiente C de Hazen-Williams (140–150)
 */
export function computeHazenWilliamsHeadLossM(
  lengthM: number,
  flowLph: number,
  innerDiameterMm: number,
  hazenC: number,
): number {
  if (lengthM <= 0 || flowLph <= 0 || innerDiameterMm <= 0 || hazenC <= 0) return 0;
  const qM3s = flowLph / 3_600_000;
  const dM = innerDiameterMm / 1000;
  const hf = (10.67 * lengthM * Math.pow(qM3s, 1.852)) / (Math.pow(hazenC, 1.852) * Math.pow(dM, 4.87));
  return Number.isFinite(hf) ? hf : 0;
}

/**
 * Factor de reducción de Christiansen F para laterales con N salidas equidistantes (m = 1.852).
 * Para laterales típicos (10–30 salidas), F ≈ 0.36–0.40.
 */
export function computeChristiansenFactor(outletsCount: number): number {
  if (outletsCount <= 1) return 1.0;
  const m = 1.852;
  const f = 1 / (m + 1) + 1 / (2 * outletsCount) + Math.sqrt(m - 1) / (6 * outletsCount * outletsCount);
  return Math.max(0.35, Math.min(1.0, f));
}

function roundUpCommercialTankLiters(liters: number): number {
  if (liters <= 0) return 500;
  for (const sz of COMMERCIAL_TANK_SIZES_L) {
    if (liters <= sz) return sz;
  }
  return Math.ceil(liters / 5000) * 5000;
}

function roundUpCommercialPumpHp(hp: number): number {
  for (const c of COMMERCIAL_PUMP_HPS) {
    if (hp <= c) return c;
  }
  return Math.ceil(hp);
}

/**
 * Resuelve la ubicación por defecto del tanque: el vértice más alto del lote según la malla
 * topográfica activa (o P1 si el terreno es plano).
 */
export function resolveDefaultWaterSourcePos(
  vertices: PlotVertex[],
  centroid: Point2D,
  frame: LocalFrame,
  slopeConfig: TerrainSlopeConfig,
): { pos: Point2D; vertexLabel: string; groundElevM: number } {
  if (vertices.length === 0) {
    return { pos: { x: 0, y: 0 }, vertexLabel: 'P1', groundElevM: 0 };
  }
  let bestIdx = 0;
  let bestElev = getTerrainElevation(vertices[0].pos, centroid, frame, slopeConfig);
  let minElev = bestElev;
  let maxElev = bestElev;

  for (let i = 1; i < vertices.length; i++) {
    const elev = getTerrainElevation(vertices[i].pos, centroid, frame, slopeConfig);
    if (elev < minElev) minElev = elev;
    if (elev > maxElev) {
      maxElev = elev;
      bestElev = elev;
      bestIdx = i;
    }
  }

  // Si es plano, usar P1 por defecto
  if (maxElev - minElev < 0.02) {
    return {
      pos: { ...vertices[0].pos },
      vertexLabel: vertices[0].id,
      groundElevM: getTerrainElevation(vertices[0].pos, centroid, frame, slopeConfig),
    };
  }

  return {
    pos: { ...vertices[bestIdx].pos },
    vertexLabel: vertices[bestIdx].id,
    groundElevM: bestElev,
  };
}

/**
 * Ejecuta el diseño geométrico e hidráulico completo de la red de riego por goteo.
 */
export function computeIrrigationDesign(
  config: IrrigationConfig,
  vertices: PlotVertex[],
  centroid: Point2D,
  frame: LocalFrame,
  plantingLayout: PlantingLayoutResult,
  slopeConfig: TerrainSlopeConfig,
): IrrigationDesignResult {
  const defaultSource = resolveDefaultWaterSourcePos(vertices, centroid, frame, slopeConfig);
  const sourceIsAutoHighestVertex = config.waterSourcePos === null;
  const resolvedSourcePos = config.waterSourcePos ?? defaultSource.pos;
  const sourceVertexLabel = sourceIsAutoHighestVertex
    ? `${defaultSource.vertexLabel} (punto más alto)`
    : 'Ubicación manual';
  const resolvedSourceGps = localToGps(resolvedSourcePos, frame);
  const sourceGroundElevM = getTerrainElevation(resolvedSourcePos, centroid, frame, slopeConfig);

  const activePlants = plantingLayout.plants.filter((p) => p.active);
  const rowAngleRad = (plantingLayout.resolved.rowAngleDeg * Math.PI) / 180;
  const ux = Math.cos(rowAngleRad);
  const uy = Math.sin(rowAngleRad);
  const vx = -uy;
  const vy = ux;

  // Agrupar plantas activas por surco
  const rowsMap = new Map<number, typeof activePlants>();
  for (const p of activePlants) {
    const list = rowsMap.get(p.rowIndex);
    if (list) list.push(p);
    else rowsMap.set(p.rowIndex, [p]);
  }

  const rowGroups = Array.from(rowsMap.entries())
    .map(([rowIndex, pts]) => {
      const sorted = [...pts].sort((a, b) => a.pos.x * ux + a.pos.y * uy - (b.pos.x * ux + b.pos.y * uy));
      const vCoord =
        sorted.reduce((sum, p) => sum + (p.pos.x * vx + p.pos.y * vy), 0) / Math.max(1, sorted.length);
      return { rowIndex, plants: sorted, vCoord };
    })
    .sort((a, b) => a.vCoord - b.vCoord);

  // Determinar en qué extremo de los surcos ubicar la tubería matriz (el más cercano a la toma / más alto)
  let distMinEnd = 0;
  let distMaxEnd = 0;
  for (const rg of rowGroups) {
    const first = rg.plants[0].pos;
    const last = rg.plants[rg.plants.length - 1].pos;
    distMinEnd += distance2D(first, resolvedSourcePos);
    distMaxEnd += distance2D(last, resolvedSourcePos);
  }
  const headerAtMinU = distMinEnd <= distMaxEnd;

  const mainSpec = MAIN_PIPE_SPECS[config.mainPipeDiameterMm];
  const latSpec = LATERAL_PIPE_SPECS[config.lateralPipeDiameterMm];

  // Construir puntos de derivación (taps) sobre la matriz y laterales por cada surco activo
  const rawTapNodes: { rowGroup: (typeof rowGroups)[number]; tap: Point2D; orderedPlants: typeof activePlants }[] = [];
  for (const rg of rowGroups) {
    const orderedPlants = headerAtMinU ? rg.plants : [...rg.plants].reverse();
    const headPlant = orderedPlants[0].pos;
    const dirSign = headerAtMinU ? -1 : 1;
    // Pequeño desplazamiento de 0.35 m antes de la primera planta para el conector de derivación
    const tap: Point2D = {
      x: headPlant.x + ux * dirSign * 0.35,
      y: headPlant.y + uy * dirSign * 0.35,
    };
    rawTapNodes.push({ rowGroup: rg, tap, orderedPlants });
  }

  // Ordenar derivaciones a lo largo de la matriz empezando por el extremo más cercano al tanque
  if (rawTapNodes.length >= 2) {
    const dFirst = distance2D(resolvedSourcePos, rawTapNodes[0].tap);
    const dLast = distance2D(resolvedSourcePos, rawTapNodes[rawTapNodes.length - 1].tap);
    if (dLast < dFirst) {
      rawTapNodes.reverse();
    }
  }

  const headerLineLocal: Point2D[] = rawTapNodes.map((n) => n.tap);
  const headerLineGps: GpsCoord[] = headerLineLocal.map((pt) => localToGps(pt, frame));
  const feederLineLocal: Point2D[] =
    headerLineLocal.length > 0 ? [resolvedSourcePos, headerLineLocal[0]] : [resolvedSourcePos];
  const feederLineGps: GpsCoord[] = feederLineLocal.map((pt) => localToGps(pt, frame));

  const feederLengthM =
    feederLineLocal.length >= 2 ? distance2D(feederLineLocal[0], feederLineLocal[1]) : 0;
  let headerLengthM = 0;
  const cumulativeHeaderDistM: number[] = [];
  for (let i = 0; i < headerLineLocal.length; i++) {
    if (i > 0) {
      headerLengthM += distance2D(headerLineLocal[i - 1], headerLineLocal[i]);
    }
    cumulativeHeaderDistM.push(headerLengthM);
  }

  const mainPipeNetM = Number((feederLengthM + headerLengthM).toFixed(2));
  const mainPipeWithWasteM = Number((mainPipeNetM * 1.1).toFixed(2));

  // Caudales del sistema
  const activePlantsCount = activePlants.length;
  const activeRowsCount = rawTapNodes.length;
  const totalFlowLph = activePlantsCount * config.emittersPerPlant * config.emitterFlowLph;
  const totalFlowLs = totalFlowLph / 3600;
  const zoneFlowLph = totalFlowLph / config.zonesCount;
  const zoneFlowLs = zoneFlowLph / 3600;

  const flowPerPlantLph = Math.max(0.1, config.emittersPerPlant * config.emitterFlowLph);
  const dailyIrrigationMinutes = Number(((config.litersPerPlantDay / flowPerPlantLph) * 60).toFixed(0));
  const dailyTotalWaterLiters = Number((activePlantsCount * config.litersPerPlantDay).toFixed(1));
  const recommendedTankLiters = roundUpCommercialTankLiters(dailyTotalWaterLiters * config.autonomyDays);

  // Construir laterales, goteros y evaluar presión en cada planta para localizar el gotero crítico
  const laterals: IrrigationLateralLine[] = [];
  const emitters: IrrigationEmitterNode[] = [];
  let lateralPipeNetM = 0;

  // Pérdida en tramo de alimentación principal (tanque -> inicio de matriz)
  const hfFeederM = computeHazenWilliamsHeadLossM(
    feederLengthM,
    zoneFlowLph,
    mainSpec.innerDiameterMm,
    mainSpec.hazenWilliamsC,
  );
  // Factor de Christiansen para la matriz que reparte a varios surcos
  const headerChristiansenF = computeChristiansenFactor(Math.max(1, Math.ceil(activeRowsCount / config.zonesCount)));
  const hfHeaderTotalM =
    computeHazenWilliamsHeadLossM(
      headerLengthM,
      zoneFlowLph,
      mainSpec.innerDiameterMm,
      mainSpec.hazenWilliamsC,
    ) * headerChristiansenF;
  const mainHeadLossM = Number((hfFeederM + hfHeaderTotalM).toFixed(3));

  const tankWaterHeadElevM = sourceGroundElevM + config.tankElevationMeters;

  let worstPressureMca = Infinity;
  let criticalPlantCode: string | null = null;
  let criticalPlantPos: Point2D | null = null;
  let criticalPlantGroundElevM = sourceGroundElevM;
  let criticalLateralHeadLossM = 0;
  let criticalTotalHfM = 0;

  // Dividir surcos contiguos en sectores (1..4)
  const rowsPerZone = Math.max(1, Math.ceil(rawTapNodes.length / config.zonesCount));

  rawTapNodes.forEach((node, idx) => {
    const zoneIndex = Math.min(config.zonesCount - 1, Math.floor(idx / rowsPerZone));
    const pointsLocal: Point2D[] = [node.tap, ...node.orderedPlants.map((p) => p.pos)];
    const pointsGps: GpsCoord[] = pointsLocal.map((pt) => localToGps(pt, frame));

    let latLenM = 0;
    const distFromTapPerPlant: number[] = [];
    for (let k = 1; k < pointsLocal.length; k++) {
      latLenM += distance2D(pointsLocal[k - 1], pointsLocal[k]);
      distFromTapPerPlant.push(latLenM);
    }
    lateralPipeNetM += latLenM;

    const plantCount = node.orderedPlants.length;
    const emittersInRow = plantCount * config.emittersPerPlant;
    const rowFlowLph = emittersInRow * config.emitterFlowLph;
    const christiansenF = computeChristiansenFactor(emittersInRow);
    const latHeadLossM =
      computeHazenWilliamsHeadLossM(
        latLenM,
        rowFlowLph,
        latSpec.innerDiameterMm,
        latSpec.hazenWilliamsC,
      ) * christiansenF;

    laterals.push({
      id: `lat-r${node.rowGroup.rowIndex}`,
      rowIndex: node.rowGroup.rowIndex,
      zoneIndex,
      tapPoint: node.tap,
      pointsLocal,
      pointsGps,
      lengthM: Number(latLenM.toFixed(2)),
      plantCount,
      emittersCount: emittersInRow,
      flowLph: rowFlowLph,
      headLossM: Number(latHeadLossM.toFixed(3)),
    });

    // Fracción de pérdida en matriz hasta este surco
    const headerFrac = headerLengthM > 0.01 ? cumulativeHeaderDistM[idx] / headerLengthM : 0;
    const hfToTapM = hfFeederM + hfHeaderTotalM * headerFrac;

    node.orderedPlants.forEach((plant, pIdx) => {
      emitters.push({
        plantSlotKey: plant.slotKey,
        plantCode: plant.code,
        pos: plant.pos,
        gps: localToGps(plant.pos, frame),
        emittersCount: config.emittersPerPlant,
        zoneIndex,
      });

      const latFrac = latLenM > 0.01 ? distFromTapPerPlant[pIdx] / latLenM : 1;
      const hfPlantLateralM = latHeadLossM * latFrac;
      const hfFrictionHereM = hfToTapM + hfPlantLateralM;
      // Pérdidas localizadas (filtro de anillas 120 mesh + válvula + conectores ~0.8 m + 15% fricción)
      const hfMinorHereM = 0.8 + hfFrictionHereM * 0.15;
      const totalLossHereM = hfFrictionHereM + hfMinorHereM;

      const plantElevM = getTerrainElevation(plant.pos, centroid, frame, slopeConfig);
      const pressureHereMca = tankWaterHeadElevM - plantElevM - totalLossHereM;

      if (pressureHereMca < worstPressureMca) {
        worstPressureMca = pressureHereMca;
        criticalPlantCode = plant.code;
        criticalPlantPos = plant.pos;
        criticalPlantGroundElevM = plantElevM;
        criticalLateralHeadLossM = Number(latHeadLossM.toFixed(3));
        criticalTotalHfM = totalLossHereM;
      }
    });
  });

  if (!Number.isFinite(worstPressureMca)) {
    worstPressureMca = config.tankElevationMeters - 0.8;
    criticalTotalHfM = 0.8;
  }

  const lateralPipeNetRounded = Number(lateralPipeNetM.toFixed(2));
  const lateralPipeWithWasteM = Number((lateralPipeNetM * 1.1).toFixed(2));
  const minorLossesM = Number(Math.max(0.8, (mainHeadLossM + criticalLateralHeadLossM) * 0.15 + 0.8).toFixed(2));
  const totalHeadLossM = Number(criticalTotalHfM.toFixed(2));
  const terrainElevationDeltaM = Number((sourceGroundElevM - criticalPlantGroundElevM).toFixed(2));
  const totalStaticHeadM = Number((tankWaterHeadElevM - criticalPlantGroundElevM).toFixed(2));
  const criticalPressureMca = Number(worstPressureMca.toFixed(2));
  const criticalPressurePsi = Number((criticalPressureMca * 1.42233).toFixed(1));

  // Semáforo hidráulico (Gravedad vs Elevar Tanque vs Motobomba + ADT y HP)
  const minReqMca = config.minOperatingPressureMca;
  const pressureDeficitM = minReqMca - criticalPressureMca;

  // ADT = desnivel de impulsión positivo (si la planta crítica está más alta que el suelo del tanque) + pérdidas + presión trabajo + 1.5 m succión
  const uphillStaticM = Math.max(0, criticalPlantGroundElevM - sourceGroundElevM);
  const adtMeters = Number((uphillStaticM + totalHeadLossM + minReqMca + 1.5).toFixed(2));
  const pumpEfficiency = 0.55;
  const requiredHydraulicHp =
    zoneFlowLs > 0 ? Number(((zoneFlowLs * adtMeters) / (75 * pumpEfficiency)).toFixed(2)) : 0;
  const recommendedPumpHp = roundUpCommercialPumpHp(Math.max(0.25, requiredHydraulicHp));

  let status: HydraulicStatusLevel;
  let statusLabel: string;
  let statusDetail: string;
  let recommendedExtraTankHeightM = 0;

  if (pressureDeficitM <= 0) {
    status = 'gravity_ok';
    statusLabel = 'Gravedad suficiente ✓';
    statusDetail = `El gotero más crítico (${criticalPlantCode ?? 'lote'}) recibe ${criticalPressureMca.toFixed(1)} m.c.a. (${criticalPressurePsi.toFixed(1)} PSI), superando el mínimo de ${minReqMca} m.c.a. No requiere motobomba.`;
  } else if (pressureDeficitM <= 4.5 && config.tankElevationMeters + pressureDeficitM <= 8.5) {
    status = 'raise_tank';
    recommendedExtraTankHeightM = Math.ceil(pressureDeficitM * 2) / 2;
    statusLabel = `Elevar tanque +${recommendedExtraTankHeightM.toFixed(1)} m`;
    statusDetail = `Faltan ${pressureDeficitM.toFixed(1)} m.c.a. en ${criticalPlantCode ?? 'el extremo crítico'}. Sube la torre del tanque a ${(config.tankElevationMeters + recommendedExtraTankHeightM).toFixed(1)} m (o divide en más sectores) para regar por gravedad.`;
  } else {
    status = 'pump_required';
    statusLabel = `Requiere motobomba (${recommendedPumpHp} HP)`;
    statusDetail = `Presión por gravedad insuficiente (${criticalPressureMca.toFixed(1)} m.c.a. vs ${minReqMca} m.c.a. requeridos). Se calcula ADT = ${adtMeters.toFixed(1)} m para ${zoneFlowLph.toFixed(0)} L/h/sector → motobomba recomendada ${recommendedPumpHp} HP (η = 55%).`;
  }

  const bom: IrrigationBom = {
    mainPipeDiameterMm: config.mainPipeDiameterMm,
    mainPipeLabel: mainSpec.label,
    mainPipeNetM,
    mainPipeWithWasteM,
    lateralPipeDiameterMm: config.lateralPipeDiameterMm,
    lateralPipeLabel: latSpec.label,
    lateralPipeNetM: lateralPipeNetRounded,
    lateralPipeWithWasteM,
    emittersCount: activePlantsCount * config.emittersPerPlant,
    emitterFlowLph: config.emitterFlowLph,
    takeoffConnectorsCount: activeRowsCount,
    endPlugsCount: activeRowsCount,
    zoneValvesCount: config.zonesCount,
    filterCount: activePlantsCount > 0 ? 1 : 0,
    airValveCount: activePlantsCount > 0 ? 1 : 0,
    recommendedTankLiters,
    needsPump: status === 'pump_required',
    recommendedPumpHp: status === 'pump_required' ? recommendedPumpHp : 0,
  };

  return {
    config,
    resolvedSourcePos,
    resolvedSourceGps,
    sourceGroundElevM: Number(sourceGroundElevM.toFixed(2)),
    sourceIsAutoHighestVertex,
    sourceVertexLabel,
    feederLineLocal,
    feederLineGps,
    headerLineLocal,
    headerLineGps,
    laterals,
    emitters,
    hydraulics: {
      activePlantsCount,
      activeRowsCount,
      dailyIrrigationMinutes,
      dailyTotalWaterLiters,
      totalFlowLph: Number(totalFlowLph.toFixed(1)),
      totalFlowLs: Number(totalFlowLs.toFixed(3)),
      zoneFlowLph: Number(zoneFlowLph.toFixed(1)),
      zoneFlowLs: Number(zoneFlowLs.toFixed(3)),
      mainHeadLossM,
      criticalLateralHeadLossM,
      minorLossesM,
      totalHeadLossM,
      terrainElevationDeltaM,
      totalStaticHeadM,
      criticalPressureMca,
      criticalPressurePsi,
      criticalPlantCode,
      criticalPlantPos,
      status,
      statusLabel,
      statusDetail,
      recommendedExtraTankHeightM,
      adtMeters,
      requiredHydraulicHp,
      recommendedPumpHp,
      recommendedTankLiters,
    },
    bom,
  };
}

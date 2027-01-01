import type { Point2D } from '../geo';
import type { SupportSystemType } from './crops';

export type CropSpecies = 'maracuya' | 'granadilla';

export type CropZoneMode = 'maracuya_only' | 'granadilla_only' | 'split_blocks';

export type PlantingPattern = 'grid' | 'staggered';

export type DensityPresetId = 'optimal_3x3' | 'target_35_40' | 'custom';

export type OverlapSeverity = 'none' | 'warning' | 'danger';

export interface PlantingConfig {
  /** ID del perfil activo del catálogo de cultivos (ej. "maracuya", "aji_pique", "cafe_frutales" o personalizado) */
  cropProfileId?: string;
  /** Nombre legible del cultivo activo */
  cropName?: string;
  /** Prefijo para numeración de plantas cuando no está en modo 2 bloques (ej. "M", "G", "A", "U", "C") */
  codePrefix?: string;
  /** Sistema de soporte del cultivo (emparrado, espaldera o sin estructura) */
  supportSystem?: SupportSystemType;
  /** Altura visual de planta adulta en 3D (m) */
  plantHeightM?: number;
  /** Distancia mínima entre plantas antes de alertar sombra/hongos (m) */
  overlapThresholdM?: number;
  /** Color de follaje en 2D/3D */
  cropColorHex?: string;
  /** Color de fruto en 3D */
  fruitColorHex?: string;
  preset: DensityPresetId;
  /** Distancia entre plantas dentro del surco (m) */
  plantSpacingM: number;
  /** Distancia entre surcos (m) */
  rowSpacingM: number;
  /** Patrón de siembra: cuadrícula o tresbolillo (triángulo) */
  pattern: PlantingPattern;
  /** Ángulo de rotación de los surcos respecto al eje +X (grados) */
  rowAngleDeg: number;
  /** Margen perimetral desde los bordes del lote para paso y tensores (m) */
  borderMarginM: number;
  /** Distribución de cultivos: solo Maracuyá, solo Granadilla o 2 bloques separados por surco */
  cropZoneMode: CropZoneMode;
  /** Fracción de surcos asignados a Maracuyá cuando cropZoneMode === 'split_blocks' (0..1) */
  maracuyaRowRatio: number;
  /** Radio visual de copa adulta (m), típico 1.20 m (diámetro 2.4 m) */
  canopyRadiusM: number;
}

export interface PlantOverride {
  /** Si es false, la planta está desactivada (piedra, tronco, encharcamiento, etc.) */
  active?: boolean;
  /** Desplazamiento manual en X respecto a su posición teórica (m) */
  offsetX?: number;
  /** Desplazamiento manual en Y respecto a su posición teórica (m) */
  offsetY?: number;
}

export type PlantOverrideMap = Record<string, PlantOverride>;

export interface PlantNode {
  /** Clave geométrica estable de grilla (ej. "r0_c2") para conservar ajustes manuales */
  slotKey: string;
  /** Código visible numerado por cultivo (ej. "M-01", "G-01") */
  code: string;
  species: CropSpecies;
  rowIndex: number;
  colIndex: number;
  /** Posición calculada por el algoritmo antes del ajuste manual */
  basePos: Point2D;
  /** Posición final real en metros locales */
  pos: Point2D;
  /** Planta activa en el diseño (true) o desactivada por obstáculo en campo (false) */
  active: boolean;
  /** Indica si fue desplazada manualmente respecto a basePos */
  isMoved: boolean;
  /** Magnitud del desplazamiento manual en centímetros */
  manualShiftCm: number;
  /** Distancia a la planta activa más cercana (m), null si no hay otra planta activa */
  nearestNeighborDistM: number | null;
  /** Nivel de alerta por cercanía de copas (< 2.3m warning, < 2.0m danger) */
  overlapSeverity: OverlapSeverity;
}

export interface OverlapPair {
  plantAKey: string;
  plantBKey: string;
  codeA: string;
  codeB: string;
  posA: Point2D;
  posB: Point2D;
  distanceM: number;
  severity: Exclude<OverlapSeverity, 'none'>;
}

export interface PlantingRowLine {
  rowIndex: number;
  species: CropSpecies;
  points: Point2D[];
}

export interface ResolvedLayoutParams {
  plantSpacingM: number;
  rowSpacingM: number;
  pattern: PlantingPattern;
  rowAngleDeg: number;
  borderMarginM: number;
}

export interface PlantingLayoutResult {
  config: PlantingConfig;
  resolved: ResolvedLayoutParams;
  /** Polígono interior principal del retiro perimetral (compatibilidad) */
  insetPolygon: Point2D[];
  /** Todos los anillos interiores resultantes de turf.buffer negativo (soporta formas L/U/MultiPolygon) */
  insetPolygons: Point2D[][];
  plants: PlantNode[];
  rows: PlantingRowLine[];
  overlaps: OverlapPair[];
  stats: {
    totalGenerated: number;
    activeCount: number;
    disabledCount: number;
    movedCount: number;
    maracuyaCount: number;
    granadillaCount: number;
    maracuyaRows: number;
    granadillaRows: number;
    totalRows: number;
    densityPlantsPerHa: number;
    minNeighborDistM: number | null;
    warningPairCount: number;
    dangerPairCount: number;
    hasOverlapAlert: boolean;
    excludedByObstaclesCount: number;
  };
}

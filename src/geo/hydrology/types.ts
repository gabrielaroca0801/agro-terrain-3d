/**
 * Tipos puros del Motor de Hidrología y Curvas de Nivel (Bloque 6).
 * CERO imports de React, Leaflet o Three.js.
 */

import type { GpsCoord, Point2D } from '../types';

export const CONTOUR_INTERVAL_OPTIONS = [0.25, 0.5, 1.0, 2.0] as const;
export type ContourIntervalM = (typeof CONTOUR_INTERVAL_OPTIONS)[number];

/**
 * Grilla topográfica unificada usada por Marching Squares (curvas de nivel)
 * y el motor hidrológico D8 (escorrentía, TWI, encharcamiento).
 * Coordenadas locales: x = eje local +X, z = eje local +Y (equivalente a Z en 3D).
 */
export interface HydroElevationGrid {
  rows: number;
  cols: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cellWidthM: number;
  cellHeightM: number;
  /** Cota exacta por celda (msnm si es DEM absoluto, o relativa en m si es manual/campo), orden row * cols + col */
  elevations: number[];
  /** Altura relativa en metros coherente 1:1 con getTerrainElevation() para proyección en 3D */
  relativeElevations: number[];
  /** Coordenadas locales de cada nodo de la grilla (x, z donde z = local.y) */
  localCoords: { x: number; z: number }[];
  /** Coordenadas geográficas GPS (lat, lng) de cada nodo de la grilla */
  gpsCoords: GpsCoord[];
  /** Máscara booleana indicando si el nodo/celda cae dentro del polígono del lote */
  inPlotMask: boolean[];
  /** true si las cotas están en metros sobre el nivel del mar (msnm) */
  isAbsoluteMsnm: boolean;
  /** Altitud de referencia en el centroide (msnm) cuando existe DEM absoluto */
  refElevationMsnm: number | null;
  minElevation: number;
  maxElevation: number;
  reliefM: number;
  /** true cuando el terreno está en modo plano 0% o sin relieve apreciable */
  isFlatTerrain: boolean;
  sourceLabel: string;
}

export interface ContourPoint {
  x: number;
  /** Coordenada local Y (= Z en 3D) */
  y: number;
  z: number;
  /** Altura relativa 1:1 para elevar la línea sobre la malla 3D */
  relativeY: number;
  gps: GpsCoord;
}

export interface ContourPolyline {
  id: string;
  elevationM: number;
  label: string;
  isMajor: boolean;
  isClosed: boolean;
  points: ContourPoint[];
  labelPoint: ContourPoint;
  /** Ángulo de tangente local en grados para etiquetas */
  labelAngleDeg: number;
}

export interface ContourAnalysisResult {
  intervalMeters: ContourIntervalM;
  isFlatTerrain: boolean;
  isAbsoluteMsnm: boolean;
  contours: ContourPolyline[];
  /** Pendiente media del terreno en grados */
  meanSlopeAngleDeg: number;
  /** Pendiente media en porcentaje (%) */
  meanSlopePct: number;
  /** Azimut geográfico dominante de caída del agua (0°=N, 90°=E, 180°=S, 270°=O) */
  dominantFallAzimuthDeg: number;
  /** Vector unitario 2D de caída del agua en coordenadas locales */
  downhillVectorLocal: Point2D;
  /** Ángulo óptimo de surcos perpendicular a la pendiente ([-90°, 90°]) para anti-erosión */
  contourRowAngleDeg: number;
}

export type WaterloggingRiskLevel = 'low' | 'medium' | 'high';

export interface FlowVector {
  id: string;
  row: number;
  col: number;
  x: number;
  y: number;
  z: number;
  relativeY: number;
  gps: GpsCoord;
  /** Vector unitario de dirección de flujo en coordenadas locales 2D */
  dx: number;
  dy: number;
  /** Intensidad normalizada 0..1 combinando acumulación y pendiente */
  intensity: number;
  flowAccumulation: number;
  slopePct: number;
}

export interface WaterloggingCell {
  id: string;
  row: number;
  col: number;
  x: number;
  y: number;
  z: number;
  widthM: number;
  heightM: number;
  relativeY: number;
  gps: GpsCoord;
  cornersLocal: [Point2D, Point2D, Point2D, Point2D];
  cornersGps: [GpsCoord, GpsCoord, GpsCoord, GpsCoord];
  risk: WaterloggingRiskLevel;
  isSink: boolean;
  twi: number;
  flowAccumulation: number;
}

export interface DrainageTrenchPath {
  id: string;
  pointsLocal: Point2D[];
  points3D: { x: number; y: number; z: number }[];
  pointsGps: GpsCoord[];
  lengthM: number;
  maxAccumulation: number;
}

export interface PlantHydroInput {
  slotKey: string;
  code: string;
  pos: Point2D;
  active: boolean;
}

export interface PlantHydroRisk {
  slotKey: string;
  code: string;
  pos: Point2D;
  risk: 'medium' | 'high';
  isSink: boolean;
  isChannel: boolean;
  twi: number;
  flowAccumulation: number;
  reason: string;
  recommendation: string;
}

export interface FlowAnalysisResult {
  isFlatTerrain: boolean;
  flatNotice?: string;
  /** Número de sumideros / depresiones locales detectados dentro del lote */
  sinkCount: number;
  /** Porcentaje del área del lote con riesgo medio o alto de encharcamiento */
  waterloggingAreaPct: number;
  /** Porcentaje del área del lote con riesgo alto */
  highRiskAreaPct: number;
  /** Vectores de escorrentía submuestreados uniformemente */
  flowVectors: FlowVector[];
  /** Celdas con riesgo de encharcamiento */
  waterloggingCells: WaterloggingCell[];
  /** Trazados sugeridos de zanja de drenaje siguiendo corredores de mayor acumulación */
  drainageTrenches: DrainageTrenchPath[];
  /** Códigos legibles de plantas en riesgo (ej. ['M-04', 'M-09']) */
  atRiskPlantIds: string[];
  /** Claves geométricas (slotKey) para resaltado rápido en 2D/3D */
  atRiskPlantSlotKeys: string[];
  /** Detalle por planta afectada */
  plantRisks: PlantHydroRisk[];
  /** Matrices crudas por celda para inspección o pruebas */
  flowAccumulationGrid: number[];
  twiGrid: number[];
  sinkIndices: number[];
}

export interface RowAlignmentStatus {
  isAligned: boolean;
  severity: 'ok' | 'warning' | 'danger';
  angleDiffToContourDeg: number;
  recommendedContourRowAngleDeg: number;
  label: string;
  detail: string;
}

export interface WaterLayerVisibility {
  showContours: boolean;
  contourIntervalM: ContourIntervalM;
  showFlowVectors: boolean;
  showWaterlogging: boolean;
}

export const DEFAULT_WATER_LAYERS: WaterLayerVisibility = {
  showContours: false,
  contourIntervalM: 0.5,
  showFlowVectors: false,
  showWaterlogging: false,
};

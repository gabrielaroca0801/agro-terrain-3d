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

export type VertexId = string;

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
  /** Puntos exactos de cruce detectados por `turf.kinks` proyectados en metros locales */
  kinkPointsLocal: Point2D[];
  angleSumDeg: number;
  bounds: BoundingBox2D;
}

export type DiagonalChoice = 'P1-P3' | 'P2-P4';

export interface TriangulationInput {
  s12: number;
  s23: number;
  s34: number;
  s41: number;
  diagonal: DiagonalChoice;
  diagonalLength: number;
  /** Compatibilidad retroactiva con llamadas anteriores que pasaban d13 */
  d13?: number;
}

export type TriangulationResult =
  | { ok: true; points: [Point2D, Point2D, Point2D, Point2D] }
  | { ok: false; error: string };

export type RoofSlopeMode = 'parallel' | 'level';

export type TerrainElevationMode = 'manual' | 'dem';
export type ManualElevationSubMode = 'global' | 'field';

export interface TerrainSlopeConfig {
  /** Modo heredado de elevación: pendiente manual o relieve satelital real (DEM) */
  mode?: TerrainElevationMode;
  /** Motor topográfico multi-fuente activo ('flat' | 'aws-terrarium' | 'maptiler-rgb' | 'opentopo-dem' | 'usgs-3dep' | 'manual' | ...) */
  sourceId?: import('./elevation/types').ElevationSourceId;
  /** Sub-modo cuando sourceId === 'manual': 'global' (sliders inclinación/dirección) o 'field' (calibración IDW por vértices) */
  manualSubMode?: ManualElevationSubMode;
  /** Calibración real de campo por vértices (P1=0.00m, P2..Pn) + puntos internos opcionales */
  fieldCalibration?: import('./elevation/fieldCalibrationProvider').FieldCalibrationData;
  /** Puntos de control resueltos en coordenadas locales para evaluación IDW O(K) en 3D y Worker */
  fieldControlPoints?: import('./elevation/fieldCalibrationProvider').FieldControlPoint[];
  /** Estadísticas precalculadas de la calibración de campo (pendiente media y azimut de caída) */
  fieldStats?: import('./elevation/fieldCalibrationProvider').FieldCalibrationStats;
  /** Dataset seleccionado para consultas bajo demanda de OpenTopography ('COP30' | 'USGS10m') */
  openTopoDataset?: import('./elevation/openTopoDemProvider').OpenTopoDatasetType;
  /** Suavizado gaussiano de la grilla DEM satelital (0 a 100%) */
  demSmoothing?: number;
  /** Inclinación del lote en grados (0° a 35°) para modo manual global */
  slopeDeg: number;
  /** Dirección geográfica (azimut) hacia donde corre el agua cuesta abajo (0° = N, 90° = E, 180° = S, 270° = O) */
  fallAzimuthDeg: number;
  /** Techo paralelo a la pendiente vs techo horizontal nivelado */
  roofMode: RoofSlopeMode;
  /** Cuadrícula de elevación real descargada (msnm) */
  demGrid?: import('./elevationDem').DemElevationGrid | null;
}

export type ObstacleKind = 'tree' | 'rock' | 'wet_zone';

export interface TerrainObstacle {
  id: string;
  kind: ObstacleKind;
  label: string;
  pos: Point2D;
  /** Radio de exclusión para plantas y postes (m) */
  radiusM: number;
  /** Altura aproximada en 3D (m), relevante especialmente para árboles que proyectan sombra */
  heightM: number;
}

export type SolarSeasonId = 'equinox_mar' | 'solstice_jun' | 'equinox_sep' | 'solstice_dec';

export interface SolarConfig {
  /** Hora solar local (6.0 a 18.0) */
  hourOfDay: number;
  /** Época del año para Sotará, Cauca (2.19° N) */
  season: SolarSeasonId;
}

export interface SolarPositionResult {
  altitudeDeg: number;
  azimuthDeg: number;
  /** Vector unitario en coordenadas 3D locales (X = eje +X, Y = arriba, Z = eje +Y) */
  sunDir3D: { x: number; y: number; z: number };
  /** Vector 2D proyectado en el plano local apuntando hacia el sol */
  sunDir2D: Point2D;
  isDaylight: boolean;
}

export interface SolarZoneExposure {
  id: string;
  label: string;
  directSunHours: number;
}

export interface SolarExposureSummary {
  averageHours: number;
  bestZone: SolarZoneExposure;
  zones: SolarZoneExposure[];
}

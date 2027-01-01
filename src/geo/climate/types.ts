/**
 * Tipos puros del Motor Climático Histórico (Open-Meteo) y Aptitud Agronómica (Bloque 6).
 * CERO imports de React, Leaflet o Three.js.
 */

export interface MonthlyClimateStat {
  /** 0 = Enero .. 11 = Diciembre */
  monthIndex: number;
  monthLabel: string;
  avgTempMaxC: number;
  avgTempMinC: number;
  avgTempMeanC: number;
  totalPrecipMm: number;
  avgRadiationMjM2: number;
  maxWindKmh: number;
  frostDays: number;
}

export type TransplantWindowRating = 'ideal' | 'acceptable' | 'avoid';

export interface ForecastDayStat {
  date: string;
  dayLabel: string;
  tempMaxC: number;
  tempMinC: number;
  precipMm: number;
  precipProbPct: number;
  maxWindKmh: number;
  rating: TransplantWindowRating;
  reason: string;
}

export interface ClimateHistoricalSummary {
  startDate: string;
  endDate: string;
  monthly: MonthlyClimateStat[];
  annualAvgTempC: number;
  annualAvgTempMaxC: number;
  annualAvgTempMinC: number;
  annualPrecipMm: number;
  maxHistoricalWindKmh: number;
  avgSolarRadiationMjM2: number;
  frostDaysCount: number;
}

export interface ClimateForecastSummary {
  days: ForecastDayStat[];
  idealDaysCount: number;
  summaryText: string;
}

export type ClimateFetchStatus = 'ready' | 'partial' | 'offline';

export interface ClimateAnalysisData {
  status: ClimateFetchStatus;
  zoneKey: string;
  lat: number;
  lng: number;
  /** Altitud devuelta por Open-Meteo (msnm) */
  elevationMsnm: number | null;
  fetchedAt: string;
  fromCache: boolean;
  isOfflineFallback: boolean;
  offlineMessage?: string;
  historical: ClimateHistoricalSummary | null;
  forecast: ClimateForecastSummary | null;
}

export type SuitabilityCropId =
  | 'maracuya'
  | 'granadilla'
  | 'aji_pique'
  | 'mora_uchuva'
  | 'cafe'
  | 'aguacate'
  | 'citricos';

export type SuitabilityLevel = 'optimal' | 'manageable' | 'high-risk';

export type WaterloggingSensitivity = 'moderate' | 'high' | 'extreme';

export interface CropAgronomicProfile {
  id: SuitabilityCropId;
  /** ID correspondiente en el catálogo de cultivos de la app (si aplica) */
  catalogCropId: string;
  name: string;
  shortName: string;
  optimalAltMinM: number;
  optimalAltMaxM: number;
  tolerableAltMinM: number;
  tolerableAltMaxM: number;
  optimalTempMinC: number;
  optimalTempMaxC: number;
  tolerableTempMinC: number;
  tolerableTempMaxC: number;
  optimalRainMinMm: number;
  optimalRainMaxMm: number;
  tolerableRainMinMm: number;
  tolerableRainMaxMm: number;
  /** Sensibilidad a heladas (Tmin <= 2°C) */
  frostSensitive: boolean;
  /** Umbral de ráfaga crítica de viento (km/h) */
  windCautionKmh: number;
  waterloggingSensitivity: WaterloggingSensitivity;
  notes: string;
}

export interface CropSuitabilityFinding {
  id: string;
  factor: 'altitude' | 'temperature' | 'frost' | 'rainfall' | 'wind' | 'waterlogging';
  severity: 'ok' | 'warning' | 'danger';
  title: string;
  detail: string;
  action?: string;
}

export interface CropSuitabilityEvaluation {
  cropId: SuitabilityCropId;
  catalogCropId: string;
  cropName: string;
  shortName: string;
  level: SuitabilityLevel;
  levelLabel: string;
  /** Puntuación agronómica 0–100 */
  score: number;
  altitudeMsnm: number | null;
  altitudeSourceLabel: string;
  thermalFloorLabel: string;
  findings: CropSuitabilityFinding[];
  /** Alternativas sugeridas cuando el cultivo activo no es óptimo */
  suggestedAlternativeNames: string[];
}

export interface PlotSuitabilityReport {
  activeEvaluation: CropSuitabilityEvaluation;
  allEvaluations: CropSuitabilityEvaluation[];
  top3Crops: CropSuitabilityEvaluation[];
  altitudeMsnm: number | null;
  altitudeSourceLabel: string;
  thermalFloorLabel: string;
}

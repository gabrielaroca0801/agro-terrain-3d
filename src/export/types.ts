/**
 * Contrato de instantánea completa del proyecto para Exportadores de Ingeniería (Bloque 9):
 * DXF (AutoCAD / Civil 3D), GeoJSON (QGIS / ArcGIS) y PDF Técnico Multipágina.
 */

import type { AgronomicCalendarTask } from '../agronomy';
import type { FieldProgressMap } from '../ar';
import type {
  ClimateAnalysisData,
  ContourAnalysisResult,
  FlowAnalysisResult,
  LocalFrame,
  PlotVertex,
  PlotSuitabilityReport,
  PolygonMetrics,
  TerrainSlopeConfig,
} from '../geo';
import type { AppLanguage } from '../i18n';
import type { IrrigationBudgetSummary, IrrigationDesignResult } from '../irrigation';
import type { PlantingLayoutResult } from '../layout';
import type {
  BillOfMaterials,
  ProjectBudgetSummary,
  StakingTableResult,
  StructuralEngineeringReport,
  TrellisStructureSummary,
} from '../structure';
import type { CashFlowReport } from '../economics';

export interface EngineeringProjectSnapshot {
  plotName: string;
  exportedAt: string;
  lang: AppLanguage;
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  slopeConfig: TerrainSlopeConfig;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  bom: BillOfMaterials;
  budget: ProjectBudgetSummary;
  stakingTable: StakingTableResult;
  fieldProgress: FieldProgressMap;
  contourAnalysis: ContourAnalysisResult;
  flowAnalysis: FlowAnalysisResult;
  climate: ClimateAnalysisData | null;
  suitability: PlotSuitabilityReport;
  irrigation: IrrigationDesignResult;
  irrigationBudget: IrrigationBudgetSummary;
  includeIrrigationInBudget: boolean;
  showIrrigationInCad: boolean;
  engineering: StructuralEngineeringReport;
  cashFlowReport: CashFlowReport;
  calendarTasks?: AgronomicCalendarTask[];
  /** Captura opcional PNG del plano 2D (SVG rasterizado a canvas) */
  plan2dPngDataUrl?: string | null;
  /** Captura opcional PNG de la escena 3D (WebGL snapshot bajo demanda) */
  scene3dPngDataUrl?: string | null;
}

export function slugifyFilename(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'lote-agro-terrain'
  );
}

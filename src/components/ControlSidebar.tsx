import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Construction,
  Crosshair,
  MapPin,
  Mountain,
  Pentagon,
  Ruler,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Triangle,
} from 'lucide-react';
import {
  SOTARA_PLOT_METADATA,
  formatCardinalFromAzimuth,
  type ContourAnalysisResult,
  type ElevationSourceId,
  type ErosionAssessment,
  type FlowAnalysisResult,
  type GpsCoord,
  type ObstacleKind,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
  type RowAlignmentStatus,
  type SolarConfig,
  type SolarExposureSummary,
  type SolarPositionResult,
  type TerrainObstacle,
  type TerrainSlopeConfig,
  type TriangulationInput,
  type WaterLayerVisibility,
} from '../geo';
import type { CropProfile, PlantNode, PlantingConfig, PlantingLayoutResult } from '../layout';
import type {
  StructuralEngineeringReport,
  StructureConfig,
  TrellisStructureSummary,
} from '../structure';
import { useI18n } from '../i18n';
import { PlantLayoutPanel } from './PlantLayoutPanel';
import { RealismPanel } from './RealismPanel';
import { StructurePanel } from './StructurePanel';

export type SidebarTab = 'realism' | 'structure' | 'layout' | 'terrain';

interface ControlSidebarProps {
  activeTab: SidebarTab;
  onChangeTab: (tab: SidebarTab) => void;
  // Terreno (Paso 1 + Universal N vértices)
  isSotaraExample: boolean;
  onOpenDefineTerrain: () => void;
  onLoadSotaraExample: () => void;
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  rawAreaM2: number;
  p4SouthOffsetM: number;
  onChangeP4SouthOffset: (offsetM: number) => void;
  selectedVertexIndex: number | null;
  onSelectVertex: (idx: number) => void;
  onEditVertexLocal: (idx: number, pos: Point2D) => void;
  onEditVertexGps: (idx: number, gps: GpsCoord) => void;
  onEditEdgeLength: (edgeIdx: number, lengthM: number) => void;
  onApplyTriangulation: (input: TriangulationInput) => { ok: boolean; error?: string };
  isFrameAlignedToP1P2: boolean;
  onRealignFrameToP1P2: () => void;
  // Siembra (Paso 2 + Catálogo de cultivos)
  plantingConfig: PlantingConfig;
  plantingLayout: PlantingLayoutResult;
  selectedPlant: PlantNode | null;
  customCrops: CropProfile[];
  onSelectCropProfile: (profile: CropProfile) => void;
  onAddCustomCrop: (profile: CropProfile) => void;
  onChangePlantingConfig: (patch: Partial<PlantingConfig>) => void;
  onTogglePlantActive: (slotKey: string) => void;
  onNudgePlant: (slotKey: string, dxM: number, dyM: number) => void;
  onResetPlantOverride: (slotKey: string) => void;
  onResetAllPlantOverrides: () => void;
  // Estructura (Paso 3)
  structureConfig: StructureConfig;
  structure: TrellisStructureSummary;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
  onChangeStructureConfig: (patch: Partial<StructureConfig>) => void;
  // Realismo de terreno (Paso 5 + Motor DEM multi-fuente)
  slopeConfig: TerrainSlopeConfig;
  onChangeSlopeConfig: (patch: Partial<TerrainSlopeConfig>) => void;
  onSelectElevationSource: (sourceId: ElevationSourceId) => void;
  onChangeDemSmoothing: (smoothing: number) => void;
  onOpenApiKeys: () => void;
  demLoading: boolean;
  demError: string | null;
  erosion: ErosionAssessment;
  onAlignRowsToContour: (recommendedAngleDeg: number) => void;
  obstacles: TerrainObstacle[];
  placingObstacleKind: ObstacleKind | null;
  onChangePlacingObstacleKind: (kind: ObstacleKind | null) => void;
  onQuickAddObstacle: (kind: ObstacleKind) => void;
  onUpdateObstacleRadius: (id: string, radiusM: number) => void;
  onRemoveObstacle: (id: string) => void;
  solarConfig: SolarConfig;
  onChangeSolarConfig: (patch: Partial<SolarConfig>) => void;
  solarPos: SolarPositionResult;
  solarExposure: SolarExposureSummary;
  isSunPlaying: boolean;
  onToggleSunPlaying: () => void;
  isTapeCalibrated: boolean;
  // Bloque 6: Hidrología y Capas de Agua y Relieve
  contourAnalysis?: ContourAnalysisResult;
  flowAnalysis?: FlowAnalysisResult;
  rowAlignment?: RowAlignmentStatus;
  waterLayers?: WaterLayerVisibility;
  onChangeWaterLayers?: (patch: Partial<WaterLayerVisibility>) => void;
  onOpenHydrologyClimate?: () => void;
  // Bloque 7: Ingeniería estructural avanzada
  engineering?: StructuralEngineeringReport;
  onOpenEngineeringModal?: () => void;
}

type CoordTab = 'local' | 'gps';

export function ControlSidebar({
  activeTab,
  onChangeTab,
  isSotaraExample,
  onOpenDefineTerrain,
  onLoadSotaraExample,
  vertices,
  metrics,
  rawAreaM2,
  p4SouthOffsetM,
  onChangeP4SouthOffset,
  selectedVertexIndex,
  onSelectVertex,
  onEditVertexLocal,
  onEditVertexGps,
  onEditEdgeLength,
  onApplyTriangulation,
  isFrameAlignedToP1P2,
  onRealignFrameToP1P2,
  plantingConfig,
  plantingLayout,
  selectedPlant,
  customCrops,
  onSelectCropProfile,
  onAddCustomCrop,
  onChangePlantingConfig,
  onTogglePlantActive,
  onNudgePlant,
  onResetPlantOverride,
  onResetAllPlantOverrides,
  structureConfig,
  structure,
  selectedPostId,
  onSelectPost,
  onChangeStructureConfig,
  slopeConfig,
  onChangeSlopeConfig,
  onSelectElevationSource,
  onChangeDemSmoothing,
  onOpenApiKeys,
  demLoading,
  demError,
  erosion,
  onAlignRowsToContour,
  obstacles,
  placingObstacleKind,
  onChangePlacingObstacleKind,
  onQuickAddObstacle,
  onUpdateObstacleRadius,
  onRemoveObstacle,
  solarConfig,
  onChangeSolarConfig,
  solarPos,
  solarExposure,
  isSunPlaying,
  onToggleSunPlaying,
  isTapeCalibrated,
  contourAnalysis,
  flowAnalysis,
  rowAlignment,
  waterLayers,
  onChangeWaterLayers,
  onOpenHydrologyClimate,
  engineering,
  onOpenEngineeringModal,
}: ControlSidebarProps) {
  const { t } = useI18n();
  const [coordTab, setCoordTab] = useState<CoordTab>('local');
  const [edgeDrafts, setEdgeDrafts] = useState<string[]>(() =>
    metrics.edges.map((e) => e.length.toFixed(2)),
  );
  const [triDraft, setTriDraft] = useState({
    s12: metrics.edges[0]?.length.toFixed(2) ?? '23.68',
    s23: metrics.edges[1]?.length.toFixed(2) ?? '16.22',
    s34: metrics.edges[2]?.length.toFixed(2) ?? '15.16',
    s41: metrics.edges[3]?.length.toFixed(2) ?? '19.63',
    d13: metrics.diagonals[0]?.length.toFixed(2) ?? '30.91',
  });
  const [triError, setTriError] = useState<string | null>(null);
  const [showTriangulation, setShowTriangulation] = useState(false);

  useEffect(() => {
    setEdgeDrafts(metrics.edges.map((e) => e.length.toFixed(2)));
    setTriDraft({
      s12: metrics.edges[0]?.length.toFixed(2) ?? '',
      s23: metrics.edges[1]?.length.toFixed(2) ?? '',
      s34: metrics.edges[2]?.length.toFixed(2) ?? '',
      s41: metrics.edges[3]?.length.toFixed(2) ?? '',
      d13: metrics.diagonals[0]?.length.toFixed(2) ?? '',
    });
  }, [metrics.edges, metrics.diagonals]);

  const areaDeltaM2 = metrics.areaM2 - rawAreaM2;

  const handleTriangulationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onApplyTriangulation({
      s12: Number(triDraft.s12),
      s23: Number(triDraft.s23),
      s34: Number(triDraft.s34),
      s41: Number(triDraft.s41),
      diagonal: 'P1-P3',
      diagonalLength: Number(triDraft.d13),
    });
    if (!res.ok) {
      setTriError(res.error ?? 'Las medidas ingresadas no forman un polígono válido.');
    } else {
      setTriError(null);
    }
  };

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-200 bg-white lg:w-[375px] xl:w-[400px]">
      {/* Pestañas superiores: Realismo / Estructura / Siembra / Terreno */}
      <div className="border-b border-slate-200 bg-slate-50/80 p-2">
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => onChangeTab('realism')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10.5px] font-bold transition ${
              activeTab === 'realism'
                ? 'bg-white text-emerald-950 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Mountain className="h-3.5 w-3.5 text-emerald-700" />
            <span>{t('tabRealism')}</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('structure')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10.5px] font-bold transition ${
              activeTab === 'structure'
                ? 'bg-white text-amber-950 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Construction className="h-3.5 w-3.5 text-amber-800" />
            <span>{t('tabPosts')} ({structure.stats.totalPosts})</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('layout')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10.5px] font-bold transition ${
              activeTab === 'layout'
                ? 'bg-white text-emerald-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sprout className="h-3.5 w-3.5 text-emerald-700" />
            <span>{t('tabPlanting')} ({plantingLayout.stats.activeCount})</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('terrain')}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10.5px] font-bold transition ${
              activeTab === 'terrain'
                ? 'bg-white text-teal-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MapPin className="h-3.5 w-3.5 text-teal-700" />
            <span>{t('tabPlot')} ({metrics.areaM2.toFixed(0)}m²)</span>
          </button>
        </div>
      </div>

      {/* Contenido scrollable de la pestaña activa */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {activeTab === 'realism' ? (
          <RealismPanel
            slopeConfig={slopeConfig}
            onChangeSlopeConfig={onChangeSlopeConfig}
            onSelectElevationSource={onSelectElevationSource}
            onChangeDemSmoothing={onChangeDemSmoothing}
            onOpenApiKeys={onOpenApiKeys}
            demLoading={demLoading}
            demError={demError}
            erosion={erosion}
            onAlignRowsToContour={onAlignRowsToContour}
            minPostLengthM={structure.stats.minPostLengthM}
            maxPostLengthM={structure.stats.maxPostLengthM}
            obstacles={obstacles}
            placingObstacleKind={placingObstacleKind}
            onChangePlacingObstacleKind={onChangePlacingObstacleKind}
            onQuickAddObstacle={onQuickAddObstacle}
            onUpdateObstacleRadius={onUpdateObstacleRadius}
            onRemoveObstacle={onRemoveObstacle}
            excludedPlantsCount={plantingLayout.stats.excludedByObstaclesCount}
            adjustedPostsCount={structure.stats.postsAdjustedByObstacles}
            solarConfig={solarConfig}
            onChangeSolarConfig={onChangeSolarConfig}
            solarPos={solarPos}
            solarExposure={solarExposure}
            isSunPlaying={isSunPlaying}
            onToggleSunPlaying={onToggleSunPlaying}
            metrics={metrics}
            isTapeCalibrated={isTapeCalibrated}
            onApplyCalibration={onApplyTriangulation}
            contourAnalysis={contourAnalysis}
            flowAnalysis={flowAnalysis}
            rowAlignment={rowAlignment}
            waterLayers={waterLayers}
            onChangeWaterLayers={onChangeWaterLayers}
            onOpenHydrologyClimate={onOpenHydrologyClimate}
          />
        ) : activeTab === 'structure' ? (
          <StructurePanel
            config={structureConfig}
            structure={structure}
            selectedPostId={selectedPostId}
            onSelectPost={onSelectPost}
            onChangeConfig={onChangeStructureConfig}
            engineering={engineering}
            onOpenEngineeringModal={onOpenEngineeringModal}
          />
        ) : activeTab === 'layout' ? (
          <PlantLayoutPanel
            config={plantingConfig}
            layout={plantingLayout}
            selectedPlant={selectedPlant}
            customCrops={customCrops}
            onSelectCropProfile={onSelectCropProfile}
            onAddCustomCrop={onAddCustomCrop}
            onChangeConfig={onChangePlantingConfig}
            onTogglePlantActive={onTogglePlantActive}
            onNudgePlant={onNudgePlant}
            onResetPlantOverride={onResetPlantOverride}
            onResetAllOverrides={onResetAllPlantOverrides}
          />
        ) : (
          <div className="space-y-4">
            {/* Accesos rápidos a Definir Terreno Universal (N vértices) y Ejemplo Sotará */}
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={onOpenDefineTerrain}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-teal-800"
              >
                <Pentagon className="h-3.5 w-3.5" />
                <span>{t('defineTerrain')} ({vertices.length} pts)</span>
              </button>
              {!isSotaraExample && (
                <button
                  type="button"
                  onClick={onLoadSotaraExample}
                  className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Sotará</span>
                </button>
              )}
            </div>

            {/* Alerta de geometría si el polígono se cruza (turf.kinks) */}
            {metrics.isSelfIntersecting && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-bold">Cruce de bordes detectado (turf.kinks)</p>
                  <p className="mt-0.5 text-red-800">
                    Arrastra los vértices o reordénalos en &quot;Definir Terreno&quot; para eliminar el
                    cruce.
                  </p>
                </div>
              </div>
            )}

            {/* 1. Resumen geométrico en tiempo real */}
            <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                  Métricas del Lote
                </h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    metrics.isSelfIntersecting
                      ? 'bg-red-100 text-red-700'
                      : metrics.isConvex
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {metrics.isSelfIntersecting
                    ? 'Auto-intersección'
                    : metrics.isConvex
                      ? 'Polígono convexo'
                      : 'Polígono cóncavo'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-emerald-200/80 bg-white p-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Área Total</p>
                  <p className="font-mono-tabular mt-0.5 text-xl font-bold text-emerald-900">
                    {metrics.areaM2.toFixed(2)} <span className="text-xs font-semibold">m²</span>
                  </p>
                  <p className="font-mono-tabular text-[10px] text-slate-500">
                    {metrics.areaHa.toFixed(4)} ha ·{' '}
                    <span className={areaDeltaM2 >= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                      {areaDeltaM2 >= 0 ? '+' : ''}
                      {areaDeltaM2.toFixed(1)} m² vs GPS
                    </span>
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Perímetro</p>
                  <p className="font-mono-tabular mt-0.5 text-xl font-bold text-slate-900">
                    {metrics.perimeterM.toFixed(2)} <span className="text-xs font-semibold">m</span>
                  </p>
                  <p className="font-mono-tabular text-[10px] text-slate-500">
                    Σ Ángulos: {metrics.angleSumDeg.toFixed(1)}°
                  </p>
                </div>
              </div>

              {metrics.diagonals.length === 2 && (
                <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px]">
                  {metrics.diagonals.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded-md bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80"
                    >
                      <span className="text-slate-500">Diag. {d.id}</span>
                      <span className="font-mono-tabular font-semibold text-slate-800">
                        {d.length.toFixed(2)} m
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 2. Control específico de desplazamiento para P4 (solo en el lote piloto Sotará) */}
            {isSotaraExample && vertices.length === 4 && (
              <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-amber-700" />
                  <div>
                    <h2 className="text-xs font-bold text-amber-950">
                      Ajuste P4 (Suroeste · Foto 3)
                    </h2>
                    <p className="text-[11px] text-amber-800/85">
                      Desplazamiento hacia el Sur / afuera (+Y)
                    </p>
                  </div>
                </div>
                <span className="font-mono-tabular rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-bold text-white shadow-2xs">
                  {p4SouthOffsetM >= 0
                    ? `+${p4SouthOffsetM.toFixed(2)}`
                    : p4SouthOffsetM.toFixed(2)}{' '}
                  m
                </span>
              </div>

              <div className="mt-3">
                <input
                  type="range"
                  aria-label="Desplazamiento de P4 hacia el Sur / afuera"
                  min={SOTARA_PLOT_METADATA.p4OffsetMinM}
                  max={SOTARA_PLOT_METADATA.p4OffsetMaxM}
                  step={0.05}
                  value={p4SouthOffsetM}
                  onChange={(e) => onChangeP4SouthOffset(Number(e.target.value))}
                  style={{
                    background: `linear-gradient(to right, #f59e0b 0%, #f59e0b ${
                      ((p4SouthOffsetM - SOTARA_PLOT_METADATA.p4OffsetMinM) /
                        (SOTARA_PLOT_METADATA.p4OffsetMaxM - SOTARA_PLOT_METADATA.p4OffsetMinM)) *
                      100
                    }%, #fde68a ${
                      ((p4SouthOffsetM - SOTARA_PLOT_METADATA.p4OffsetMinM) /
                        (SOTARA_PLOT_METADATA.p4OffsetMaxM - SOTARA_PLOT_METADATA.p4OffsetMinM)) *
                      100
                    }%, #fde68a 100%)`,
                  }}
                  className="agro-slider w-full"
                />
                <div className="font-mono-tabular mt-1.5 flex items-center justify-between text-[10px] font-medium text-amber-900/75">
                  <span>-3.0 m</span>
                  <span>0.0 m (GPS)</span>
                  <span>+2.0 m</span>
                  <span>+4.0 m</span>
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-1.5">
                {[
                  { label: 'GPS puro (0m)', val: 0 },
                  { label: 'Inicial (+2.0m)', val: 2.0 },
                  { label: 'Máx (+4.0m)', val: 4.0 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => onChangeP4SouthOffset(preset.val)}
                    className={`flex-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      Math.abs(p4SouthOffsetM - preset.val) < 0.01
                        ? 'border-amber-500 bg-amber-600 text-white'
                        : 'border-amber-200 bg-white text-amber-900 hover:bg-amber-100/70'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </section>
            )}

            {/* 3. Lados y ajuste con decámetro */}
            <section className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Ruler className="h-4 w-4 text-emerald-700" />
                  <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
                    Lados y Decámetro
                  </h2>
                </div>
                {vertices.length === 4 && (
                  <button
                    type="button"
                    onClick={() => setShowTriangulation((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-emerald-50 hover:text-emerald-800"
                  >
                    <Triangle className="h-3 w-3" />
                    <span>{showTriangulation ? 'Ocultar triangulación' : 'Triangulación'}</span>
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {metrics.edges.map((edge, idx) => (
                  <div
                    key={`side-row-${edge.index}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800">
                        {edge.fromId} → {edge.toId}
                      </p>
                      <p className="font-mono-tabular text-[10px] text-slate-500">
                        Az {edge.azimuthDeg.toFixed(1)}°{' '}
                        {formatCardinalFromAzimuth(edge.azimuthDeg)}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="0.05"
                        min="0.5"
                        aria-label={`Longitud lado ${edge.fromId}-${edge.toId}`}
                        value={edgeDrafts[idx] ?? ''}
                        onChange={(e) => {
                          const next = [...edgeDrafts];
                          next[idx] = e.target.value;
                          setEdgeDrafts(next);
                        }}
                        onBlur={() => {
                          const parsed = Number(edgeDrafts[idx]);
                          if (Number.isFinite(parsed) && parsed > 0.2) {
                            if (Math.abs(parsed - edge.length) > 0.005) {
                              onEditEdgeLength(idx, parsed);
                            }
                          } else {
                            const next = [...edgeDrafts];
                            next[idx] = edge.length.toFixed(2);
                            setEdgeDrafts(next);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            (e.currentTarget as HTMLInputElement).blur();
                          }
                        }}
                        className="font-mono-tabular w-20 rounded-md border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 focus:outline-none"
                      />
                      <span className="text-[11px] font-medium text-slate-500">m</span>
                    </div>
                  </div>
                ))}
              </div>

              {showTriangulation && vertices.length === 4 && (
                <form
                  onSubmit={handleTriangulationSubmit}
                  className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3"
                >
                  <p className="text-[11px] font-semibold text-emerald-950">
                    Reconstrucción exacta con decámetro (4 lados + diagonal P1–P3)
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-emerald-800/80">
                    Ingresa las 5 medidas tomadas en campo para recalcular los vértices por Ley de
                    Cosenos con origen en P1.
                  </p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    {(
                      [
                        ['s12', 'P1–P2 (m)'],
                        ['s23', 'P2–P3 (m)'],
                        ['s34', 'P3–P4 (m)'],
                        ['s41', 'P4–P1 (m)'],
                        ['d13', 'Diagonal P1–P3 (m)'],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className={`flex flex-col gap-0.5 ${key === 'd13' ? 'col-span-2' : ''}`}
                      >
                        <span className="text-[10px] font-medium text-slate-600">{label}</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0.5"
                          value={triDraft[key]}
                          onChange={(e) =>
                            setTriDraft((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="font-mono-tabular rounded-md border border-emerald-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                  {triError && (
                    <p className="mt-2 text-[11px] font-medium text-red-700">{triError}</p>
                  )}
                  <button
                    type="submit"
                    className="mt-2.5 w-full rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-800"
                  >
                    Aplicar medidas de decámetro
                  </button>
                </form>
              )}
            </section>

            {/* 4. Editor de vértices (Coordenadas Locales en metros y GPS) */}
            <section className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-emerald-700" />
                  <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
                    Vértices (Horario)
                  </h2>
                </div>
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCoordTab('local')}
                    className={`rounded-md px-2 py-0.5 font-semibold transition ${
                      coordTab === 'local'
                        ? 'bg-white text-emerald-800 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Metros (X,Y)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoordTab('gps')}
                    className={`rounded-md px-2 py-0.5 font-semibold transition ${
                      coordTab === 'gps'
                        ? 'bg-white text-emerald-800 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    GPS (Lat,Lng)
                  </button>
                </div>
              </div>

              {!isFrameAlignedToP1P2 && (
                <button
                  type="button"
                  onClick={onRealignFrameToP1P2}
                  className="mb-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-900 transition hover:bg-teal-100"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>Re-alinear origen (0,0) en P1 y eje X en P1→P2</span>
                </button>
              )}

              <div className="space-y-2">
                {vertices.map((v, idx) => {
                  const angle = metrics.angles[idx];
                  const isSelected = selectedVertexIndex === idx;
                  const isP4 = v.id === 'P4';
                  return (
                    <div
                      key={v.id}
                      onClick={() => onSelectVertex(idx)}
                      className={`rounded-lg border p-2.5 transition ${
                        isSelected
                          ? isP4
                            ? 'border-amber-400 bg-amber-50/40'
                            : 'border-emerald-400 bg-emerald-50/40'
                          : 'border-slate-200 bg-slate-50/40 hover:border-slate-300'
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex h-5 w-6 items-center justify-center rounded text-[10px] font-bold text-white ${
                              isP4
                                ? 'bg-amber-600'
                                : v.id === 'P1'
                                  ? 'bg-teal-700'
                                  : 'bg-emerald-700'
                            }`}
                          >
                            {v.id}
                          </span>
                          <span className="text-xs font-semibold text-slate-800">
                            {v.shortLabel}
                          </span>
                          <span className="text-[10px] text-slate-400">({v.photoRef})</span>
                        </div>
                        {angle && (
                          <span className="font-mono-tabular rounded bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-800 ring-1 ring-slate-200">
                            ∠ {angle.angleDeg.toFixed(1)}°
                          </span>
                        )}
                      </div>

                      {coordTab === 'local' ? (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1">
                            <span className="text-[10px] font-bold text-slate-400">X</span>
                            <input
                              type="number"
                              step="0.05"
                              value={Number(v.pos.x.toFixed(2))}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) {
                                  onEditVertexLocal(idx, { x: val, y: v.pos.y });
                                }
                              }}
                              className="font-mono-tabular w-full bg-transparent text-right text-xs font-medium text-slate-900 focus:outline-none"
                            />
                            <span className="text-[10px] text-slate-400">m</span>
                          </label>
                          <label className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1">
                            <span className="text-[10px] font-bold text-slate-400">Y</span>
                            <input
                              type="number"
                              step="0.05"
                              value={Number(v.pos.y.toFixed(2))}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) {
                                  onEditVertexLocal(idx, { x: v.pos.x, y: val });
                                }
                              }}
                              className="font-mono-tabular w-full bg-transparent text-right text-xs font-medium text-slate-900 focus:outline-none"
                            />
                            <span className="text-[10px] text-slate-400">m</span>
                          </label>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex flex-col gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-1">
                            <span className="text-[9px] font-bold text-slate-400 uppercase">
                              Lat
                            </span>
                            <input
                              type="number"
                              step="0.000005"
                              value={Number(v.gps.lat.toFixed(7))}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) {
                                  onEditVertexGps(idx, { lat: val, lng: v.gps.lng });
                                }
                              }}
                              className="font-mono-tabular w-full bg-transparent text-xs font-medium text-slate-900 focus:outline-none"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-1">
                            <span className="text-[9px] font-bold text-slate-400 uppercase">
                              Lng
                            </span>
                            <input
                              type="number"
                              step="0.000005"
                              value={Number(v.gps.lng.toFixed(7))}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) {
                                  onEditVertexGps(idx, { lat: v.gps.lat, lng: val });
                                }
                              }}
                              className="font-mono-tabular w-full bg-transparent text-xs font-medium text-slate-900 focus:outline-none"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>
    </aside>
  );
}

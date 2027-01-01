import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Construction,
  Crosshair,
  MapPin,
  Mountain,
  PanelLeftClose,
  PanelLeftOpen,
  Pentagon,
  Ruler,
  SlidersHorizontal,
  Sprout,
  Triangle,
  X,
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
  // Drawer móvil (< 1024px)
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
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
  isMobileOpen = false,
  onCloseMobile,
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
  const [isCollapsed, setIsCollapsed] = useState(false);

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

  const renderCollapsedRail = () => (
    <aside className="hidden h-full w-11 shrink-0 flex-col items-center border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 lg:flex">
      <button
        type="button"
        onClick={() => setIsCollapsed(false)}
        title="Expandir inspector lateral"
        aria-label="Expandir inspector lateral"
        className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
      >
        <PanelLeftOpen size={15} strokeWidth={1.65} />
      </button>
      <div className="flex flex-col gap-1.5">
        {(
          [
            { id: 'realism', label: t('tabRealism'), icon: Mountain },
            { id: 'structure', label: t('tabPosts'), icon: Construction },
            { id: 'layout', label: t('tabPlanting'), icon: Sprout },
            { id: 'terrain', label: t('tabPlot'), icon: MapPin },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              title={label}
              onClick={() => {
                onChangeTab(id);
                setIsCollapsed(false);
              }}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition ${
                active
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-tint)] text-[var(--accent-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon size={15} strokeWidth={1.65} />
            </button>
          );
        })}
      </div>
    </aside>
  );

  const renderInspectorInner = (isDrawer: boolean) => (
    <>
      {isDrawer && (
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={15} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Ajustes del lote
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Cerrar ajustes del lote"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <X size={16} strokeWidth={1.65} />
          </button>
        </div>
      )}

      {/* Encabezado del inspector: pestañas segmentadas + botón colapsar (escritorio) */}
      <div className="flex items-center gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
        <div className="grid flex-1 grid-cols-4 gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
          {(
            [
              { id: 'realism', label: t('tabRealism'), icon: Mountain, count: null },
              { id: 'structure', label: t('tabPosts'), icon: Construction, count: structure.stats.totalPosts },
              { id: 'layout', label: t('tabPlanting'), icon: Sprout, count: plantingLayout.stats.activeCount },
              { id: 'terrain', label: t('tabPlot'), icon: MapPin, count: `${metrics.areaM2.toFixed(0)}m²` },
            ] as const
          ).map(({ id, label, icon: Icon, count }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeTab(id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-[4px] px-1 py-1 text-[10.5px] transition ${
                  active
                    ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-float)]'
                    : 'border border-transparent font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon
                  size={14}
                  strokeWidth={1.65}
                  className={active ? 'text-[var(--accent-primary)]' : 'opacity-75'}
                />
                <span className="truncate">{label}</span>
                {count !== null && (
                  <span className="font-data text-[9.5px] text-[var(--text-muted)]">{count}</span>
                )}
              </button>
            );
          })}
        </div>

        {!isDrawer && (
          <button
            type="button"
            onClick={() => setIsCollapsed(true)}
            title="Colapsar inspector lateral"
            aria-label="Colapsar inspector lateral"
            className="hidden h-8 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] lg:inline-flex"
          >
            <PanelLeftClose size={15} strokeWidth={1.65} />
          </button>
        )}
      </div>

      {/* Contenido scrollable de la pestaña activa */}
      <div
        className="flex-1 overflow-y-auto px-3 py-3"
        style={isDrawer ? { paddingBottom: 'calc(16px + env(safe-area-inset-bottom, 0px))' } : undefined}
      >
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
          <div className="divide-y divide-[var(--border-hairline)]">
            {/* Accesos rápidos a Definir Terreno Universal (N vértices) y Ejemplo Sotará */}
            <div className="flex gap-1.5 pb-3">
              <button
                type="button"
                onClick={onOpenDefineTerrain}
                className="ui-btn-touch flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--accent-primary-hover)]"
              >
                <Pentagon size={14} strokeWidth={1.65} />
                <span>{t('defineTerrain')}</span>
                <span className="font-data text-[11px] opacity-85">({vertices.length})</span>
              </button>
              {!isSotaraExample && (
                <button
                  type="button"
                  onClick={onLoadSotaraExample}
                  className="ui-btn-touch inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  <MapPin size={14} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                  <span>Sotará</span>
                </button>
              )}
            </div>

            {/* Alerta de geometría si el polígono se cruza (turf.kinks) */}
            {metrics.isSelfIntersecting && (
              <div
                className="flex items-start gap-2 py-3 text-xs"
                style={{ color: 'var(--accent-danger)' }}
              >
                <AlertTriangle size={15} strokeWidth={1.65} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">Cruce de bordes detectado (turf.kinks)</p>
                  <p className="mt-0.5 text-[11.5px] opacity-90">
                    Arrastra los vértices o reordénalos en &quot;Definir Terreno&quot; para eliminar el
                    cruce.
                  </p>
                </div>
              </div>
            )}

            {/* 1. Resumen geométrico en tiempo real (banda KPI limpia sin cajas anidadas) */}
            <section className="py-3">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="ui-section-title">Métricas del lote</h2>
                <span className="inline-flex items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor: metrics.isSelfIntersecting
                        ? 'var(--accent-danger)'
                        : metrics.isConvex
                          ? 'var(--accent-primary)'
                          : 'var(--accent-earth)',
                    }}
                  />
                  {metrics.isSelfIntersecting
                    ? 'Auto-intersección'
                    : metrics.isConvex
                      ? 'Convexo'
                      : 'Cóncavo'}
                </span>
              </div>

              <div className="ui-kpi-band grid-cols-2 divide-x divide-[var(--border-hairline)]">
                <div className="p-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">Área total</p>
                  <p className="font-data mt-0.5 text-[18px] font-semibold leading-tight text-[var(--text-primary)]">
                    {metrics.areaM2.toFixed(2)} <span className="text-[11px] font-normal text-[var(--text-secondary)]">m²</span>
                  </p>
                  <p className="font-data mt-0.5 text-[10px] text-[var(--text-secondary)]">
                    {metrics.areaHa.toFixed(4)} ha ({areaDeltaM2 >= 0 ? '+' : ''}{areaDeltaM2.toFixed(1)} m²)
                  </p>
                </div>

                <div className="p-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">Perímetro</p>
                  <p className="font-data mt-0.5 text-[18px] font-semibold leading-tight text-[var(--text-primary)]">
                    {metrics.perimeterM.toFixed(2)} <span className="text-[11px] font-normal text-[var(--text-secondary)]">m</span>
                  </p>
                  <p className="font-data mt-0.5 text-[10px] text-[var(--text-secondary)]">
                    Σ Ángulos: {metrics.angleSumDeg.toFixed(1)}°
                  </p>
                </div>
              </div>

              {metrics.diagonals.length === 2 && (
                <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                  {metrics.diagonals.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1"
                    >
                      <span className="text-[var(--text-secondary)]">Diag. {d.id}</span>
                      <span className="font-data font-medium text-[var(--text-primary)]">
                        {d.length.toFixed(2)} m
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 2. Control específico de desplazamiento para P4 (solo en el lote piloto Sotará) */}
            {isSotaraExample && vertices.length === 4 && (
              <section className="py-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <SlidersHorizontal size={14} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
                  <h2 className="ui-section-title">Ajuste P4 (Sur / +Y)</h2>
                </div>
                <span className="font-data rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)]">
                  {p4SouthOffsetM >= 0
                    ? `+${p4SouthOffsetM.toFixed(2)}`
                    : p4SouthOffsetM.toFixed(2)}{' '}
                  m
                </span>
              </div>

              <div className="mt-2.5">
                <input
                  type="range"
                  aria-label="Desplazamiento de P4 hacia el Sur / afuera"
                  min={SOTARA_PLOT_METADATA.p4OffsetMinM}
                  max={SOTARA_PLOT_METADATA.p4OffsetMaxM}
                  step={0.05}
                  value={p4SouthOffsetM}
                  onChange={(e) => onChangeP4SouthOffset(Number(e.target.value))}
                  className="w-full"
                />
                <div className="font-data mt-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                  <span>-3.0m</span>
                  <span>0.0m GPS</span>
                  <span>+2.0m</span>
                  <span>+4.0m</span>
                </div>
              </div>

              <div className="mt-2 flex items-center gap-1">
                {[
                  { label: 'GPS (0m)', val: 0 },
                  { label: '+2.0m', val: 2.0 },
                  { label: '+4.0m', val: 4.0 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => onChangeP4SouthOffset(preset.val)}
                    className={`font-data flex-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                      Math.abs(p4SouthOffsetM - preset.val) < 0.01
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-tint)] font-semibold text-[var(--accent-primary)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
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
    </>
  );

  return (
    <>
      {/* Inspector inline de escritorio (>= 1024px) */}
      {isCollapsed ? (
        renderCollapsedRail()
      ) : (
        <aside className="hidden h-full w-[310px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:flex">
          {renderInspectorInner(false)}
        </aside>
      )}

      {/* Drawer superpuesto en móvil y tablet (< 1024px), cerrado por defecto */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-[1100] flex bg-black/45 lg:hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onCloseMobile?.();
          }}
        >
          <aside className="flex h-full w-[310px] max-w-[88vw] flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-modal)]">
            {renderInspectorInner(true)}
          </aside>
        </div>
      )}
    </>
  );
}

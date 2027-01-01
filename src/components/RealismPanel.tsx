import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Droplets,
  KeyRound,
  Loader2,
  Mountain,
  Pause,
  Play,
  Ruler,
  Sun,
  Trash2,
  Trees,
} from 'lucide-react';
import {
  SMALL_PLOT_DEM_WARNING,
  SOLAR_SEASON_META,
  formatCardinalFromAzimuth,
  formatSolarHour,
  isSatelliteElevationSource,
  isSmallPlotForDem,
  resolveElevationSourceId,
  type ContourAnalysisResult,
  type DiagonalChoice,
  type ElevationSourceId,
  type ErosionAssessment,
  type FlowAnalysisResult,
  type ObstacleKind,
  type PolygonMetrics,
  type RowAlignmentStatus,
  type SolarConfig,
  type SolarExposureSummary,
  type SolarPositionResult,
  type SolarSeasonId,
  type TerrainObstacle,
  type TerrainSlopeConfig,
  type TriangulationInput,
  type WaterLayerVisibility,
} from '../geo';
import { useI18n } from '../i18n';
import { WaterLayersToolbar } from './WaterLayersToolbar';

interface RealismPanelProps {
  // 1. Pendiente, motor DEM multi-fuente y erosión
  slopeConfig: TerrainSlopeConfig;
  onChangeSlopeConfig: (patch: Partial<TerrainSlopeConfig>) => void;
  onSelectElevationSource: (sourceId: ElevationSourceId) => void;
  onChangeDemSmoothing: (smoothing: number) => void;
  onOpenApiKeys: () => void;
  demLoading: boolean;
  demError: string | null;
  erosion: ErosionAssessment;
  onAlignRowsToContour: (recommendedAngleDeg: number) => void;
  minPostLengthM: number;
  maxPostLengthM: number;
  // 2. Obstáculos reales
  obstacles: TerrainObstacle[];
  placingObstacleKind: ObstacleKind | null;
  onChangePlacingObstacleKind: (kind: ObstacleKind | null) => void;
  onQuickAddObstacle: (kind: ObstacleKind) => void;
  onUpdateObstacleRadius: (id: string, radiusM: number) => void;
  onRemoveObstacle: (id: string) => void;
  excludedPlantsCount: number;
  adjustedPostsCount: number;
  // 3. Simulador solar (Sotará 2.19° N)
  solarConfig: SolarConfig;
  onChangeSolarConfig: (patch: Partial<SolarConfig>) => void;
  solarPos: SolarPositionResult;
  solarExposure: SolarExposureSummary;
  isSunPlaying: boolean;
  onToggleSunPlaying: () => void;
  // 4. Calibración con cinta métrica
  metrics: PolygonMetrics;
  isTapeCalibrated: boolean;
  onApplyCalibration: (input: TriangulationInput) => { ok: boolean; error?: string };
  // 5. Hidrología y Capas de Agua y Relieve (Bloque 6)
  contourAnalysis?: ContourAnalysisResult;
  flowAnalysis?: FlowAnalysisResult;
  rowAlignment?: RowAlignmentStatus;
  waterLayers?: WaterLayerVisibility;
  onChangeWaterLayers?: (patch: Partial<WaterLayerVisibility>) => void;
  onOpenHydrologyClimate?: () => void;
}

const OBSTACLE_META: Record<
  ObstacleKind,
  { label: string; colorClass: string; badgeClass: string }
> = {
  tree: {
    label: 'Árbol',
    colorClass: 'text-emerald-800',
    badgeClass: 'bg-emerald-100 text-emerald-900',
  },
  rock: {
    label: 'Piedra',
    colorClass: 'text-slate-700',
    badgeClass: 'bg-slate-200 text-slate-800',
  },
  wet_zone: {
    label: 'Zona húmeda',
    colorClass: 'text-sky-800',
    badgeClass: 'bg-sky-100 text-sky-900',
  },
};

export function RealismPanel({
  slopeConfig,
  onChangeSlopeConfig,
  onSelectElevationSource,
  onChangeDemSmoothing,
  onOpenApiKeys,
  demLoading,
  demError,
  erosion,
  onAlignRowsToContour,
  minPostLengthM,
  maxPostLengthM,
  obstacles,
  placingObstacleKind,
  onChangePlacingObstacleKind,
  onQuickAddObstacle,
  onUpdateObstacleRadius,
  onRemoveObstacle,
  excludedPlantsCount,
  adjustedPostsCount,
  solarConfig,
  onChangeSolarConfig,
  solarPos,
  solarExposure,
  isSunPlaying,
  onToggleSunPlaying,
  metrics,
  isTapeCalibrated,
  onApplyCalibration,
  contourAnalysis,
  flowAnalysis,
  rowAlignment,
  waterLayers,
  onChangeWaterLayers,
  onOpenHydrologyClimate,
}: RealismPanelProps) {
  const { t } = useI18n();
  const [diagChoice, setDiagChoice] = useState<DiagonalChoice>('P1-P3');
  const [calDraft, setCalDraft] = useState({
    s12: metrics.edges[0]?.length.toFixed(2) ?? '23.68',
    s23: metrics.edges[1]?.length.toFixed(2) ?? '16.22',
    s34: metrics.edges[2]?.length.toFixed(2) ?? '15.16',
    s41: metrics.edges[3]?.length.toFixed(2) ?? '19.63',
    diag: metrics.diagonals[0]?.length.toFixed(2) ?? '30.91',
  });
  const [calMessage, setCalMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const diagIdx = diagChoice === 'P1-P3' ? 0 : 1;
    setCalDraft({
      s12: metrics.edges[0]?.length.toFixed(2) ?? '',
      s23: metrics.edges[1]?.length.toFixed(2) ?? '',
      s34: metrics.edges[2]?.length.toFixed(2) ?? '',
      s41: metrics.edges[3]?.length.toFixed(2) ?? '',
      diag: metrics.diagonals[diagIdx]?.length.toFixed(2) ?? '',
    });
  }, [diagChoice, metrics.diagonals, metrics.edges]);

  const handleCalibrationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onApplyCalibration({
      s12: Number(calDraft.s12),
      s23: Number(calDraft.s23),
      s34: Number(calDraft.s34),
      s41: Number(calDraft.s41),
      diagonal: diagChoice,
      diagonalLength: Number(calDraft.diag),
    });
    if (res.ok) {
      setCalMessage({
        kind: 'ok',
        text: 'Polígono calibrado al centímetro. Plantas, postes, 3D y replanteo recalculados.',
      });
    } else {
      setCalMessage({
        kind: 'err',
        text: res.error ?? 'Las medidas no cierran geométricamente.',
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Topografía real (Open-Meteo DEM) / Pendiente Manual y alerta de erosión */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Mountain className="h-4 w-4 text-emerald-700" />
            <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
              {t('topoHeader')}
            </h2>
          </div>
          <span className="font-mono-tabular rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-900">
            {(() => {
              const src = resolveElevationSourceId(slopeConfig);
              if (src === 'flat') return '0° (0%)';
              if (isSatelliteElevationSource(src) && slopeConfig.demGrid) {
                return `${slopeConfig.demGrid.estimatedSlopeDeg}° (${slopeConfig.demGrid.estimatedSlopePct}%)`;
              }
              return `${slopeConfig.slopeDeg}° (${(Math.tan((slopeConfig.slopeDeg * Math.PI) / 180) * 100).toFixed(0)}%)`;
            })()}
          </span>
        </div>

        {/* Selector de motor topográfico multi-fuente */}
        {(() => {
          const activeSource = resolveElevationSourceId(slopeConfig);
          const isSat = isSatelliteElevationSource(activeSource);
          const smallPlot = isSmallPlotForDem(metrics.bounds, metrics.areaM2);
          return (
            <>
              <div className="mb-2.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-[11px] font-bold">
                {(
                  [
                    { id: 'flat', label: 'Plano 0%' },
                    { id: 'aws-terrarium', label: 'AWS 30m (Gratis)' },
                    { id: 'maptiler-rgb', label: 'MapTiler RGB' },
                    { id: 'manual', label: t('manualSlope') },
                  ] as const
                ).map((opt) => {
                  const active =
                    activeSource === opt.id ||
                    (opt.id === 'aws-terrarium' && activeSource === 'open-meteo');
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={demLoading}
                      onClick={() => onSelectElevationSource(opt.id)}
                      className={`rounded-md px-1.5 py-1.5 transition ${
                        active
                          ? opt.id === 'flat' || opt.id === 'manual'
                            ? 'bg-emerald-700 text-white shadow-2xs'
                            : 'bg-sky-700 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {isSat && (
                <div className="mb-3 space-y-2 rounded-lg border border-sky-200 bg-sky-50/60 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-bold text-sky-950">
                      {slopeConfig.demGrid?.sourceName ?? 'DEM Satelital'}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={onOpenApiKeys}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-amber-50"
                      >
                        <KeyRound className="h-3 w-3 text-amber-600" />
                        <span>Keys</span>
                      </button>
                      <button
                        type="button"
                        disabled={demLoading}
                        onClick={() => onSelectElevationSource(activeSource)}
                        className="inline-flex items-center gap-1 rounded-md bg-sky-700 px-2 py-1 text-[10.5px] font-bold text-white transition hover:bg-sky-800 disabled:opacity-60"
                      >
                        {demLoading ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>...</span>
                          </>
                        ) : (
                          <span>Actualizar</span>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Slider Suavizado DEM (0% a 100%) */}
                  <div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-sky-950">Suavizado DEM</span>
                      <span className="font-mono-tabular font-bold text-sky-900">
                        {Math.round(slopeConfig.demSmoothing ?? 0)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Suavizado DEM en panel lateral"
                      min={0}
                      max={100}
                      step={5}
                      value={slopeConfig.demSmoothing ?? 0}
                      onChange={(e) => onChangeDemSmoothing(Number(e.target.value))}
                      className="mt-1 h-1.5 w-full cursor-pointer accent-sky-700"
                    />
                  </div>

                  {slopeConfig.demGrid && (
                    <div className="grid grid-cols-3 gap-1.5 text-center font-mono-tabular">
                      <div className="rounded bg-white p-1.5 ring-1 ring-sky-200/80">
                        <p className="text-[9px] text-slate-500">Min / Max</p>
                        <p className="text-[10.5px] font-extrabold text-sky-950">
                          {slopeConfig.demGrid.minMsnm.toFixed(0)}/{slopeConfig.demGrid.maxMsnm.toFixed(0)}m
                        </p>
                      </div>
                      <div className="rounded bg-white p-1.5 ring-1 ring-sky-200/80">
                        <p className="text-[9px] text-slate-500">Desnivel Δ</p>
                        <p className="text-[10.5px] font-extrabold text-sky-950">
                          {slopeConfig.demGrid.reliefM.toFixed(2)} m
                        </p>
                      </div>
                      <div className="rounded bg-white p-1.5 ring-1 ring-sky-200/80">
                        <p className="text-[9px] text-slate-500">Escorrentía</p>
                        <p className="text-[10.5px] font-extrabold text-sky-950">
                          {slopeConfig.demGrid.estimatedFallAzimuthDeg}°{' '}
                          {formatCardinalFromAzimuth(slopeConfig.demGrid.estimatedFallAzimuthDeg)}
                        </p>
                      </div>
                    </div>
                  )}

                  {smallPlot && (
                    <div className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-[10px] leading-snug text-amber-950">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span>{SMALL_PLOT_DEM_WARNING}</span>
                    </div>
                  )}

                  {slopeConfig.demGrid?.attribution && (
                    <p className="text-[9.5px] leading-tight text-sky-900/75">
                      {slopeConfig.demGrid.resolutionLabel} · {slopeConfig.demGrid.attribution}
                    </p>
                  )}

                  {demError && (
                    <p className="rounded bg-red-50 px-2 py-1 text-[10.5px] font-semibold text-red-800">
                      {demError}
                    </p>
                  )}
                </div>
              )}

              {activeSource === 'flat' && (
                <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/40 px-2.5 py-2 text-[10.5px] text-emerald-950">
                  <span>
                    Terreno plano 0% (escala 1:1). Ideal para lotes pequeños (&lt; 60 m) o terrazas.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenApiKeys}
                    className="shrink-0 rounded-md border border-emerald-300 bg-white px-2 py-1 text-[10px] font-bold text-emerald-900 hover:bg-emerald-100"
                  >
                    API Keys
                  </button>
                </div>
              )}
            </>
          );
        })()}

        {/* Controles de Pendiente Manual (solo cuando el motor activo es Manual) */}
        {resolveElevationSourceId(slopeConfig) === 'manual' && (
          <>
        {/* Inclinación en grados */}
        <div>
          <input
            type="range"
            aria-label="Inclinación del lote en grados"
            min={0}
            max={35}
            step={1}
            value={slopeConfig.slopeDeg}
            onChange={(e) => onChangeSlopeConfig({ slopeDeg: Number(e.target.value) })}
            className="h-2 w-full cursor-pointer accent-emerald-700"
          />
          <div className="mt-1.5 flex gap-1.5">
            {[
              { label: '0° Plano', val: 0 },
              { label: '12° Media', val: 12 },
              { label: '22° Fuerte', val: 22 },
            ].map((p) => (
              <button
                key={p.val}
                type="button"
                onClick={() => onChangeSlopeConfig({ slopeDeg: p.val })}
                className={`flex-1 rounded-md border py-1 text-[10.5px] font-semibold transition ${
                  slopeConfig.slopeDeg === p.val
                    ? 'border-emerald-600 bg-emerald-700 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Dirección de la caída del agua */}
        <div className="mt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700">Dirección caída del agua</span>
            <span className="font-mono-tabular font-bold text-sky-800">
              {slopeConfig.fallAzimuthDeg}° {formatCardinalFromAzimuth(slopeConfig.fallAzimuthDeg)}
            </span>
          </div>
          <input
            type="range"
            aria-label="Dirección de la caída del agua en grados"
            min={0}
            max={360}
            step={5}
            value={slopeConfig.fallAzimuthDeg}
            onChange={(e) => onChangeSlopeConfig({ fallAzimuthDeg: Number(e.target.value) })}
            className="mt-1 h-2 w-full cursor-pointer accent-sky-600"
          />
          <div className="font-mono-tabular flex justify-between text-[9.5px] text-slate-400">
            <span>0° N</span>
            <span>90° E</span>
            <span>180° S</span>
            <span>270° O</span>
            <span>360°</span>
          </div>
        </div>
          </>
        )}

        {/* Techo paralelo a la pendiente vs techo nivelado */}
        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-semibold text-slate-700">Ajuste de altura del techo</p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onChangeSlopeConfig({ roofMode: 'parallel' })}
              className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                slopeConfig.roofMode === 'parallel'
                  ? 'border-emerald-600 bg-emerald-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Paralelo a pendiente
            </button>
            <button
              type="button"
              onClick={() => onChangeSlopeConfig({ roofMode: 'level' })}
              className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                slopeConfig.roofMode === 'level'
                  ? 'border-emerald-600 bg-emerald-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Techo nivelado
            </button>
          </div>
          {slopeConfig.slopeDeg > 0 && (
            <p className="font-mono-tabular mt-1.5 text-[10.5px] text-slate-500">
              Largo de postes resultante:{' '}
              <strong className="text-slate-800">
                {minPostLengthM.toFixed(2)} m – {maxPostLengthM.toFixed(2)} m
              </strong>
            </p>
          )}
        </div>

        {/* Aviso de erosión según orientación de surcos */}
        <div
          className={`mt-3 rounded-lg border p-2.5 text-[11px] ${
            erosion.severity === 'danger'
              ? 'border-red-300 bg-red-50 text-red-900'
              : erosion.severity === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
          }`}
        >
          <div className="flex items-start gap-2">
            {erosion.hasRisk ? (
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  erosion.severity === 'danger' ? 'text-red-600' : 'text-amber-600'
                }`}
              />
            ) : (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            )}
            <div>
              <p className="leading-snug font-medium">{erosion.message}</p>
              {erosion.hasRisk && (
                <button
                  type="button"
                  onClick={() => onAlignRowsToContour(erosion.recommendedContourRowAngleDeg)}
                  className="mt-2 inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[10.5px] font-bold text-white transition hover:bg-emerald-800"
                >
                  <Compass className="h-3 w-3" />
                  <span>
                    Alinear surcos a {erosion.recommendedContourRowAngleDeg}° (curva a nivel)
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 1.5 Capas de Agua y Relieve + Botón Anti-Erosión (Bloque 6) */}
      {waterLayers && onChangeWaterLayers && contourAnalysis && rowAlignment && (
        <WaterLayersToolbar
          layers={waterLayers}
          onChangeLayers={onChangeWaterLayers}
          contourAnalysis={contourAnalysis}
          rowAlignment={rowAlignment}
          onAlignRowsToContour={onAlignRowsToContour}
          atRiskPlantsCount={flowAnalysis?.atRiskPlantIds.length ?? 0}
          onOpenFullPanel={onOpenHydrologyClimate}
        />
      )}

      {/* 2. Obstáculos reales (árboles, piedras, zonas húmedas) */}
      <section className="rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Trees className="h-4 w-4 text-emerald-700" />
            <h2 className="text-xs font-bold tracking-wider text-slate-700 uppercase">
              {t('obstaclesHeader')} ({obstacles.length})
            </h2>
          </div>
          {(excludedPlantsCount > 0 || adjustedPostsCount > 0) && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
              -{excludedPlantsCount} pl. · {adjustedPostsCount} pos.
            </span>
          )}
        </div>

        <p className="mb-2.5 text-[11px] text-slate-500">
          Selecciona un tipo y haz clic en el plano 2D (o doble clic para colocar en el lote). Excluye
          automáticamente plantas y postes dentro de su radio.
        </p>

        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { kind: 'tree', label: '+ Árbol', icon: Trees },
              { kind: 'rock', label: '+ Piedra', icon: Mountain },
              { kind: 'wet_zone', label: '+ Húmeda', icon: Droplets },
            ] as const
          ).map(({ kind, label, icon: Icon }) => {
            const active = placingObstacleKind === kind;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => onChangePlacingObstacleKind(active ? null : kind)}
                className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-bold transition ${
                  active
                    ? 'border-emerald-600 bg-emerald-700 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {placingObstacleKind && (
          <div className="mt-2 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-900">
            <span>
              Haz clic en el plano 2D para ubicar <strong>{OBSTACLE_META[placingObstacleKind].label}</strong>
            </span>
            <button
              type="button"
              onClick={() => onQuickAddObstacle(placingObstacleKind)}
              className="shrink-0 rounded bg-emerald-700 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-800"
            >
              Ubicar aquí
            </button>
          </div>
        )}

        {obstacles.length > 0 && (
          <div className="mt-2.5 space-y-1.5">
            {obstacles.map((obs) => (
              <div
                key={obs.id}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold ${OBSTACLE_META[obs.kind].badgeClass}`}
                    >
                      {obs.id}
                    </span>
                    <span className="font-semibold text-slate-800">{obs.label}</span>
                    <span className="font-mono-tabular text-[10px] text-slate-400">
                      ({obs.pos.x.toFixed(1)}, {obs.pos.y.toFixed(1)})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveObstacle(obs.id)}
                    title="Eliminar obstáculo"
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-[10px] text-slate-500">Radio:</span>
                  <input
                    type="range"
                    aria-label={`Radio obstáculo ${obs.id}`}
                    min={0.5}
                    max={4.0}
                    step={0.1}
                    value={obs.radiusM}
                    onChange={(e) => onUpdateObstacleRadius(obs.id, Number(e.target.value))}
                    className="h-1.5 flex-1 cursor-pointer accent-emerald-700"
                  />
                  <span className="font-mono-tabular w-11 text-right text-[10.5px] font-bold text-slate-800">
                    {obs.radiusM.toFixed(1)} m
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Simulador de sol para Sotará, Cauca (Lat 2.19° N) */}
      <section className="rounded-xl border border-amber-200/90 bg-amber-50/40 p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sun className="h-4 w-4 text-amber-600" />
            <h2 className="text-xs font-bold tracking-wider text-amber-950 uppercase">
              {t('solarHeader')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onToggleSunPlaying}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10.5px] font-bold transition ${
              isSunPlaying
                ? 'bg-amber-600 text-white'
                : 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
            }`}
          >
            {isSunPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{isSunPlaying ? 'Pausar' : 'Animar sol'}</span>
          </button>
        </div>

        {/* Hora del día (6:00 a 18:00) */}
        <div>
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-amber-950">Hora del día</span>
            <span className="font-mono-tabular font-bold text-amber-900">
              {formatSolarHour(solarConfig.hourOfDay)} · Alt {solarPos.altitudeDeg.toFixed(0)}° · Az{' '}
              {solarPos.azimuthDeg.toFixed(0)}°
            </span>
          </div>
          <input
            type="range"
            aria-label="Hora del día en simulador solar"
            min={6.0}
            max={18.0}
            step={0.25}
            value={solarConfig.hourOfDay}
            onChange={(e) => onChangeSolarConfig({ hourOfDay: Number(e.target.value) })}
            className="mt-1 h-2 w-full cursor-pointer accent-amber-600"
          />
          <div className="font-mono-tabular flex justify-between text-[9.5px] text-amber-900/70">
            <span>06:00</span>
            <span>09:00</span>
            <span>12:00</span>
            <span>15:00</span>
            <span>18:00</span>
          </div>
        </div>

        {/* Época del año */}
        <div className="mt-2.5 grid grid-cols-4 gap-1">
          {(Object.keys(SOLAR_SEASON_META) as SolarSeasonId[]).map((sid) => {
            const active = solarConfig.season === sid;
            return (
              <button
                key={sid}
                type="button"
                onClick={() => onChangeSolarConfig({ season: sid })}
                className={`rounded-md border px-1.5 py-1 text-[10px] font-bold transition ${
                  active
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-amber-200 bg-white text-amber-950 hover:bg-amber-100/70'
                }`}
              >
                {SOLAR_SEASON_META[sid].shortLabel}
              </button>
            );
          })}
        </div>

        {/* Análisis de horas de sol directo por zona */}
        <div className="mt-3 rounded-lg border border-amber-200/80 bg-white p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700">Más sol directo:</span>
            <span className="font-mono-tabular font-bold text-amber-800">
              {solarExposure.bestZone.label} ({solarExposure.bestZone.directSunHours.toFixed(1)} h/día)
            </span>
          </div>
          <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
            {solarExposure.zones.map((z) => {
              const isBest = z.id === solarExposure.bestZone.id;
              return (
                <div
                  key={z.id}
                  className={`rounded-md p-1.5 ${
                    isBest ? 'bg-amber-100 ring-1 ring-amber-400' : 'bg-slate-50 ring-1 ring-slate-200/70'
                  }`}
                >
                  <p className="text-[10px] font-bold text-slate-600">{z.id}</p>
                  <p className="font-mono-tabular text-xs font-extrabold text-amber-950">
                    {z.directSunHours.toFixed(1)}h
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 4. Modo "Calibración con Cinta Métrica" */}
      <section className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Ruler className="h-4 w-4 text-teal-800" />
            <h2 className="text-xs font-bold tracking-wider text-teal-950 uppercase">
              {t('tapeCalHeader')}
            </h2>
          </div>
          {isTapeCalibrated && (
            <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[9.5px] font-bold text-white">
              Calibrado
            </span>
          )}
        </div>

        <p className="text-[11px] leading-snug text-teal-900/85">
          Corrige el error del GPS ingresando los 4 bordes y una diagonal medidos en campo con
          decámetro/piola. Recalcula todo al centímetro.
        </p>

        {metrics.edges.length !== 4 ? (
          <p className="mt-2 rounded-lg border border-teal-200 bg-white p-2.5 text-[11px] text-slate-600">
            Tu lote actual tiene <strong>{metrics.edges.length} vértices</strong>. La triangulación
            directa de 4 lados + diagonal aplica a cuadriláteros; puedes editar la longitud exacta de
            cada borde en la pestaña <strong>Lote</strong> o usar <strong>Definir Terreno</strong>.
          </p>
        ) : (
        <form onSubmit={handleCalibrationSubmit} className="mt-2.5 space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {(['P1-P3', 'P2-P4'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDiagChoice(d)}
                className={`rounded-md border py-1 text-[11px] font-bold transition ${
                  diagChoice === d
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-teal-200 bg-white text-teal-900 hover:bg-teal-50'
                }`}
              >
                Diagonal {d}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['s12', 'Borde P1–P2 (m)'],
                ['s23', 'Borde P2–P3 (m)'],
                ['s34', 'Borde P3–P4 (m)'],
                ['s41', 'Borde P4–P1 (m)'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-0.5">
                <span className="text-[10px] font-semibold text-slate-600">{label}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.5"
                  value={calDraft[key]}
                  onChange={(e) => setCalDraft((prev) => ({ ...prev, [key]: e.target.value }))}
                  className="font-mono-tabular rounded-md border border-teal-200 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </label>
            ))}
            <label className="col-span-2 flex flex-col gap-0.5">
              <span className="text-[10px] font-semibold text-teal-900">
                Diagonal medida {diagChoice} (m)
              </span>
              <input
                type="number"
                step="0.01"
                min="0.5"
                value={calDraft.diag}
                onChange={(e) => setCalDraft((prev) => ({ ...prev, diag: e.target.value }))}
                className="font-mono-tabular rounded-md border border-teal-300 bg-white px-2 py-1 text-xs font-bold text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </label>
          </div>

          {calMessage && (
            <p
              className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                calMessage.kind === 'ok'
                  ? 'bg-emerald-100 text-emerald-900'
                  : 'bg-red-100 text-red-800'
              }`}
            >
              {calMessage.text}
            </p>
          )}

          <button
            type="submit"
            className="w-full rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-teal-800"
          >
            Calibrar polígono con cinta métrica
          </button>
        </form>
        )}
      </section>
    </div>
  );
}

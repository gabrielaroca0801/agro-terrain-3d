import { useEffect } from 'react';
import {
  AlertTriangle,
  Award,
  Calendar,
  CheckCircle2,
  CloudRain,
  CloudSun,
  Compass,
  Droplets,
  Info,
  Loader2,
  Mountain,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Sun,
  Thermometer,
  Waves,
  WifiOff,
  Wind,
  X,
} from 'lucide-react';
import {
  CONTOUR_INTERVAL_OPTIONS,
  formatCardinalFromAzimuth,
  type ClimateAnalysisData,
  type ContourAnalysisResult,
  type ContourIntervalM,
  type FlowAnalysisResult,
  type PlotSuitabilityReport,
  type RowAlignmentStatus,
  type WaterLayerVisibility,
} from '../geo';
import { BUILTIN_CROP_CATALOG, type CropProfile } from '../layout';
import { ClimographSvg } from './ClimographSvg';

interface HydrologyClimateModalProps {
  isOpen: boolean;
  onClose: () => void;
  plotName: string;
  centroidGps: { lat: number; lng: number };
  contourAnalysis: ContourAnalysisResult;
  flowAnalysis: FlowAnalysisResult;
  rowAlignment: RowAlignmentStatus;
  waterLayers: WaterLayerVisibility;
  onChangeWaterLayers: (patch: Partial<WaterLayerVisibility>) => void;
  onAlignRowsToContour: (recommendedAngleDeg: number) => void;
  climate: ClimateAnalysisData | null;
  climateLoading: boolean;
  onRefreshClimate: () => void;
  suitability: PlotSuitabilityReport;
  onSelectCropProfile: (profile: CropProfile) => void;
}

export function HydrologyClimateModal({
  isOpen,
  onClose,
  plotName,
  centroidGps,
  contourAnalysis,
  flowAnalysis,
  rowAlignment,
  waterLayers,
  onChangeWaterLayers,
  onAlignRowsToContour,
  climate,
  climateLoading,
  onRefreshClimate,
  suitability,
  onSelectCropProfile,
}: HydrologyClimateModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeEval = suitability.activeEvaluation;
  const hist = climate?.historical ?? null;
  const forecast = climate?.forecast ?? null;

  const trafficCardStyles =
    activeEval.level === 'optimal'
      ? 'border-emerald-300 bg-emerald-50/75 text-emerald-950'
      : activeEval.level === 'manageable'
        ? 'border-amber-300 bg-amber-50/75 text-amber-950'
        : 'border-red-300 bg-red-50/75 text-red-950';

  const trafficBadgeStyles =
    activeEval.level === 'optimal'
      ? 'bg-emerald-600 text-white'
      : activeEval.level === 'manageable'
        ? 'bg-amber-600 text-white'
        : 'bg-red-600 text-white';

  const handleApplyRecommendedCrop = (catalogCropId: string) => {
    const found = BUILTIN_CROP_CATALOG.find((c) => c.id === catalogCropId);
    if (found) {
      onSelectCropProfile(found);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/45 p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-modal flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg">
        {/* Encabezado */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-3">
          <div className="flex items-center gap-2.5">
            <CloudSun size={18} strokeWidth={1.65} className="text-[var(--accent-water)]" />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                Hidrología, Curvas de Nivel y Clima Agronómico
              </h2>
              <p className="font-data text-[11px] text-[var(--text-secondary)]">
                {plotName} · {centroidGps.lat.toFixed(4)}, {centroidGps.lng.toFixed(4)}
                {suitability.altitudeMsnm !== null
                  ? ` · ${suitability.altitudeMsnm.toLocaleString('es-CO')} msnm (${suitability.altitudeSourceLabel})`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={climateLoading}
              onClick={onRefreshClimate}
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              {climateLoading ? (
                <Loader2 size={14} strokeWidth={1.65} className="animate-spin" />
              ) : (
                <RefreshCw size={14} strokeWidth={1.65} />
              )}
              <span>Actualizar clima</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar panel de Hidrología y Clima"
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X size={16} strokeWidth={1.65} />
            </button>
          </div>
        </div>

        {/* Cuerpo scrollable con 3 secciones claras */}
        <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
          {/* ============================================================== */}
          {/* SECCIÓN 1 — DIAGNÓSTICO HIDROLÓGICO                             */}
          {/* ============================================================== */}
          <section className="space-y-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Droplets className="h-4 w-4 text-sky-700" />
                <h3 className="text-xs font-extrabold tracking-wider text-sky-950 uppercase sm:text-sm">
                  1. Diagnóstico Hidrológico y Escorrentía (D8 + Curvas de Nivel)
                </h3>
              </div>

              {/* Toggles rápidos de capas de agua y relieve */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => onChangeWaterLayers({ showContours: !waterLayers.showContours })}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 transition ${
                    waterLayers.showContours
                      ? 'border-amber-600 bg-amber-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  <Mountain className="h-3 w-3" />
                  <span>Curvas</span>
                </button>
                <select
                  aria-label="Intervalo de curvas de nivel"
                  value={waterLayers.contourIntervalM}
                  onChange={(e) =>
                    onChangeWaterLayers({
                      contourIntervalM: Number(e.target.value) as ContourIntervalM,
                    })
                  }
                  className="font-mono-tabular rounded-md border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-bold text-slate-800"
                >
                  {CONTOUR_INTERVAL_OPTIONS.map((iv) => (
                    <option key={iv} value={iv}>
                      {iv} m
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    onChangeWaterLayers({ showFlowVectors: !waterLayers.showFlowVectors })
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 transition ${
                    waterLayers.showFlowVectors
                      ? 'border-sky-600 bg-sky-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-sky-50'
                  }`}
                >
                  <Waves className="h-3 w-3" />
                  <span>Flujo</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeWaterLayers({ showWaterlogging: !waterLayers.showWaterlogging })
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 transition ${
                    waterLayers.showWaterlogging
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-indigo-50'
                  }`}
                >
                  <Droplets className="h-3 w-3" />
                  <span>Encharcamiento</span>
                </button>
              </div>
            </div>

            {flowAnalysis.isFlatTerrain ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <p className="font-bold">Terreno en modo Plano (0%)</p>
                  <p className="mt-0.5 leading-snug">{flowAnalysis.flatNotice}</p>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <p className="text-[10px] font-semibold text-slate-500 uppercase">
                      Pendiente media
                    </p>
                    <p className="font-mono-tabular mt-0.5 text-lg font-extrabold text-slate-900">
                      {contourAnalysis.meanSlopePct.toFixed(1)}%
                    </p>
                    <p className="font-mono-tabular text-[10.5px] text-slate-500">
                      {contourAnalysis.meanSlopeAngleDeg.toFixed(1)}° · {contourAnalysis.contours.length} curvas
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <p className="text-[10px] font-semibold text-slate-500 uppercase">
                      Caída del agua
                    </p>
                    <p className="font-mono-tabular mt-0.5 text-lg font-extrabold text-sky-900">
                      {contourAnalysis.dominantFallAzimuthDeg}°{' '}
                      {formatCardinalFromAzimuth(contourAnalysis.dominantFallAzimuthDeg)}
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      Surco óptimo: {contourAnalysis.contourRowAngleDeg}°
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <p className="text-[10px] font-semibold text-slate-500 uppercase">
                      Área encharcamiento
                    </p>
                    <p
                      className={`font-mono-tabular mt-0.5 text-lg font-extrabold ${
                        flowAnalysis.waterloggingAreaPct >= 15
                          ? 'text-red-700'
                          : flowAnalysis.waterloggingAreaPct >= 5
                            ? 'text-amber-700'
                            : 'text-emerald-800'
                      }`}
                    >
                      {flowAnalysis.waterloggingAreaPct.toFixed(1)}%
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      {flowAnalysis.sinkCount} sumideros · {flowAnalysis.drainageTrenches.length} zanjas
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <p className="text-[10px] font-semibold text-slate-500 uppercase">
                      Plantas en riesgo
                    </p>
                    <p
                      className={`font-mono-tabular mt-0.5 text-lg font-extrabold ${
                        flowAnalysis.atRiskPlantIds.length > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {flowAnalysis.atRiskPlantIds.length}
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      {flowAnalysis.atRiskPlantIds.length > 0
                        ? 'Riesgo radicular / Fusarium'
                        : 'Sin riesgo concentrado'}
                    </p>
                  </div>
                </div>

                {/* Orientación de surcos vs curvas de nivel */}
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs ${
                    rowAlignment.severity === 'danger'
                      ? 'border-red-300 bg-red-50 text-red-950'
                      : rowAlignment.severity === 'warning'
                        ? 'border-amber-300 bg-amber-50 text-amber-950'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {rowAlignment.severity === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertTriangle
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          rowAlignment.severity === 'danger' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                    )}
                    <div>
                      <p className="font-bold">{rowAlignment.label}</p>
                      <p className="mt-0.5 text-[11.5px] opacity-90">{rowAlignment.detail}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAlignRowsToContour(contourAnalysis.contourRowAngleDeg)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-emerald-800"
                  >
                    <Compass className="h-3.5 w-3.5" />
                    <span>Alinear surcos a curvas ({contourAnalysis.contourRowAngleDeg}°)</span>
                  </button>
                </div>

                {/* Auditoría de plantas afectadas por encharcamiento / cauce */}
                {flowAnalysis.atRiskPlantIds.length > 0 && (
                  <div className="rounded-xl border border-red-200 bg-red-50/75 p-3 text-xs text-red-950">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">
                          Alerta radicular / Fusarium en {flowAnalysis.atRiskPlantIds.length}{' '}
                          {flowAnalysis.atRiskPlantIds.length === 1 ? 'planta' : 'plantas'}:
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-red-900">
                          Estas plantas caen en depresiones de encharcamiento o cauces de escorrentía
                          concentrada. Recomendación: <strong>levantar caballones de 15–20 cm</strong>,
                          trazar zanja de drenaje en los corredores azules o reubicar los puntos marcados.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {flowAnalysis.atRiskPlantIds.slice(0, 36).map((code) => (
                            <span
                              key={code}
                              className="font-mono-tabular rounded-md bg-white px-2 py-0.5 text-[10.5px] font-extrabold text-red-800 ring-1 ring-red-300"
                            >
                              {code}
                            </span>
                          ))}
                          {flowAnalysis.atRiskPlantIds.length > 36 && (
                            <span className="rounded-md bg-red-200 px-2 py-0.5 text-[10.5px] font-bold text-red-950">
                              +{flowAnalysis.atRiskPlantIds.length - 36} más
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* ============================================================== */}
          {/* SECCIÓN 2 — SEMÁFORO AGRONÓMICO DEL CULTIVO                     */}
          {/* ============================================================== */}
          <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-emerald-700" />
                <h3 className="text-xs font-extrabold tracking-wider text-slate-800 uppercase sm:text-sm">
                  2. Semáforo Agronómico y Aptitud por Piso Térmico
                </h3>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                {suitability.thermalFloorLabel}
              </span>
            </div>

            {/* Tarjeta principal del cultivo activo */}
            <div className={`rounded-xl border p-3.5 ${trafficCardStyles}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${trafficBadgeStyles}`}>
                      {activeEval.levelLabel}
                    </span>
                    <span className="text-sm font-extrabold">{activeEval.cropName}</span>
                  </div>
                  <p className="mt-1 text-xs opacity-90">
                    Altitud:{' '}
                    <strong>
                      {suitability.altitudeMsnm !== null
                        ? `${suitability.altitudeMsnm.toLocaleString('es-CO')} msnm`
                        : 'No disponible'}
                    </strong>
                    {hist
                      ? ` · Tmedia ${hist.annualAvgTempC.toFixed(1)}°C · Lluvia ${hist.annualPrecipMm.toLocaleString('es-CO')} mm/año · Ráfaga máx ${hist.maxHistoricalWindKmh.toFixed(0)} km/h`
                      : ''}
                  </p>
                </div>

                {/* Puntuación 0-100 */}
                <div className="flex items-center gap-2 rounded-xl bg-white/90 px-3 py-2 ring-1 ring-black/10">
                  <div className="text-right">
                    <span className="block text-[9.5px] font-bold text-slate-500 uppercase">
                      Aptitud
                    </span>
                    <span className="font-mono-tabular text-xl font-black text-slate-900">
                      {activeEval.score}
                      <span className="text-xs font-semibold text-slate-400">/100</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* Lista de hallazgos técnicos accionables */}
              {activeEval.findings.length > 0 && (
                <div className="mt-3 space-y-2">
                  {activeEval.findings.map((f) => (
                    <div
                      key={f.id}
                      className="rounded-lg bg-white/90 px-3 py-2 text-xs text-slate-800 ring-1 ring-black/5"
                    >
                      <div className="flex items-start gap-2">
                        {f.severity === 'ok' ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        ) : (
                          <AlertTriangle
                            className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                              f.severity === 'danger' ? 'text-red-600' : 'text-amber-600'
                            }`}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900">{f.title}</p>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-slate-600">
                            {f.detail}
                          </p>
                          {f.action && (
                            <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-[11px] font-semibold text-emerald-900">
                              Acción: {f.action}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Ranking Top 3 cultivos mejor adaptados al lote */}
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-extrabold text-slate-700 uppercase">
                <Sparkles className="h-3.5 w-3.5 text-emerald-700" />
                <span>Top 3 cultivos mejor adaptados a este lote</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {suitability.top3Crops.map((crop, rank) => {
                  const isCurrent = crop.cropId === activeEval.cropId;
                  const badgeTone =
                    crop.level === 'optimal'
                      ? 'bg-emerald-100 text-emerald-900'
                      : crop.level === 'manageable'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-red-100 text-red-900';
                  return (
                    <div
                      key={crop.cropId}
                      className={`flex flex-col justify-between rounded-xl border p-2.5 ${
                        isCurrent
                          ? 'border-emerald-400 bg-emerald-50/40'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-extrabold text-slate-900">
                            #{rank + 1} {crop.cropName}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 font-mono-tabular text-[10px] font-extrabold ${badgeTone}`}>
                            {crop.score}/100
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10.5px] font-semibold text-slate-500">
                          {crop.levelLabel}
                        </p>
                      </div>

                      <div className="mt-2">
                        {isCurrent ? (
                          <span className="inline-block rounded-md bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white">
                            Cultivo activo
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleApplyRecommendedCrop(crop.catalogCropId)}
                            className="w-full rounded-md border border-emerald-300 bg-white px-2 py-1 text-[10.5px] font-bold text-emerald-900 transition hover:bg-emerald-50"
                          >
                            Usar {crop.shortName}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ============================================================== */}
          {/* SECCIÓN 3 — CLIMOGRAMA ANUAL (SVG) + VENTANA DE TRASPLANTE 7D  */}
          {/* ============================================================== */}
          <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CloudRain className="h-4 w-4 text-sky-700" />
                <h3 className="text-xs font-extrabold tracking-wider text-slate-800 uppercase sm:text-sm">
                  3. Climograma Anual (Últimos 12 Meses) y Ventana de Trasplante
                </h3>
              </div>
              {climate && (
                <span className="font-mono-tabular text-[10.5px] text-slate-400">
                  Open-Meteo ($0){climate.fromCache ? ' · caché 24h' : ''}
                  {hist ? ` · ${hist.startDate} a ${hist.endDate}` : ''}
                </span>
              )}
            </div>

            {climate?.offlineMessage && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
                <span>{climate.offlineMessage}</span>
              </div>
            )}

            {climateLoading && !hist ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 py-10 text-xs font-semibold text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-sky-700" />
                <span>Consultando serie histórica de 12 meses y pronóstico 7 días (Open-Meteo)...</span>
              </div>
            ) : hist ? (
              <>
                {/* Indicadores anuales compactos */}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/80">
                    <span className="flex items-center gap-1 text-[9.5px] font-bold text-slate-500 uppercase">
                      <CloudRain className="h-3 w-3 text-sky-600" /> Lluvia anual
                    </span>
                    <p className="font-mono-tabular mt-0.5 text-sm font-extrabold text-sky-900">
                      {hist.annualPrecipMm.toLocaleString('es-CO')} mm
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/80">
                    <span className="flex items-center gap-1 text-[9.5px] font-bold text-slate-500 uppercase">
                      <Thermometer className="h-3 w-3 text-orange-600" /> Temp. media
                    </span>
                    <p className="font-mono-tabular mt-0.5 text-sm font-extrabold text-slate-900">
                      {hist.annualAvgTempC.toFixed(1)} °C
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/80">
                    <span className="flex items-center gap-1 text-[9.5px] font-bold text-slate-500 uppercase">
                      <Wind className="h-3 w-3 text-indigo-600" /> Ráfaga máx.
                    </span>
                    <p className="font-mono-tabular mt-0.5 text-sm font-extrabold text-slate-900">
                      {hist.maxHistoricalWindKmh.toFixed(0)} km/h
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/80">
                    <span className="flex items-center gap-1 text-[9.5px] font-bold text-slate-500 uppercase">
                      <Sun className="h-3 w-3 text-amber-500" /> Radiación
                    </span>
                    <p className="font-mono-tabular mt-0.5 text-sm font-extrabold text-slate-900">
                      {hist.avgSolarRadiationMjM2.toFixed(1)} MJ/m²
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2 ring-1 ring-slate-200/80">
                    <span className="text-[9.5px] font-bold text-slate-500 uppercase">
                      Heladas (≤2°C)
                    </span>
                    <p
                      className={`font-mono-tabular mt-0.5 text-sm font-extrabold ${
                        hist.frostDaysCount > 0 ? 'text-red-700' : 'text-emerald-800'
                      }`}
                    >
                      {hist.frostDaysCount} días/año
                    </p>
                  </div>
                </div>

                {/* Climograma SVG */}
                <ClimographSvg monthly={hist.monthly} />
              </>
            ) : (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                Sin conexión: clima histórico no disponible para esta zona.
              </p>
            )}

            {/* Ventana de trasplante (Pronóstico 7 días) */}
            {forecast && forecast.days.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                    <Calendar className="h-3.5 w-3.5 text-emerald-700" />
                    <span>Ventana de trasplante (Próximos 7 días)</span>
                  </div>
                  <span className="text-[11px] font-semibold text-emerald-800">
                    {forecast.summaryText}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-7">
                  {forecast.days.map((d) => {
                    const cardTone =
                      d.rating === 'ideal'
                        ? 'border-emerald-300 bg-emerald-50/70'
                        : d.rating === 'acceptable'
                          ? 'border-amber-200 bg-amber-50/40'
                          : 'border-red-200 bg-red-50/60';
                    const badgeTone =
                      d.rating === 'ideal'
                        ? 'bg-emerald-600 text-white'
                        : d.rating === 'acceptable'
                          ? 'bg-amber-500 text-white'
                          : 'bg-red-600 text-white';
                    const badgeText =
                      d.rating === 'ideal'
                        ? 'Ideal'
                        : d.rating === 'acceptable'
                          ? 'Viable'
                          : 'Evitar';

                    return (
                      <div
                        key={d.date}
                        title={d.reason}
                        className={`flex flex-col items-center rounded-xl border p-2 text-center ${cardTone}`}
                      >
                        <span className="text-[10.5px] font-extrabold text-slate-800">
                          {d.dayLabel}
                        </span>
                        <span className={`mt-1 rounded-full px-1.5 py-0.2 text-[9px] font-extrabold ${badgeTone}`}>
                          {badgeText}
                        </span>
                        <span className="font-mono-tabular mt-1.5 text-[11px] font-bold text-slate-900">
                          {d.tempMinC.toFixed(0)}° / {d.tempMaxC.toFixed(0)}°
                        </span>
                        <span className="font-mono-tabular text-[10px] font-semibold text-sky-800">
                          {d.precipMm.toFixed(1)}mm ({d.precipProbPct}%)
                        </span>
                        <span className="font-mono-tabular text-[9.5px] text-slate-500">
                          {d.maxWindKmh.toFixed(0)} km/h
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

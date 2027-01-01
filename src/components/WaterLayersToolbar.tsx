import { AlertTriangle, CheckCircle2, Compass, Droplets, Mountain, Waves } from 'lucide-react';
import {
  CONTOUR_INTERVAL_OPTIONS,
  type ContourAnalysisResult,
  type ContourIntervalM,
  type RowAlignmentStatus,
  type WaterLayerVisibility,
} from '../geo';

interface WaterLayersToolbarProps {
  layers: WaterLayerVisibility;
  onChangeLayers: (patch: Partial<WaterLayerVisibility>) => void;
  contourAnalysis: ContourAnalysisResult;
  rowAlignment: RowAlignmentStatus;
  onAlignRowsToContour: (recommendedAngleDeg: number) => void;
  atRiskPlantsCount: number;
  compact?: boolean;
  onOpenFullPanel?: () => void;
}

/**
 * Grupo de toggles compactos "Capas de Agua y Relieve" reutilizable en 2D, 3D y panel lateral.
 */
export function WaterLayersToolbar({
  layers,
  onChangeLayers,
  contourAnalysis,
  rowAlignment,
  onAlignRowsToContour,
  atRiskPlantsCount,
  compact = false,
  onOpenFullPanel,
}: WaterLayersToolbarProps) {
  const isFlat = contourAnalysis.isFlatTerrain;

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-1 text-[10.5px] font-bold">
        <button
          type="button"
          onClick={() => onChangeLayers({ showContours: !layers.showContours })}
          title="Mostrar/ocultar curvas de nivel topográficas"
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 transition ${
            layers.showContours
              ? 'border-amber-500 bg-amber-600 text-white shadow-2xs'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Mountain className="h-3 w-3" />
          <span>Curvas</span>
        </button>

        {layers.showContours && (
          <select
            aria-label="Intervalo de curvas de nivel"
            value={layers.contourIntervalM}
            onChange={(e) =>
              onChangeLayers({ contourIntervalM: Number(e.target.value) as ContourIntervalM })
            }
            className="font-mono-tabular rounded-md border border-amber-300 bg-amber-50 px-1.5 py-1 text-[10px] font-extrabold text-amber-950 focus:outline-none"
          >
            {CONTOUR_INTERVAL_OPTIONS.map((iv) => (
              <option key={iv} value={iv}>
                {iv}m
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={() => onChangeLayers({ showFlowVectors: !layers.showFlowVectors })}
          title="Mostrar/ocultar flechas de escorrentía D8"
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 transition ${
            layers.showFlowVectors
              ? 'border-sky-600 bg-sky-600 text-white shadow-2xs'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Waves className="h-3 w-3" />
          <span>Flujo</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeLayers({ showWaterlogging: !layers.showWaterlogging })}
          title="Mostrar/ocultar zonas de encharcamiento, zanjas sugeridas y plantas en riesgo"
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 transition ${
            layers.showWaterlogging
              ? 'border-indigo-600 bg-indigo-600 text-white shadow-2xs'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Droplets className="h-3 w-3" />
          <span>Encharc.</span>
          {atRiskPlantsCount > 0 && (
            <span className="rounded-full bg-red-500 px-1 font-mono-tabular text-[9px] text-white">
              {atRiskPlantsCount}
            </span>
          )}
        </button>

        {!isFlat && !rowAlignment.isAligned && (
          <button
            type="button"
            onClick={() => onAlignRowsToContour(contourAnalysis.contourRowAngleDeg)}
            title={rowAlignment.detail}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2 py-1 text-[10px] font-bold text-white shadow-2xs transition hover:bg-emerald-800"
          >
            <Compass className="h-3 w-3" />
            <span>Alinear ({contourAnalysis.contourRowAngleDeg}°)</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-sky-200/90 bg-sky-50/45 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Droplets className="h-4 w-4 text-sky-700" />
          <h3 className="text-xs font-extrabold tracking-wide text-sky-950 uppercase">
            Capas de Agua y Relieve
          </h3>
        </div>
        {onOpenFullPanel && (
          <button
            type="button"
            onClick={onOpenFullPanel}
            className="rounded-md bg-sky-700 px-2 py-0.5 text-[10px] font-bold text-white transition hover:bg-sky-800"
          >
            Diagnóstico y Clima
          </button>
        )}
      </div>

      {/* 3 toggles principales */}
      <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-bold">
        <button
          type="button"
          onClick={() => onChangeLayers({ showContours: !layers.showContours })}
          className={`flex flex-col items-center gap-0.5 rounded-lg border px-1.5 py-2 transition ${
            layers.showContours
              ? 'border-amber-600 bg-amber-600 text-white shadow-2xs'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-amber-50'
          }`}
        >
          <Mountain className="h-3.5 w-3.5" />
          <span>Curvas nivel</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeLayers({ showFlowVectors: !layers.showFlowVectors })}
          className={`flex flex-col items-center gap-0.5 rounded-lg border px-1.5 py-2 transition ${
            layers.showFlowVectors
              ? 'border-sky-600 bg-sky-600 text-white shadow-2xs'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-sky-50'
          }`}
        >
          <Waves className="h-3.5 w-3.5" />
          <span>Flujo agua</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeLayers({ showWaterlogging: !layers.showWaterlogging })}
          className={`relative flex flex-col items-center gap-0.5 rounded-lg border px-1.5 py-2 transition ${
            layers.showWaterlogging
              ? 'border-indigo-600 bg-indigo-600 text-white shadow-2xs'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-indigo-50'
          }`}
        >
          <Droplets className="h-3.5 w-3.5" />
          <span>Encharcam.</span>
          {atRiskPlantsCount > 0 && (
            <span className="absolute -top-1 -right-1 rounded-full bg-red-600 px-1.5 font-mono-tabular text-[9px] font-extrabold text-white shadow-2xs">
              {atRiskPlantsCount}
            </span>
          )}
        </button>
      </div>

      {/* Selector de intervalo de curvas de nivel */}
      <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80">
        <span className="text-[10.5px] font-semibold text-slate-600">Intervalo curvas:</span>
        <div className="flex items-center gap-1">
          {CONTOUR_INTERVAL_OPTIONS.map((iv) => {
            const active = layers.contourIntervalM === iv;
            return (
              <button
                key={iv}
                type="button"
                onClick={() => onChangeLayers({ contourIntervalM: iv, showContours: true })}
                className={`font-mono-tabular rounded px-1.5 py-0.5 text-[10px] font-bold transition ${
                  active
                    ? 'bg-amber-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-amber-100'
                }`}
              >
                {iv}m
              </button>
            );
          })}
        </div>
      </div>

      {/* Indicador de alineación de surcos + Botón 1 clic Anti-erosión */}
      <div
        className={`rounded-lg border p-2 text-[10.5px] ${
          isFlat
            ? 'border-slate-200 bg-white text-slate-600'
            : rowAlignment.severity === 'danger'
              ? 'border-red-300 bg-red-50 text-red-950'
              : rowAlignment.severity === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-950'
        }`}
      >
        <div className="flex items-start gap-1.5">
          {rowAlignment.severity === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle
              className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                rowAlignment.severity === 'danger' ? 'text-red-600' : 'text-amber-600'
              }`}
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-bold">
              {isFlat ? 'Terreno plano (0%)' : rowAlignment.label}
            </p>
            <p className="mt-0.5 leading-snug opacity-90">
              {isFlat
                ? 'Activa Calibración de Campo, AWS 30m, MapTiler o GeoTIFF/LiDAR para simular curvas y escorrentía real.'
                : rowAlignment.detail}
            </p>
          </div>
        </div>

        {!isFlat && (
          <button
            type="button"
            onClick={() => onAlignRowsToContour(contourAnalysis.contourRowAngleDeg)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white shadow-2xs transition hover:bg-emerald-800"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>
              Alinear surcos a curvas de nivel ({contourAnalysis.contourRowAngleDeg}° · Anti-erosión)
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

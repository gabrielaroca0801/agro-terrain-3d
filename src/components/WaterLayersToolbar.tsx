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
 * Grupo de controles técnicos "Capas de Agua y Relieve" estilo GIS/QGIS,
 * reutilizable en 2D, 3D y panel inspector lateral.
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
      <div className="flex flex-wrap items-center gap-1 text-[11px] font-medium">
        <button
          type="button"
          onClick={() => onChangeLayers({ showContours: !layers.showContours })}
          title="Mostrar/ocultar curvas de nivel topográficas"
          className="inline-flex h-7 items-center gap-1 rounded-md border px-2 transition"
          style={
            layers.showContours
              ? {
                  borderColor: 'var(--accent-earth)',
                  backgroundColor: 'var(--accent-earth-tint)',
                  color: 'var(--accent-earth)',
                }
              : {
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          <Mountain size={13} strokeWidth={1.65} />
          <span>Curvas</span>
        </button>

        {layers.showContours && (
          <select
            aria-label="Intervalo de curvas de nivel"
            value={layers.contourIntervalM}
            onChange={(e) =>
              onChangeLayers({ contourIntervalM: Number(e.target.value) as ContourIntervalM })
            }
            className="font-data h-7 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 text-[10.5px] font-medium text-[var(--text-primary)] focus:outline-none"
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
          className="inline-flex h-7 items-center gap-1 rounded-md border px-2 transition"
          style={
            layers.showFlowVectors
              ? {
                  borderColor: 'var(--accent-water)',
                  backgroundColor: 'var(--accent-water-tint)',
                  color: 'var(--accent-water)',
                }
              : {
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          <Waves size={13} strokeWidth={1.65} />
          <span>Flujo</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeLayers({ showWaterlogging: !layers.showWaterlogging })}
          title="Mostrar/ocultar zonas de encharcamiento, zanjas sugeridas y plantas en riesgo"
          className="inline-flex h-7 items-center gap-1 rounded-md border px-2 transition"
          style={
            layers.showWaterlogging
              ? {
                  borderColor: 'var(--accent-water)',
                  backgroundColor: 'var(--accent-water-tint)',
                  color: 'var(--accent-water)',
                }
              : {
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          <Droplets size={13} strokeWidth={1.65} />
          <span>Humedad</span>
          {atRiskPlantsCount > 0 && (
            <span
              className="font-data rounded px-1 text-[9.5px] font-semibold"
              style={{
                backgroundColor: 'var(--accent-danger-tint)',
                color: 'var(--accent-danger)',
              }}
            >
              {atRiskPlantsCount}
            </span>
          )}
        </button>

        {!isFlat && !rowAlignment.isAligned && (
          <button
            type="button"
            onClick={() => onAlignRowsToContour(contourAnalysis.contourRowAngleDeg)}
            title={rowAlignment.detail}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2 text-[10.5px] font-medium text-white transition hover:bg-[var(--accent-primary-hover)]"
          >
            <Compass size={13} strokeWidth={1.65} />
            <span className="font-data">Alinear {contourAnalysis.contourRowAngleDeg}°</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5 border-b border-[var(--border-hairline)] pb-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Droplets size={14} strokeWidth={1.65} className="text-[var(--accent-water)]" />
          <h3 className="ui-section-title">Capas de agua y relieve</h3>
        </div>
        {onOpenFullPanel && (
          <button
            type="button"
            onClick={onOpenFullPanel}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-water)] transition hover:bg-[var(--bg-subtle)]"
          >
            Diagnóstico y Clima
          </button>
        )}
      </div>

      {/* 3 toggles principales */}
      <div className="grid grid-cols-3 gap-1.5 text-[11px] font-medium">
        <button
          type="button"
          onClick={() => onChangeLayers({ showContours: !layers.showContours })}
          className="flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 transition"
          style={
            layers.showContours
              ? {
                  borderColor: 'var(--accent-earth)',
                  backgroundColor: 'var(--accent-earth-tint)',
                  color: 'var(--accent-earth)',
                }
              : {
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          <Mountain size={14} strokeWidth={1.65} />
          <span>Curvas</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeLayers({ showFlowVectors: !layers.showFlowVectors })}
          className="flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 transition"
          style={
            layers.showFlowVectors
              ? {
                  borderColor: 'var(--accent-water)',
                  backgroundColor: 'var(--accent-water-tint)',
                  color: 'var(--accent-water)',
                }
              : {
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          <Waves size={14} strokeWidth={1.65} />
          <span>Escorrentía</span>
        </button>

        <button
          type="button"
          onClick={() => onChangeLayers({ showWaterlogging: !layers.showWaterlogging })}
          className="relative flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 transition"
          style={
            layers.showWaterlogging
              ? {
                  borderColor: 'var(--accent-water)',
                  backgroundColor: 'var(--accent-water-tint)',
                  color: 'var(--accent-water)',
                }
              : {
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          <Droplets size={14} strokeWidth={1.65} />
          <span>Humedad</span>
          {atRiskPlantsCount > 0 && (
            <span
              className="font-data absolute -top-1 -right-1 rounded px-1 text-[9.5px] font-semibold"
              style={{
                backgroundColor: 'var(--accent-danger)',
                color: '#FFFFFF',
              }}
            >
              {atRiskPlantsCount}
            </span>
          )}
        </button>
      </div>

      {/* Selector de intervalo de curvas de nivel */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--text-secondary)]">Intervalo curvas</span>
        <div className="flex items-center gap-1">
          {CONTOUR_INTERVAL_OPTIONS.map((iv) => {
            const active = layers.contourIntervalM === iv;
            return (
              <button
                key={iv}
                type="button"
                onClick={() => onChangeLayers({ contourIntervalM: iv, showContours: true })}
                className="font-data rounded border px-1.5 py-0.5 text-[10.5px] font-medium transition"
                style={
                  active
                    ? {
                        borderColor: 'var(--accent-earth)',
                        backgroundColor: 'var(--accent-earth-tint)',
                        color: 'var(--accent-earth)',
                      }
                    : {
                        borderColor: 'var(--border-hairline)',
                        backgroundColor: 'var(--bg-surface)',
                        color: 'var(--text-secondary)',
                      }
                }
              >
                {iv}m
              </button>
            );
          })}
        </div>
      </div>

      {/* Indicador de alineación de surcos + Botón 1 clic Anti-erosión */}
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-[11px]">
        <div className="flex items-start gap-2">
          {rowAlignment.severity === 'ok' ? (
            <CheckCircle2
              size={14}
              strokeWidth={1.65}
              className="mt-0.5 shrink-0 text-[var(--accent-primary)]"
            />
          ) : (
            <AlertTriangle
              size={14}
              strokeWidth={1.65}
              className="mt-0.5 shrink-0"
              style={{
                color:
                  rowAlignment.severity === 'danger'
                    ? 'var(--accent-danger)'
                    : 'var(--accent-earth)',
              }}
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-[var(--text-primary)]">
              {isFlat ? 'Terreno plano (0%)' : rowAlignment.label}
            </p>
            <p className="mt-0.5 leading-snug text-[var(--text-secondary)]">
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
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-[var(--accent-primary-hover)]"
          >
            <Compass size={14} strokeWidth={1.65} />
            <span>
              Alinear surcos a curvas (<span className="font-data">{contourAnalysis.contourRowAngleDeg}°</span>)
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

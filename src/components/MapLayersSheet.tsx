import { useState } from 'react';
import {
  Check,
  Columns2,
  Droplets,
  KeyRound,
  Layers,
  Map as MapIcon,
  Mountain,
  Satellite,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import {
  CONTOUR_INTERVAL_OPTIONS,
  IMAGERY_LAYERS,
  MAP_2D_LAYER_IDS,
  isImageryLayerAvailable,
  type ContourIntervalM,
  type MapBaseLayerId,
  type WaterLayerVisibility,
} from '../geo';

export type ActiveMapBaseChoice = MapBaseLayerId | 'cad-offline';

interface MapLayersSheetProps {
  /** Capa base actualmente activa (`esri-hd`, `maptiler-sat`, ..., o `cad-offline` para Solo Plano) */
  activeBase: ActiveMapBaseChoice;
  apiKeyVersion: number;
  onSelectBase: (next: ActiveMapBaseChoice) => void;
  onOpenApiKeys: () => void;
  /** Capas superpuestas hidrológicas y de riego */
  waterLayers?: WaterLayerVisibility;
  onChangeWaterLayers?: (patch: Partial<WaterLayerVisibility>) => void;
  showIrrigationNetwork?: boolean;
  onToggleIrrigationNetwork?: () => void;
  atRiskPlantsCount?: number;
  /** Controles exclusivos de mapa satelital (opacidad, nitidez, comparador) */
  overlayOpacity?: number;
  onChangeOverlayOpacity?: (val: number) => void;
  sharpenTiles?: boolean;
  onToggleSharpenTiles?: () => void;
  compareEnabled?: boolean;
  onToggleCompareEnabled?: () => void;
}

const LAYER_LABELS: Record<ActiveMapBaseChoice, { title: string; subtitle: string; badge: string }> = {
  'esri-hd': {
    title: 'Satélite Esri HD',
    subtitle: 'Fotografía satelital 30–60 cm · Por defecto',
    badge: 'Esri HD',
  },
  'maptiler-sat': {
    title: 'MapTiler Satélite HD',
    subtitle: 'Alta resolución satelital · API Key $0',
    badge: 'MapTiler HD',
  },
  'sentinel2-recent': {
    title: 'Sentinel-2 2025 (EOX)',
    subtitle: 'Mosaico sin nubes reciente · 10 m',
    badge: 'Sentinel-2',
  },
  opentopomap: {
    title: 'Topográfico (OpenTopoMap)',
    subtitle: 'Relieve, curvas SRTM y caminos rurales',
    badge: 'Topográfico',
  },
  osm: {
    title: 'Calles (OpenStreetMap)',
    subtitle: 'Vías, veredas y referencias cartográficas',
    badge: 'Calles OSM',
  },
  'cad-offline': {
    title: 'Plano Técnico (Sin mapa / Offline)',
    subtitle: 'Cuadrícula métrica CAD 1:1 sin consumo de datos',
    badge: 'Solo Plano',
  },
};

/**
 * Botón flotante SIEMPRE visible (z-[1000]) y selector táctil de Mapas Base y Capas Superpuestas.
 * En móvil (<768px) despliega un bottom sheet ergonómico; en escritorio un panel flotante limpio.
 */
export function MapLayersSheet({
  activeBase,
  apiKeyVersion,
  onSelectBase,
  onOpenApiKeys,
  waterLayers,
  onChangeWaterLayers,
  showIrrigationNetwork = false,
  onToggleIrrigationNetwork,
  atRiskPlantsCount = 0,
  overlayOpacity,
  onChangeOverlayOpacity,
  sharpenTiles,
  onToggleSharpenTiles,
  compareEnabled,
  onToggleCompareEnabled,
}: MapLayersSheetProps) {
  const [isOpen, setIsOpen] = useState(false);

  const maptilerAvailable = (() => {
    void apiKeyVersion;
    return isImageryLayerAvailable('maptiler-sat');
  })();

  const activeMeta = LAYER_LABELS[activeBase];
  const buttonLabel =
    activeBase === 'cad-offline' ? 'Solo Plano' : `Mapa: ${activeMeta.badge}`;

  const handleChooseBase = (id: ActiveMapBaseChoice) => {
    if (id === 'maptiler-sat' && !maptilerAvailable) {
      setIsOpen(false);
      onOpenApiKeys();
      return;
    }
    onSelectBase(id);
    setIsOpen(false);
  };

  return (
    <>
      {/* Botón flotante SIEMPRE visible en esquina superior derecha (nunca oculto en móvil) */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-label="Seleccionar mapa base y capas"
        className="ui-floating pointer-events-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] sm:min-h-[34px]"
        style={
          isOpen
            ? {
                borderColor: 'var(--accent-primary)',
                backgroundColor: 'var(--accent-primary-tint)',
                color: 'var(--accent-primary)',
              }
            : undefined
        }
      >
        <Layers size={15} strokeWidth={1.65} className="shrink-0 text-[var(--accent-primary)]" />
        <span className="max-w-[150px] truncate">{buttonLabel}</span>
      </button>

      {/* Bottom sheet en móvil (<768px) / Panel flotante en escritorio (>=768px) */}
      {isOpen && (
        <div
          className="fixed inset-0 z-[1250] flex items-end justify-center bg-black/40 md:items-start md:justify-end md:bg-transparent md:p-3 md:pt-16"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
        >
          <div
            className="ui-modal flex max-h-[84dvh] w-full flex-col overflow-hidden rounded-t-xl md:max-h-[78vh] md:w-[340px] md:rounded-lg"
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          >
            {/* Encabezado */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Layers size={16} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
                <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">
                  Mapas base y capas
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Cerrar selector de mapas y capas"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <X size={16} strokeWidth={1.65} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
              {/* 1. Selector de Mapa Base (6 opciones táctiles min-h-[44px]) */}
              <div className="space-y-1.5">
                <p className="ui-section-title">Mapa base</p>
                <div className="grid grid-cols-1 gap-1.5">
                  {([...MAP_2D_LAYER_IDS, 'cad-offline'] as ActiveMapBaseChoice[]).map((id) => {
                    const meta = LAYER_LABELS[id];
                    const active = activeBase === id;
                    const missingKey = id === 'maptiler-sat' && !maptilerAvailable;
                    const isSat = id !== 'cad-offline' && IMAGERY_LAYERS[id].isSatellite;

                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleChooseBase(id)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left transition"
                        style={
                          active
                            ? {
                                borderColor: 'var(--accent-primary)',
                                backgroundColor: 'var(--accent-primary-tint)',
                              }
                            : {
                                borderColor: 'var(--border-hairline)',
                                backgroundColor: 'var(--bg-surface)',
                              }
                        }
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {isSat ? (
                            <Satellite
                              size={16}
                              strokeWidth={1.65}
                              className={
                                active
                                  ? 'shrink-0 text-[var(--accent-primary)]'
                                  : 'shrink-0 text-[var(--text-secondary)]'
                              }
                            />
                          ) : (
                            <MapIcon
                              size={16}
                              strokeWidth={1.65}
                              className={
                                active
                                  ? 'shrink-0 text-[var(--accent-primary)]'
                                  : 'shrink-0 text-[var(--text-secondary)]'
                              }
                            />
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {meta.title}
                            </p>
                            <p className="truncate text-[10.5px] text-[var(--text-secondary)]">
                              {meta.subtitle}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {missingKey && (
                            <span
                              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{
                                borderColor: 'var(--accent-earth)',
                                backgroundColor: 'var(--accent-earth-tint)',
                                color: 'var(--accent-earth)',
                              }}
                            >
                              <KeyRound size={11} strokeWidth={1.65} />
                              <span>BYOK $0</span>
                            </span>
                          )}
                          {active && (
                            <Check
                              size={16}
                              strokeWidth={2}
                              className="text-[var(--accent-primary)]"
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Capas superpuestas (Hidrología, Riego, Nitidez y Comparador) */}
              <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
                <p className="ui-section-title">Capas superpuestas</p>

                <div className="grid grid-cols-2 gap-1.5">
                  {waterLayers && onChangeWaterLayers && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeWaterLayers({ showContours: !waterLayers.showContours })
                        }
                        className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition"
                        style={
                          waterLayers.showContours
                            ? {
                                borderColor: 'var(--accent-earth)',
                                backgroundColor: 'var(--accent-earth-tint)',
                                color: 'var(--accent-earth)',
                              }
                            : {
                                borderColor: 'var(--border-hairline)',
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                              }
                        }
                      >
                        <span className="flex items-center gap-1.5">
                          <Mountain size={14} strokeWidth={1.65} />
                          <span>Curvas nivel</span>
                        </span>
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: waterLayers.showContours
                              ? 'var(--accent-earth)'
                              : 'var(--border-strong)',
                          }}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onChangeWaterLayers({ showFlowVectors: !waterLayers.showFlowVectors })
                        }
                        className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition"
                        style={
                          waterLayers.showFlowVectors
                            ? {
                                borderColor: 'var(--accent-water)',
                                backgroundColor: 'var(--accent-water-tint)',
                                color: 'var(--accent-water)',
                              }
                            : {
                                borderColor: 'var(--border-hairline)',
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                              }
                        }
                      >
                        <span className="flex items-center gap-1.5">
                          <Waves size={14} strokeWidth={1.65} />
                          <span>Flujo agua</span>
                        </span>
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: waterLayers.showFlowVectors
                              ? 'var(--accent-water)'
                              : 'var(--border-strong)',
                          }}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onChangeWaterLayers({ showWaterlogging: !waterLayers.showWaterlogging })
                        }
                        className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition"
                        style={
                          waterLayers.showWaterlogging
                            ? {
                                borderColor: 'var(--accent-water)',
                                backgroundColor: 'var(--accent-water-tint)',
                                color: 'var(--accent-water)',
                              }
                            : {
                                borderColor: 'var(--border-hairline)',
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-primary)',
                              }
                        }
                      >
                        <span className="flex items-center gap-1.5">
                          <Droplets size={14} strokeWidth={1.65} />
                          <span>Encharcam.</span>
                        </span>
                        {atRiskPlantsCount > 0 ? (
                          <span
                            className="font-data rounded px-1 text-[10px] font-semibold"
                            style={{
                              backgroundColor: 'var(--accent-danger-tint)',
                              color: 'var(--accent-danger)',
                            }}
                          >
                            {atRiskPlantsCount}
                          </span>
                        ) : (
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor: waterLayers.showWaterlogging
                                ? 'var(--accent-water)'
                                : 'var(--border-strong)',
                            }}
                          />
                        )}
                      </button>
                    </>
                  )}

                  {onToggleIrrigationNetwork && (
                    <button
                      type="button"
                      onClick={onToggleIrrigationNetwork}
                      className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition"
                      style={
                        showIrrigationNetwork
                          ? {
                              borderColor: 'var(--accent-water)',
                              backgroundColor: 'var(--accent-water-tint)',
                              color: 'var(--accent-water)',
                            }
                          : {
                              borderColor: 'var(--border-hairline)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-primary)',
                            }
                      }
                    >
                      <span className="flex items-center gap-1.5">
                        <Droplets size={14} strokeWidth={1.65} />
                        <span>Red de riego</span>
                      </span>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: showIrrigationNetwork
                            ? 'var(--accent-water)'
                            : 'var(--border-strong)',
                        }}
                      />
                    </button>
                  )}

                  {onToggleSharpenTiles && (
                    <button
                      type="button"
                      onClick={onToggleSharpenTiles}
                      className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition"
                      style={
                        sharpenTiles
                          ? {
                              borderColor: 'var(--accent-primary)',
                              backgroundColor: 'var(--accent-primary-tint)',
                              color: 'var(--accent-primary)',
                            }
                          : {
                              borderColor: 'var(--border-hairline)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-primary)',
                            }
                      }
                    >
                      <span className="flex items-center gap-1.5">
                        <Sparkles size={14} strokeWidth={1.65} />
                        <span>Nitidez HD</span>
                      </span>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: sharpenTiles
                            ? 'var(--accent-primary)'
                            : 'var(--border-strong)',
                        }}
                      />
                    </button>
                  )}

                  {onToggleCompareEnabled && (
                    <button
                      type="button"
                      onClick={onToggleCompareEnabled}
                      className="flex min-h-[44px] items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition"
                      style={
                        compareEnabled
                          ? {
                              borderColor: 'var(--accent-water)',
                              backgroundColor: 'var(--accent-water-tint)',
                              color: 'var(--accent-water)',
                            }
                          : {
                              borderColor: 'var(--border-hairline)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-primary)',
                            }
                      }
                    >
                      <span className="flex items-center gap-1.5">
                        <Columns2 size={14} strokeWidth={1.65} />
                        <span>Comparar</span>
                      </span>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: compareEnabled
                            ? 'var(--accent-water)'
                            : 'var(--border-strong)',
                        }}
                      />
                    </button>
                  )}
                </div>

                {/* Intervalo de curvas de nivel */}
                {waterLayers?.showContours && onChangeWaterLayers && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      Intervalo curvas
                    </span>
                    <div className="flex items-center gap-1">
                      {CONTOUR_INTERVAL_OPTIONS.map((iv) => {
                        const active = waterLayers.contourIntervalM === iv;
                        return (
                          <button
                            key={iv}
                            type="button"
                            onClick={() =>
                              onChangeWaterLayers({
                                contourIntervalM: iv as ContourIntervalM,
                                showContours: true,
                              })
                            }
                            className="font-data min-h-[32px] rounded border px-2 text-[11px] font-medium"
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
                )}

                {/* Slider de opacidad del lote sobre el mapa satelital */}
                {overlayOpacity !== undefined && onChangeOverlayOpacity && (
                  <div className="space-y-1 border-t border-[var(--border-hairline)] pt-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">Opacidad del diseño</span>
                      <span className="font-data font-semibold text-[var(--text-primary)]">
                        {Math.round(overlayOpacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Opacidad de la capa superpuesta sobre el satélite"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={overlayOpacity}
                      onChange={(e) => onChangeOverlayOpacity(Number(e.target.value))}
                      className="w-full"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

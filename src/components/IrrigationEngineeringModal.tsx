import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  CheckCircle2,
  Clock,
  Droplets,
  Eye,
  Gauge,
  Info,
  MapPin,
  RotateCcw,
  Scissors,
  ShieldAlert,
  Sparkles,
  Wind,
  Wrench,
  X,
} from 'lucide-react';
import {
  LATERAL_PIPE_SPECS,
  MAIN_PIPE_SPECS,
  type EmitterFlowLphOption,
  type EmittersPerPlantOption,
  type IrrigationConfig,
  type IrrigationDesignResult,
  type IrrigationZonesOption,
  type LateralPipeDiameterMm,
  type MainPipeDiameterMm,
  type TankAutonomyDaysOption,
} from '../irrigation';
import {
  COMMERCIAL_POLE_LENGTHS,
  WIRE_CABLE_SPECS,
  type CommercialPoleLengthM,
  type StructuralEngineeringConfig,
  type StructuralEngineeringReport,
  type WireCableSpecId,
} from '../structure';

export type EngineeringModalTab = 'irrigation' | 'structure';

interface IrrigationEngineeringModalProps {
  isOpen: boolean;
  initialTab?: EngineeringModalTab;
  onClose: () => void;
  plotName: string;
  cropName: string;
  // Riego por goteo
  irrigationConfig: IrrigationConfig;
  onChangeIrrigationConfig: (patch: Partial<IrrigationConfig>) => void;
  irrigation: IrrigationDesignResult;
  showIrrigationNetwork: boolean;
  onToggleIrrigationNetwork: () => void;
  onStartPlaceTankOnMap: () => void;
  onApplyCropIrrigationPreset: () => void;
  // Ingeniería estructural y corte de madera
  engineeringConfig: StructuralEngineeringConfig;
  onChangeEngineeringConfig: (patch: Partial<StructuralEngineeringConfig>) => void;
  engineering: StructuralEngineeringReport;
  historicalMaxWindKmh?: number | null;
}

export function IrrigationEngineeringModal({
  isOpen,
  initialTab = 'irrigation',
  onClose,
  plotName,
  cropName,
  irrigationConfig,
  onChangeIrrigationConfig,
  irrigation,
  showIrrigationNetwork,
  onToggleIrrigationNetwork,
  onStartPlaceTankOnMap,
  onApplyCropIrrigationPreset,
  engineeringConfig,
  onChangeEngineeringConfig,
  engineering,
  historicalMaxWindKmh,
}: IrrigationEngineeringModalProps) {
  const [activeTab, setActiveTab] = useState<EngineeringModalTab>(initialTab);

  useEffect(() => {
    if (isOpen) setActiveTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const hyd = irrigation.hydraulics;
  const ibom = irrigation.bom;

  const hydCardTone =
    hyd.status === 'gravity_ok'
      ? 'border-emerald-300 bg-emerald-50/75 text-emerald-950'
      : hyd.status === 'raise_tank'
        ? 'border-amber-300 bg-amber-50/80 text-amber-950'
        : 'border-red-300 bg-red-50/75 text-red-950';

  const hydBadgeTone =
    hyd.status === 'gravity_ok'
      ? 'bg-emerald-600 text-white'
      : hyd.status === 'raise_tank'
        ? 'bg-amber-600 text-white'
        : 'bg-red-600 text-white';

  const cutColors = ['#0f766e', '#0369a1', '#b45309', '#6d28d9', '#15803d', '#be123c'];

  return (
    <div
      className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/45 p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ui-modal flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg">
        {/* Encabezado + selector de pestaña */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-3">
          <div className="flex items-center gap-2.5">
            {activeTab === 'irrigation' ? (
              <Droplets size={18} strokeWidth={1.65} className="text-[var(--accent-water)]" />
            ) : (
              <Wrench size={18} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
            )}
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                Riego por Goteo e Ingeniería Estructural
              </h2>
              <p className="font-data text-[11px] text-[var(--text-secondary)]">
                {plotName} · {cropName} · Hazen-Williams + Catenaria + Corte FFD
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setActiveTab('irrigation')}
                className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 transition ${
                  activeTab === 'irrigation'
                    ? 'bg-[var(--accent-water)] font-semibold text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Droplets size={14} strokeWidth={1.65} />
                <span>Riego por Goteo</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('structure')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  activeTab === 'structure'
                    ? 'bg-amber-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Scissors className="h-3.5 w-3.5" />
                <span>Estructura y Corte</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar panel de Riego e Ingeniería"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Contenido scrollable */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {activeTab === 'irrigation' ? (
            <div className="space-y-4">
              {/* Barra de acciones rápidas en mapa */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/55 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-blue-700" />
                  <span className="text-slate-700">
                    Toma / Tanque:{' '}
                    <strong className="font-mono-tabular text-blue-950">
                      {irrigation.sourceVertexLabel}
                    </strong>{' '}
                    ({irrigation.resolvedSourcePos.x.toFixed(1)}, {irrigation.resolvedSourcePos.y.toFixed(1)}) m
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onToggleIrrigationNetwork}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                      showIrrigationNetwork
                        ? 'bg-blue-700 text-white shadow-2xs'
                        : 'border border-blue-300 bg-white text-blue-900 hover:bg-blue-100'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{showIrrigationNetwork ? 'Red visible en 2D/3D' : 'Mostrar Red en 2D/3D'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onStartPlaceTankOnMap();
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-slate-800"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    <span>Ubicar tanque en el mapa</span>
                  </button>
                  {!irrigation.sourceIsAutoHighestVertex && (
                    <button
                      type="button"
                      onClick={() => onChangeIrrigationConfig({ waterSourcePos: null })}
                      title="Devolver el tanque automáticamente al vértice más alto del lote"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Auto (más alto)</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Tarjeta Semáforo Hidráulico */}
              <div className={`rounded-lg border p-4 ${hydCardTone}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-extrabold ${hydBadgeTone}`}>
                        {hyd.statusLabel}
                      </span>
                      <span className="font-mono-tabular text-xs font-bold opacity-85">
                        Gotero crítico: {hyd.criticalPlantCode ?? '—'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed opacity-95">{hyd.statusDetail}</p>
                  </div>

                  <div className="flex items-center gap-2 rounded-xl bg-white/90 px-3.5 py-2 ring-1 ring-black/10">
                    <Gauge className="h-5 w-5 text-blue-700" />
                    <div className="text-right font-mono-tabular">
                      <p className="text-[9.5px] font-bold text-slate-500 uppercase">Presión crítica</p>
                      <p className="text-lg font-black text-slate-900">
                        {hyd.criticalPressureMca.toFixed(1)}{' '}
                        <span className="text-xs font-bold text-slate-500">m.c.a.</span>
                      </p>
                      <p className="text-[10px] font-bold text-blue-800">
                        {hyd.criticalPressurePsi.toFixed(1)} PSI
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                    <p className="text-[9.5px] font-bold text-slate-500 uppercase">Desnivel ΔH</p>
                    <p className="font-mono-tabular text-sm font-extrabold text-slate-900">
                      {hyd.terrainElevationDeltaM >= 0 ? '+' : ''}
                      {hyd.terrainElevationDeltaM.toFixed(2)} m
                    </p>
                    <p className="text-[9.5px] text-slate-500">
                      +{irrigationConfig.tankElevationMeters.toFixed(1)} m torre
                    </p>
                  </div>

                  <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                    <p className="text-[9.5px] font-bold text-slate-500 uppercase">Pérdida fricción</p>
                    <p className="font-mono-tabular text-sm font-extrabold text-slate-900">
                      {hyd.totalHeadLossM.toFixed(2)} m
                    </p>
                    <p className="text-[9.5px] text-slate-500">
                      Mat {hyd.mainHeadLossM.toFixed(2)} · Lat {hyd.criticalLateralHeadLossM.toFixed(2)}
                    </p>
                  </div>

                  <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                    <p className="text-[9.5px] font-bold text-slate-500 uppercase">Caudal sector</p>
                    <p className="font-mono-tabular text-sm font-extrabold text-blue-900">
                      {hyd.zoneFlowLph.toFixed(0)} L/h
                    </p>
                    <p className="text-[9.5px] text-slate-500">
                      {hyd.zoneFlowLs.toFixed(2)} L/s ({irrigationConfig.zonesCount} sect.)
                    </p>
                  </div>

                  <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                    <p className="flex items-center gap-1 text-[9.5px] font-bold text-slate-500 uppercase">
                      <Clock className="h-3 w-3" /> Riego diario
                    </p>
                    <p className="font-mono-tabular text-sm font-extrabold text-emerald-900">
                      {hyd.dailyIrrigationMinutes} min
                    </p>
                    <p className="text-[9.5px] text-slate-500">
                      {Math.round(hyd.dailyTotalWaterLiters).toLocaleString('es-CO')} L/día total
                    </p>
                  </div>

                  <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                    <p className="text-[9.5px] font-bold text-slate-500 uppercase">Tanque reserva</p>
                    <p className="font-mono-tabular text-sm font-extrabold text-slate-900">
                      {hyd.recommendedTankLiters.toLocaleString('es-CO')} L
                    </p>
                    <p className="text-[9.5px] text-slate-500">
                      {hyd.status === 'pump_required'
                        ? `ADT ${hyd.adtMeters.toFixed(1)}m · ${hyd.recommendedPumpHp} HP`
                        : `${irrigationConfig.autonomyDays} días autonomía`}
                    </p>
                  </div>
                </div>
              </div>

              {/* Controles de diseño hidráulico */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold tracking-wide text-slate-700 uppercase">
                      Demanda del Cultivo y Goteros
                    </h3>
                    <button
                      type="button"
                      onClick={onApplyCropIrrigationPreset}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900 hover:bg-emerald-100"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Auto ({cropName})</span>
                    </button>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">Demanda por planta</span>
                      <span className="font-mono-tabular font-bold text-blue-900">
                        {irrigationConfig.litersPerPlantDay.toFixed(1)} L/planta/día
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Demanda hídrica diaria por planta"
                      min={1}
                      max={45}
                      step={0.5}
                      value={irrigationConfig.litersPerPlantDay}
                      onChange={(e) =>
                        onChangeIrrigationConfig({ litersPerPlantDay: Number(e.target.value) })
                      }
                      className="mt-1 h-1.5 w-full cursor-pointer accent-blue-700"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Goteros / planta
                      </span>
                      <div className="grid grid-cols-3 gap-1">
                        {([1, 2, 4] as EmittersPerPlantOption[]).map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => onChangeIrrigationConfig({ emittersPerPlant: n })}
                            className={`rounded-md border py-1 font-mono-tabular font-bold transition ${
                              irrigationConfig.emittersPerPlant === n
                                ? 'border-blue-700 bg-blue-700 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Caudal gotero
                      </span>
                      <div className="grid grid-cols-3 gap-1">
                        {([2, 4, 8] as EmitterFlowLphOption[]).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => onChangeIrrigationConfig({ emitterFlowLph: f })}
                            className={`rounded-md border py-1 font-mono-tabular font-bold transition ${
                              irrigationConfig.emitterFlowLph === f
                                ? 'border-blue-700 bg-blue-700 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {f}L/h
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Sectores / Válvulas
                      </span>
                      <div className="grid grid-cols-4 gap-1">
                        {([1, 2, 3, 4] as IrrigationZonesOption[]).map((z) => (
                          <button
                            key={z}
                            type="button"
                            onClick={() => onChangeIrrigationConfig({ zonesCount: z })}
                            className={`rounded-md border py-1 font-mono-tabular font-bold transition ${
                              irrigationConfig.zonesCount === z
                                ? 'border-emerald-700 bg-emerald-700 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {z}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Autonomía tanque
                      </span>
                      <div className="grid grid-cols-3 gap-1">
                        {([1, 2, 3] as TankAutonomyDaysOption[]).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => onChangeIrrigationConfig({ autonomyDays: d })}
                            className={`rounded-md border py-1 font-mono-tabular font-bold transition ${
                              irrigationConfig.autonomyDays === d
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {d}d
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                  <h3 className="text-xs font-extrabold tracking-wide text-slate-700 uppercase">
                    Tuberías, Torre y Presión de Trabajo
                  </h3>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">Altura torre del tanque</span>
                      <span className="font-mono-tabular font-bold text-blue-900">
                        {irrigationConfig.tankElevationMeters.toFixed(1)} m sobre piso
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Altura torre del tanque en metros"
                      min={0}
                      max={8}
                      step={0.5}
                      value={irrigationConfig.tankElevationMeters}
                      onChange={(e) =>
                        onChangeIrrigationConfig({ tankElevationMeters: Number(e.target.value) })
                      }
                      className="mt-1 h-1.5 w-full cursor-pointer accent-blue-700"
                    />
                    <div className="font-mono-tabular flex justify-between text-[9.5px] text-slate-400">
                      <span>0 m (suelo)</span>
                      <span>2 m</span>
                      <span>4 m</span>
                      <span>6 m</span>
                      <span>8 m</span>
                    </div>
                  </div>

                  <div className="text-xs">
                    <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Tubería matriz (PVC / Polietileno · C=145–150)
                    </span>
                    <div className="grid grid-cols-3 gap-1">
                      {([32, 40, 50] as MainPipeDiameterMm[]).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => onChangeIrrigationConfig({ mainPipeDiameterMm: d })}
                          className={`rounded-md border py-1 text-[11px] font-bold transition ${
                            irrigationConfig.mainPipeDiameterMm === d
                              ? 'border-blue-700 bg-blue-700 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {MAIN_PIPE_SPECS[d].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Lateral por surco (LDPE)
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        {([16, 20] as LateralPipeDiameterMm[]).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => onChangeIrrigationConfig({ lateralPipeDiameterMm: d })}
                            className={`rounded-md border py-1 text-[11px] font-bold transition ${
                              irrigationConfig.lateralPipeDiameterMm === d
                                ? 'border-sky-600 bg-sky-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {LATERAL_PIPE_SPECS[d].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">
                        Presión mín. gotero
                      </span>
                      <div className="grid grid-cols-3 gap-1">
                        {[5, 8, 10].map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => onChangeIrrigationConfig({ minOperatingPressureMca: p })}
                            className={`rounded-md border py-1 font-mono-tabular text-[10.5px] font-bold transition ${
                              irrigationConfig.minOperatingPressureMca === p
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {p} mca
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Cuadro de insumos de riego sincronizado con BOM */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-extrabold tracking-wide text-slate-700 uppercase">
                    Insumos Calculados de Riego (sincronizados con Replanteo y Materiales)
                  </h3>
                  <span className="text-[10.5px] font-semibold text-blue-700">
                    Tuberías incluyen +10%
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200/80">
                    <span className="text-[10px] text-slate-500">Matriz {ibom.mainPipeLabel}</span>
                    <p className="font-mono-tabular text-sm font-extrabold text-blue-950">
                      {Math.ceil(ibom.mainPipeWithWasteM)} m
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200/80">
                    <span className="text-[10px] text-slate-500">Lateral {ibom.lateralPipeLabel}</span>
                    <p className="font-mono-tabular text-sm font-extrabold text-sky-950">
                      {Math.ceil(ibom.lateralPipeWithWasteM)} m
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200/80">
                    <span className="text-[10px] text-slate-500">Goteros ({ibom.emitterFlowLph} L/h)</span>
                    <p className="font-mono-tabular text-sm font-extrabold text-slate-900">
                      {ibom.emittersCount} und.
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200/80">
                    <span className="text-[10px] text-slate-500">Accesorios</span>
                    <p className="font-mono-tabular text-[11px] font-bold text-slate-800">
                      {ibom.takeoffConnectorsCount} con. · {ibom.endPlugsCount} tap. · {ibom.zoneValvesCount} válv.
                    </p>
                    <p className="text-[9.5px] text-slate-500">
                      {ibom.filterCount} filtro 120m · {ibom.airValveCount} ventosa
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* ============================================================ */
            /* PESTAÑA 2: INGENIERÍA ESTRUCTURAL Y CORTE DE MADERA (FFD)    */
            /* ============================================================ */
            <div className="space-y-4">
              {!engineering.hasOverheadStructure ? (
                <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                  <Info className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />
                  <div>
                    <p className="text-sm font-extrabold text-slate-900">Sin estructura aérea</p>
                    <p className="mt-1 leading-relaxed">{engineering.noStructureNotice}</p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Tarjeta principal Catenaria + Factor de Seguridad */}
                  <div
                    className={`rounded-lg border p-4 ${
                      engineering.overallStatus === 'critical'
                        ? 'border-red-300 bg-red-50/75 text-red-950'
                        : engineering.overallStatus === 'warning'
                          ? 'border-amber-300 bg-amber-50/75 text-amber-950'
                          : 'border-emerald-300 bg-emerald-50/75 text-emerald-950'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {engineering.overallStatus === 'ok' ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                        ) : (
                          <ShieldAlert
                            className={`h-5 w-5 ${
                              engineering.overallStatus === 'critical'
                                ? 'text-red-600'
                                : 'text-amber-600'
                            }`}
                          />
                        )}
                        <div>
                          <p className="text-sm font-extrabold">
                            Catenaria, Viento y Factor de Seguridad ({engineering.wireSpec.shortLabel})
                          </p>
                          <p className="text-[11px] opacity-90">
                            Carga de rotura: {engineering.wireSpec.breakingLoadKgf} kgf · Norma FS ≥ 2.0 · Presión viento {engineering.windPressureKgfPerM2} kgf/m²
                          </p>
                        </div>
                      </div>
                      <span
                        className={`font-mono-tabular rounded-full px-3 py-1 text-xs font-extrabold ${
                          engineering.minSafetyFactor < 2.0
                            ? 'bg-red-600 text-white'
                            : engineering.minSafetyFactor < 2.5
                              ? 'bg-amber-600 text-white'
                              : 'bg-emerald-600 text-white'
                        }`}
                      >
                        FS mín = {engineering.minSafetyFactor.toFixed(2)}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                        <p className="text-[9.5px] font-bold text-slate-500 uppercase">Tensión máx. T_max</p>
                        <p className="font-mono-tabular text-base font-extrabold text-slate-900">
                          {engineering.maxTensionKgf.toFixed(0)} kgf
                        </p>
                        <p className="text-[9.5px] text-slate-500">
                          H = {engineering.maxHorizontalTensionKgf.toFixed(0)} kgf
                        </p>
                      </div>
                      <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                        <p className="text-[9.5px] font-bold text-slate-500 uppercase">Flecha máx. techo</p>
                        <p className="font-mono-tabular text-base font-extrabold text-slate-900">
                          {engineering.maxSagCm.toFixed(1)} cm
                        </p>
                        <p className="text-[9.5px] text-slate-500">
                          Permitida: {engineeringConfig.allowedSagPercent.toFixed(1)}% vano
                        </p>
                      </div>
                      <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                        <p className="text-[9.5px] font-bold text-slate-500 uppercase">Tiro en cabecera</p>
                        <p className="font-mono-tabular text-base font-extrabold text-amber-950">
                          {engineering.headerAnchor.maxHeaderPullKgf.toFixed(0)} kgf
                        </p>
                        <p className="text-[9.5px] text-slate-500">
                          Tensor ≥ {engineering.headerAnchor.recommendedGuyAngleDeg}° · {engineering.headerAnchor.recommendedAnchorOffsetM} m
                        </p>
                      </div>
                      <div className="rounded-lg bg-white/90 px-2.5 py-2 ring-1 ring-black/5">
                        <p className="text-[9.5px] font-bold text-slate-500 uppercase">Tramos / Postes críticos</p>
                        <p
                          className={`font-mono-tabular text-base font-extrabold ${
                            engineering.unsafeSpanIds.length + engineering.unsafePostIds.length > 0
                              ? 'text-red-700'
                              : 'text-emerald-800'
                          }`}
                        >
                          {engineering.unsafeSpanIds.length} / {engineering.unsafePostIds.length}
                        </p>
                        <p className="text-[9.5px] text-slate-500">FS &lt; 2.0 o esbeltez</p>
                      </div>
                    </div>

                    {/* Recomendación de tensor y muerto */}
                    <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-white/90 px-3 py-2 text-[11px] text-slate-800 ring-1 ring-black/5">
                      <Anchor className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <div>
                        <strong>Anclaje / Muerto recomendado:</strong> enterrado mínimo{' '}
                        <span className="font-mono-tabular font-bold">
                          {engineering.headerAnchor.recommendedDeadmanDepthM.toFixed(2)} m
                        </span>{' '}
                        a{' '}
                        <span className="font-mono-tabular font-bold">
                          {engineering.headerAnchor.recommendedAnchorOffsetM.toFixed(2)} m
                        </span>{' '}
                        de la base del poste ({engineering.headerAnchor.recommendedDeadmanSpec}).
                      </div>
                    </div>

                    {engineering.recommendations.length > 0 && (
                      <ul className="mt-2 space-y-1 text-[11px]">
                        {engineering.recommendations.map((rec, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-70" />
                            <span>{rec}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Controles de Cable, Flecha y Viento */}
                  <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 md:grid-cols-3">
                    <div>
                      <span className="mb-1.5 block text-[11px] font-bold text-slate-700">
                        Alambre / Guaya Principal
                      </span>
                      <div className="space-y-1">
                        {(['bwg12', 'bwg10', 'guaya_3_16'] as WireCableSpecId[]).map((id) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => onChangeEngineeringConfig({ wireSpecId: id })}
                            className={`w-full rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-bold transition ${
                              engineeringConfig.wireSpecId === id
                                ? 'border-amber-700 bg-amber-700 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {WIRE_CABLE_SPECS[id].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1 font-bold text-slate-700">
                          <Wind className="h-3.5 w-3.5 text-sky-700" /> Ráfaga viento
                        </span>
                        <span className="font-mono-tabular font-extrabold text-slate-900">
                          {engineeringConfig.windSpeedKmh} km/h
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Velocidad de viento de diseño en km/h"
                        min={0}
                        max={90}
                        step={5}
                        value={engineeringConfig.windSpeedKmh}
                        onChange={(e) =>
                          onChangeEngineeringConfig({ windSpeedKmh: Number(e.target.value) })
                        }
                        className="h-1.5 w-full cursor-pointer accent-sky-700"
                      />
                      <div className="font-mono-tabular flex justify-between text-[9.5px] text-slate-400">
                        <span>0</span>
                        <span>30</span>
                        <span>60</span>
                        <span>90 km/h</span>
                      </div>
                      {historicalMaxWindKmh && historicalMaxWindKmh > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            onChangeEngineeringConfig({
                              windSpeedKmh: Math.min(90, Math.round(historicalMaxWindKmh)),
                            })
                          }
                          className="w-full rounded-md border border-sky-300 bg-sky-50 px-2 py-1 text-[10.5px] font-bold text-sky-900 hover:bg-sky-100"
                        >
                          Usar ráfaga histórica Bloque 6 ({Math.round(historicalMaxWindKmh)} km/h)
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-700">Flecha permitida</span>
                        <span className="font-mono-tabular font-extrabold text-slate-900">
                          {engineeringConfig.allowedSagPercent.toFixed(1)}% del vano
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Flecha permitida en porcentaje del vano"
                        min={3.0}
                        max={5.0}
                        step={0.5}
                        value={engineeringConfig.allowedSagPercent}
                        onChange={(e) =>
                          onChangeEngineeringConfig({ allowedSagPercent: Number(e.target.value) })
                        }
                        className="h-1.5 w-full cursor-pointer accent-amber-700"
                      />
                      <p className="text-[10px] leading-snug text-slate-500">
                        Menor flecha (3%) mantiene el techo más plano pero aumenta la tensión horizontal{' '}
                        <code>H</code> en cables y cabeceras.
                      </p>
                    </div>
                  </div>

                  {/* Optimizador de Corte de Madera / Guadua (Cutting Stock 1D FFD) */}
                  <div className="space-y-3 rounded-lg border border-amber-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Scissors className="h-4 w-4 text-amber-800" />
                        <div>
                          <h3 className="text-xs font-extrabold tracking-wide text-slate-800 uppercase">
                            Optimizador de Corte de Madera / Guadua (First-Fit Decreasing)
                          </h3>
                          <p className="text-[11px] text-slate-500">
                            Agrupa los largos reales de cada poste (pendiente + enterrado) en el mínimo de varas comerciales.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs font-bold">
                        <span className="px-1.5 text-[10.5px] text-slate-500">Vara:</span>
                        {COMMERCIAL_POLE_LENGTHS.map((len) => (
                          <button
                            key={len}
                            type="button"
                            onClick={() =>
                              onChangeEngineeringConfig({
                                commercialPoleLengthM: len as CommercialPoleLengthM,
                              })
                            }
                            className={`font-mono-tabular rounded-md px-2.5 py-1 transition ${
                              engineeringConfig.commercialPoleLengthM === len
                                ? 'bg-amber-700 text-white shadow-2xs'
                                : 'text-slate-700 hover:bg-white'
                            }`}
                          >
                            {len.toFixed(1)} m
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Resumen de varas comerciales */}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
                        <p className="text-[10px] font-bold text-amber-900 uppercase">Total varas a comprar</p>
                        <p className="font-mono-tabular text-xl font-black text-amber-950">
                          {engineering.cuttingStock.totalCommercialPoles}{' '}
                          <span className="text-xs font-semibold">× {engineering.cuttingStock.stockLengthM.toFixed(1)}m</span>
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold text-slate-500 uppercase">Gruesas (Esq/Cab)</p>
                        <p className="font-mono-tabular text-xl font-extrabold text-slate-900">
                          {engineering.cuttingStock.heavyPolesCount}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold text-slate-500 uppercase">Medianas (Int/Per)</p>
                        <p className="font-mono-tabular text-xl font-extrabold text-slate-900">
                          {engineering.cuttingStock.mediumPolesCount}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                        <p className="text-[10px] font-bold text-slate-500 uppercase">Desperdicio madera</p>
                        <p
                          className={`font-mono-tabular text-xl font-extrabold ${
                            engineering.cuttingStock.wastePercent <= 12
                              ? 'text-emerald-800'
                              : 'text-amber-700'
                          }`}
                        >
                          {engineering.cuttingStock.wastePercent.toFixed(1)}%
                        </p>
                        <p className="font-mono-tabular text-[9.5px] text-slate-500">
                          {engineering.cuttingStock.totalWasteLengthM.toFixed(1)} m sobrante total
                        </p>
                      </div>
                    </div>

                    {engineering.cuttingStock.oversizedPosts.length > 0 && (
                      <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-2.5 text-xs text-red-900">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                        <span>
                          <strong>{engineering.cuttingStock.oversizedPosts.length} postes</strong> superan la vara de{' '}
                          {engineering.cuttingStock.stockLengthM.toFixed(1)} m (
                          {engineering.cuttingStock.oversizedPosts
                            .slice(0, 6)
                            .map((p) => `${p.postId}: ${p.lengthM.toFixed(2)}m`)
                            .join(', ')}
                          ). Cambia el largo comercial a <strong>4.0 m</strong> o <strong>6.0 m</strong>.
                        </span>
                      </div>
                    )}

                    {/* Despiece visual barra por vara */}
                    <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                      {(
                        [
                          { title: 'Varas Gruesas (Esquinas y Cabeceras)', list: engineering.cuttingStock.heavyPoles },
                          { title: 'Varas Medianas (Internos y Perimetrales)', list: engineering.cuttingStock.mediumPoles },
                        ] as const
                      ).map(
                        ({ title, list }) =>
                          list.length > 0 && (
                            <div key={title} className="space-y-1.5">
                              <p className="text-[10.5px] font-extrabold text-slate-600 uppercase">
                                {title} ({list.length})
                              </p>
                              {list.slice(0, 18).map((pole) => (
                                <div
                                  key={`${pole.group}-${pole.poleNumber}`}
                                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-2"
                                >
                                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
                                    <span className="font-mono-tabular font-bold text-slate-800">
                                      {pole.summaryText}
                                    </span>
                                    <span className="font-mono-tabular text-[10px] font-semibold text-emerald-800">
                                      {pole.utilizationPct.toFixed(0)}% uso
                                    </span>
                                  </div>
                                  <div className="flex h-4 w-full overflow-hidden rounded-md bg-slate-200 ring-1 ring-slate-300/80">
                                    {pole.cuts.map((c, idx) => {
                                      const pct = (c.lengthM / pole.stockLengthM) * 100;
                                      return (
                                        <div
                                          key={`${c.postId}-${idx}`}
                                          style={{
                                            width: `${pct.toFixed(2)}%`,
                                            backgroundColor: cutColors[idx % cutColors.length],
                                          }}
                                          title={`${c.postId}: ${c.lengthM.toFixed(2)} m`}
                                          className="flex items-center justify-center truncate border-r border-white/60 px-1 font-mono-tabular text-[9px] font-bold text-white"
                                        >
                                          {c.postId} ({c.lengthM.toFixed(2)}m)
                                        </div>
                                      );
                                    })}
                                    {pole.wasteLengthM > 0.01 && (
                                      <div
                                        style={{
                                          width: `${((pole.wasteLengthM / pole.stockLengthM) * 100).toFixed(2)}%`,
                                        }}
                                        title={`Sobrante: ${pole.wasteLengthM.toFixed(2)} m`}
                                        className="flex items-center justify-center truncate bg-slate-300/70 px-0.5 font-mono-tabular text-[8.5px] font-semibold text-slate-600"
                                      >
                                        {pole.wasteLengthM.toFixed(2)}m
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                              {list.length > 18 && (
                                <p className="text-[10.5px] font-semibold text-slate-500">
                                  + {list.length - 18} varas adicionales incluidas en el CSV y BOM.
                                </p>
                              )}
                            </div>
                          ),
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

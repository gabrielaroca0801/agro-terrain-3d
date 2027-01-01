import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileSpreadsheet,
  Info,
  RotateCcw,
  Sprout,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  buildIcsCalendar,
  formatCalendarPlainText,
  generateAgronomicCalendar,
  type CalendarPhaseId,
  type CanopyClosureAudit,
  type GrowthCropId,
} from '../agronomy';
import {
  FINANCIAL_SCENARIO_META,
  createDefaultCashFlowConfig,
  generateCashFlowCsv,
  type CashFlowConfig,
  type CashFlowReport,
  type FinancialScenarioId,
} from '../economics';
import type { CurrencyCode } from '../structure';
import { CashFlowChartSvg } from './CashFlowChartSvg';

export type GrowthFinanceModalTab = 'finance' | 'calendar';

interface GrowthFinanceModalProps {
  isOpen: boolean;
  initialTab?: GrowthFinanceModalTab;
  onClose: () => void;
  plotName: string;
  cropId: GrowthCropId;
  cropName: string;
  activePlantsCount: number;
  totalPostsCount: number;
  hasOverheadStructure: boolean;
  // Finanzas
  cashFlowConfig: CashFlowConfig;
  onChangeCashFlowConfig: (patch: Partial<CashFlowConfig>) => void;
  cashFlowReport: CashFlowReport;
  structureCapex: number;
  irrigationCapex: number;
  // Retraso climático Bloque 6 -> Bloque 8
  suggestedClimateDelayPercent: number;
  climateDelayPercent: number;
  onChangeClimateDelayPercent: (pct: number) => void;
  canopyAudit: CanopyClosureAudit;
  // Calendario
  plantingDateIso: string;
  onChangePlantingDateIso: (iso: string) => void;
}

const PHASE_ORDER: CalendarPhaseId[] = [
  'pre_planting',
  'planting_training',
  'management',
  'harvest',
];

const PHASE_BADGE: Record<CalendarPhaseId, string> = {
  pre_planting: 'bg-amber-100 text-amber-950 border-amber-200',
  planting_training: 'bg-emerald-100 text-emerald-950 border-emerald-200',
  management: 'bg-sky-100 text-sky-950 border-sky-200',
  harvest: 'bg-purple-100 text-purple-950 border-purple-200',
};

export function GrowthFinanceModal({
  isOpen,
  initialTab = 'finance',
  onClose,
  plotName,
  cropId,
  cropName,
  activePlantsCount,
  totalPostsCount,
  hasOverheadStructure,
  cashFlowConfig,
  onChangeCashFlowConfig,
  cashFlowReport,
  structureCapex,
  irrigationCapex,
  suggestedClimateDelayPercent,
  climateDelayPercent,
  onChangeClimateDelayPercent,
  canopyAudit,
  plantingDateIso,
  onChangePlantingDateIso,
}: GrowthFinanceModalProps) {
  const [activeTab, setActiveTab] = useState<GrowthFinanceModalTab>(initialTab);
  const [showMonthlyTable, setShowMonthlyTable] = useState(false);
  const [copiedCalendar, setCopiedCalendar] = useState(false);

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

  const calendarTasks = useMemo(
    () =>
      generateAgronomicCalendar({
        plantingDateIso,
        cropId,
        cropName,
        plotName,
        activePlantsCount,
        totalPostsCount,
        hasOverheadStructure,
        includeIrrigation: cashFlowConfig.includeIrrigationInCapex,
        climateDelayPercent,
        recommendedPruningMonth: canopyAudit.recommendedPruningMonth,
      }),
    [
      activePlantsCount,
      canopyAudit.recommendedPruningMonth,
      cashFlowConfig.includeIrrigationInCapex,
      climateDelayPercent,
      cropId,
      cropName,
      hasOverheadStructure,
      plantingDateIso,
      plotName,
      totalPostsCount,
    ],
  );

  if (!isOpen) return null;

  const { kpis, currency } = cashFlowReport;

  const formatMoney = (amount: number): string => {
    const sign = amount < 0 ? '-' : '';
    const abs = Math.abs(amount);
    if (currency === 'COP') {
      return `${sign}$${Math.round(abs).toLocaleString('es-CO')} COP`;
    }
    return `${sign}$${abs.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} USD`;
  };

  const handleSwitchCurrency = (next: CurrencyCode) => {
    if (next === cashFlowConfig.currency) return;
    const defaults = createDefaultCashFlowConfig(cropId, next);
    onChangeCashFlowConfig({
      currency: next,
      farmGatePricePerKg: defaults.farmGatePricePerKg,
      monthlyOpexPerPlant: defaults.monthlyOpexPerPlant,
    });
  };

  const handleExportFinanceCsv = () => {
    const csv = generateCashFlowCsv(cashFlowReport, plotName);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flujo-caja-${cropId}-24m.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadIcs = () => {
    const ics = buildIcsCalendar(calendarTasks, plotName);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `calendario-${cropId}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySchedule = async () => {
    const text = formatCalendarPlainText(calendarTasks, `${plotName} (${cropName})`);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCalendar(true);
      window.setTimeout(() => setCopiedCalendar(false), 2400);
    } catch {
      window.prompt('Copia el cronograma agronómico:', text);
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
            {activeTab === 'finance' ? (
              <TrendingUp size={18} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
            ) : (
              <Calendar size={18} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
            )}
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                Crecimiento, Finanzas y Calendario Agronómico
              </h2>
              <p className="font-data text-[11px] text-[var(--text-secondary)]">
                {plotName} · {cropName} ({activePlantsCount} plantas) · 24 meses
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setActiveTab('finance')}
                className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 transition ${
                  activeTab === 'finance'
                    ? 'bg-[var(--accent-primary)] font-semibold text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <TrendingUp size={14} strokeWidth={1.65} />
                <span>Flujo de Caja y ROI</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('calendar')}
                className={`inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-1 transition ${
                  activeTab === 'calendar'
                    ? 'bg-[var(--accent-primary)] font-semibold text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CalendarCheck2 size={14} strokeWidth={1.65} />
                <span>Calendario de Labores</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar panel de Finanzas y Calendario"
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X size={16} strokeWidth={1.65} />
            </button>
          </div>
        </div>

        {/* Contenido */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {activeTab === 'finance' ? (
            <div className="space-y-4">
              {/* Banda horizontal KPI dividida por bordes verticales 1px */}
              <div className="ui-kpi-band grid-cols-2 divide-y divide-[var(--border-hairline)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    CAPEX Inicial (M0)
                  </p>
                  <p className="font-data mt-1 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                    {formatMoney(kpis.initialCapex)}
                  </p>
                  <p className="font-data mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                    BOM {formatMoney(structureCapex)}
                    {cashFlowConfig.includeIrrigationInCapex ? ' + Riego' : ''}
                  </p>
                </div>

                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    Punto de equilibrio
                  </p>
                  <p className="font-data mt-1 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                    {kpis.breakEvenLabel}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                    {kpis.breakEvenMonth !== null
                      ? 'Recuperación del CAPEX'
                      : 'Cultivo perenne / ciclo largo'}
                  </p>
                </div>

                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    Utilidad neta (24m)
                  </p>
                  <p
                    className="font-data mt-1 text-xl font-semibold tracking-tight"
                    style={{
                      color:
                        kpis.netProfit24m >= 0 ? 'var(--text-primary)' : 'var(--accent-danger)',
                    }}
                  >
                    {formatMoney(kpis.netProfit24m)}
                  </p>
                  <p className="font-data mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                    Ingresos {formatMoney(kpis.totalGrossRevenue24m)}
                  </p>
                </div>

                <div className="p-3.5">
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    ROI a 24 meses
                  </p>
                  <p
                    className="font-data mt-1 text-xl font-semibold tracking-tight"
                    style={{
                      color:
                        kpis.roi24mPercent >= 0 ? 'var(--accent-primary)' : 'var(--accent-danger)',
                    }}
                  >
                    {kpis.roi24mPercent >= 0 ? '+' : ''}
                    {kpis.roi24mPercent.toFixed(1)}%
                  </p>
                  <p className="font-data mt-0.5 text-[10.5px] text-[var(--text-secondary)]">
                    {kpis.totalProductionKg.toLocaleString('es-CO')} kg ·{' '}
                    {kpis.productionCostPerKg !== null
                      ? `${formatMoney(kpis.productionCostPerKg)}/kg`
                      : 'Sin cosecha'}
                  </p>
                </div>
              </div>

              {/* Aviso transparente de retraso fenológico por clima del Bloque 6 */}
              {(suggestedClimateDelayPercent > 0 || climateDelayPercent > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                  <div className="flex items-start gap-2">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <p className="font-bold">
                        Ajuste fenológico climático ({climateDelayPercent}% de retraso en primera cosecha)
                      </p>
                      <p className="text-[11px] opacity-90">
                        {suggestedClimateDelayPercent > 0
                          ? `El motor climático (Bloque 6) detectó piso térmico fresco/marginal para ${cropName} (+${suggestedClimateDelayPercent}% tiempo sugerido). Puedes ajustarlo o ponerlo en 0%.`
                          : 'Retraso fenológico editado manualmente sobre la curva de crecimiento.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      aria-label="Porcentaje de retraso fenológico por clima"
                      min={0}
                      max={30}
                      step={5}
                      value={climateDelayPercent}
                      onChange={(e) => onChangeClimateDelayPercent(Number(e.target.value))}
                      className="h-1.5 w-24 cursor-pointer accent-amber-600"
                    />
                    <span className="font-mono-tabular w-9 text-right font-extrabold">
                      +{climateDelayPercent}%
                    </span>
                  </div>
                </div>
              )}

              {/* Selector de escenario, moneda y parámetros editables */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/75 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Escenarios */}
                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/75 p-1 text-[11px] font-bold">
                    {(['conservative', 'base', 'optimistic'] as FinancialScenarioId[]).map((sid) => (
                      <button
                        key={sid}
                        type="button"
                        onClick={() => onChangeCashFlowConfig({ scenario: sid })}
                        className={`rounded-md px-2.5 py-1 transition ${
                          cashFlowConfig.scenario === sid
                            ? sid === 'conservative'
                              ? 'bg-amber-600 text-white'
                              : sid === 'optimistic'
                                ? 'bg-emerald-700 text-white'
                                : 'bg-slate-900 text-white'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        {FINANCIAL_SCENARIO_META[sid].shortLabel}
                      </button>
                    ))}
                  </div>

                  {/* Moneda + CAPEX Riego + Reset */}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2 py-1 text-[11px] font-bold text-blue-950">
                      <input
                        type="checkbox"
                        checked={cashFlowConfig.includeIrrigationInCapex}
                        onChange={(e) =>
                          onChangeCashFlowConfig({ includeIrrigationInCapex: e.target.checked })
                        }
                        className="h-3.5 w-3.5 accent-blue-700"
                      />
                      <span>Incluir Riego ({formatMoney(irrigationCapex)})</span>
                    </label>

                    <div className="flex rounded-lg bg-slate-200/80 p-0.5 text-[11px] font-bold">
                      {(['COP', 'USD'] as CurrencyCode[]).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleSwitchCurrency(c)}
                          className={`rounded-md px-2 py-1 transition ${
                            currency === c
                              ? 'bg-emerald-700 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeCashFlowConfig(createDefaultCashFlowConfig(cropId, currency))
                      }
                      title="Restaurar parámetros financieros de referencia"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Ref.</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <label className="flex flex-col gap-0.5 rounded-lg bg-white p-2 ring-1 ring-slate-200">
                    <span className="text-[10px] font-bold text-slate-500">
                      Rendimiento pico (kg/pl/año)
                    </span>
                    <input
                      type="number"
                      min="0.2"
                      step="0.5"
                      value={cashFlowConfig.peakYieldKgPerPlantYear}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0) {
                          onChangeCashFlowConfig({ peakYieldKgPerPlantYear: v });
                        }
                      }}
                      className="font-mono-tabular text-xs font-extrabold text-slate-900 focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-0.5 rounded-lg bg-white p-2 ring-1 ring-slate-200">
                    <span className="text-[10px] font-bold text-slate-500">
                      Precio en finca ({currency}/kg)
                    </span>
                    <input
                      type="number"
                      min="0"
                      step={currency === 'COP' ? '100' : '0.05'}
                      value={cashFlowConfig.farmGatePricePerKg}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0) {
                          onChangeCashFlowConfig({ farmGatePricePerKg: v });
                        }
                      }}
                      className="font-mono-tabular text-xs font-extrabold text-slate-900 focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-0.5 rounded-lg bg-white p-2 ring-1 ring-slate-200">
                    <span className="text-[10px] font-bold text-slate-500">
                      OPEX mensual ({currency}/pl)
                    </span>
                    <input
                      type="number"
                      min="0"
                      step={currency === 'COP' ? '50' : '0.02'}
                      value={cashFlowConfig.monthlyOpexPerPlant}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0) {
                          onChangeCashFlowConfig({ monthlyOpexPerPlant: v });
                        }
                      }}
                      className="font-mono-tabular text-xs font-extrabold text-slate-900 focus:outline-none"
                    />
                  </label>

                  <label className="flex flex-col gap-0.5 rounded-lg bg-white p-2 ring-1 ring-slate-200">
                    <span className="text-[10px] font-bold text-slate-500">
                      Merma / contingencia (%)
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="60"
                      step="1"
                      value={cashFlowConfig.wastePercent}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0 && v <= 60) {
                          onChangeCashFlowConfig({ wastePercent: v });
                        }
                      }}
                      className="font-mono-tabular text-xs font-extrabold text-slate-900 focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              {/* Gráfica SVG interactiva */}
              <CashFlowChartSvg report={cashFlowReport} />

              {/* Acciones de tabla mensual y exportación CSV */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowMonthlyTable((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <span>{showMonthlyTable ? 'Ocultar tabla mensual' : 'Ver tabla mensual (Mes 0–24)'}</span>
                  {showMonthlyTable ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleExportFinanceCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-emerald-800"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Exportar Proyección CSV</span>
                </button>
              </div>

              {showMonthlyTable && (
                <div className="max-h-64 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 text-[10px] font-bold text-slate-600 uppercase">
                      <tr>
                        <th className="px-2.5 py-2">Mes</th>
                        <th className="px-2.5 py-2">Fase</th>
                        <th className="px-2.5 py-2 text-right">Cosecha</th>
                        <th className="px-2.5 py-2 text-right">Ingresos</th>
                        <th className="px-2.5 py-2 text-right">CAPEX/OPEX</th>
                        <th className="px-2.5 py-2 text-right">Flujo Neto</th>
                        <th className="bg-blue-50/70 px-2.5 py-2 text-right text-blue-950">Acumulado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono-tabular">
                      {cashFlowReport.months.map((r) => (
                        <tr
                          key={`row-m-${r.month}`}
                          className={
                            r.month === kpis.breakEvenMonth
                              ? 'bg-emerald-50/80 font-bold'
                              : 'hover:bg-slate-50'
                          }
                        >
                          <td className="px-2.5 py-1.5 font-bold text-slate-900">M{r.month}</td>
                          <td className="px-2.5 py-1.5 font-sans text-slate-600">{r.stageName}</td>
                          <td className="px-2.5 py-1.5 text-right text-slate-700">
                            {r.harvestKg > 0 ? `${r.harvestKg.toFixed(0)} kg` : '—'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-emerald-800">
                            {r.grossRevenue > 0 ? formatMoney(r.grossRevenue) : '—'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-red-700">
                            {formatMoney(r.capex + r.opex)}
                          </td>
                          <td
                            className={`px-2.5 py-1.5 text-right font-semibold ${
                              r.netCashFlow >= 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {formatMoney(r.netCashFlow)}
                          </td>
                          <td
                            className={`bg-blue-50/30 px-2.5 py-1.5 text-right font-bold ${
                              r.cumulativeCashFlow >= 0 ? 'text-emerald-900' : 'text-slate-800'
                            }`}
                          >
                            {formatMoney(r.cumulativeCashFlow)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            /* ============================================================ */
            /* SUB-PESTAÑA 2: CALENDARIO DE LABORES (.ICS RFC 5545)         */
            /* ============================================================ */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/55 p-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10.5px] font-extrabold text-teal-950 uppercase">
                      Fecha objetivo de trasplante (Día 0)
                    </span>
                    <input
                      type="date"
                      value={plantingDateIso}
                      onChange={(e) => {
                        if (e.target.value) onChangePlantingDateIso(e.target.value);
                      }}
                      className="font-mono-tabular rounded-lg border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 focus:border-teal-700 focus:outline-none"
                    />
                  </label>
                  <div className="text-xs text-teal-950">
                    <p className="font-bold">
                      {calendarTasks.length} hitos agronómicos con recordatorio 24h antes
                    </p>
                    <p className="text-[11px] opacity-85">
                      Adaptados a {cropName} · {activePlantsCount} plantas
                      {hasOverheadStructure ? ` · ${totalPostsCount} postes` : ''}
                      {canopyAudit.recommendedPruningMonth
                        ? ` · Poda aclareo Mes ${canopyAudit.recommendedPruningMonth}`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadIcs}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-extrabold text-white shadow-xs transition hover:bg-emerald-800"
                  >
                    <Download className="h-4 w-4" />
                    <span>Exportar a Google Calendar / Celular (.ics)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopySchedule()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-100"
                  >
                    {copiedCalendar ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                        <span className="text-emerald-800">¡Cronograma copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar cronograma</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Lista de tareas agrupadas por fase */}
              <div className="space-y-3">
                {PHASE_ORDER.map((phaseId) => {
                  const list = calendarTasks.filter((t) => t.phase === phaseId);
                  if (list.length === 0) return null;
                  return (
                    <div
                      key={phaseId}
                      className="rounded-xl border border-slate-200 bg-white p-3.5"
                    >
                      <div className="mb-2 flex items-center gap-2">
                        <Sprout className="h-3.5 w-3.5 text-emerald-700" />
                        <h3 className="text-xs font-extrabold tracking-wide text-slate-800 uppercase">
                          {list[0].phaseLabel} ({list.length})
                        </h3>
                      </div>
                      <div className="space-y-2">
                        {list.map((task) => {
                          const offsetLabel =
                            task.dayOffset === 0
                              ? 'Día 0'
                              : task.dayOffset > 0
                                ? `+${task.dayOffset}d`
                                : `${task.dayOffset}d`;
                          return (
                            <div
                              key={task.id}
                              className="flex flex-col gap-1 rounded-lg border border-slate-100 bg-slate-50/75 p-2.5 sm:flex-row sm:items-start sm:justify-between"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-extrabold text-slate-900">
                                  {task.title}
                                </p>
                                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
                                  {task.description}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5 font-mono-tabular">
                                <span
                                  className={`rounded-md border px-2 py-0.5 text-[10.5px] font-extrabold ${PHASE_BADGE[phaseId]}`}
                                >
                                  {task.dateIso}
                                </span>
                                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                                  {offsetLabel}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

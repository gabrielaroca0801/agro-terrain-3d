import { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ClipboardList,
  DollarSign,
  Download,
  Droplets,
  FileJson,
  FileSpreadsheet,
  Package,
  Printer,
  RotateCcw,
  Scissors,
  Search,
  Upload,
} from 'lucide-react';
import {
  FIELD_STATUS_META,
  cycleFieldWorkStatus,
  getFieldWorkStatus,
  type FieldProgressMap,
  type FieldWorkStatus,
} from '../ar';
import {
  SOTARA_PLOT_METADATA,
  formatCardinalFromAzimuth,
  type LocalFrame,
  type PlotVertex,
  type PolygonMetrics,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';
import {
  DEFAULT_IRRIGATION_PRICES_COP,
  DEFAULT_IRRIGATION_PRICES_USD,
  appendIrrigationAndCuttingToCsv,
  computeIrrigationBudget,
  type IrrigationDesignResult,
  type IrrigationPriceKey,
  type IrrigationUnitPrices,
} from '../irrigation';
import {
  DEFAULT_UNIT_PRICES_COP,
  DEFAULT_UNIT_PRICES_USD,
  computeBillOfMaterials,
  computeProjectBudget,
  computeStakingTable,
  generateStakingCsv,
  type BudgetItemKey,
  type BudgetUnitPrices,
  type CurrencyCode,
  type StakingFilter,
  type StructuralEngineeringReport,
  type TrellisStructureSummary,
} from '../structure';
import { PrintablePlanSvg } from './PrintablePlanSvg';
import { useI18n } from '../i18n';

interface StakingAndBomViewProps {
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  irrigation: IrrigationDesignResult;
  engineering: StructuralEngineeringReport;
  fieldProgress: FieldProgressMap;
  onSetFieldWorkStatus: (id: string, status: FieldWorkStatus) => void;
  onSaveConfigJson: () => void;
  onLoadConfigJson: (file: File) => void;
  ioFeedback: { kind: 'success' | 'error'; message: string } | null;
}

type SortKey = 'id' | 'avance' | 'entrada' | 'distP1';

export function StakingAndBomView({
  vertices,
  metrics,
  frame,
  plantingLayout,
  structure,
  irrigation,
  engineering,
  fieldProgress,
  onSetFieldWorkStatus,
  onSaveConfigJson,
  onLoadConfigJson,
  ioFeedback,
}: StakingAndBomViewProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<StakingFilter>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('id');
  const [showPlanPreview, setShowPlanPreview] = useState(true);
  const [currency, setCurrency] = useState<CurrencyCode>('COP');
  const [unitPrices, setUnitPrices] = useState<BudgetUnitPrices>(DEFAULT_UNIT_PRICES_COP);
  const [irrigationPrices, setIrrigationPrices] = useState<IrrigationUnitPrices>(
    DEFAULT_IRRIGATION_PRICES_COP,
  );
  const [includeIrrigationInBudget, setIncludeIrrigationInBudget] = useState(true);
  const [showIrrigationBomDetails, setShowIrrigationBomDetails] = useState(true);
  const [showCuttingStockList, setShowCuttingStockList] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const printSvgRef = useRef<SVGSVGElement | null>(null);

  const staking = useMemo(
    () => computeStakingTable(vertices, frame, plantingLayout, structure),
    [frame, plantingLayout, structure, vertices],
  );

  const bom = useMemo(
    () => computeBillOfMaterials(plantingLayout, structure),
    [plantingLayout, structure],
  );

  const budget = useMemo(
    () => computeProjectBudget(bom, metrics.areaM2, currency, unitPrices),
    [bom, currency, metrics.areaM2, unitPrices],
  );

  const irrigationBudget = useMemo(
    () => computeIrrigationBudget(irrigation.bom, currency, irrigationPrices),
    [currency, irrigation.bom, irrigationPrices],
  );

  const grandTotalCost = Number(
    (budget.totalCost + (includeIrrigationInBudget ? irrigationBudget.totalCost : 0)).toFixed(2),
  );
  const grandCostPerPlant =
    bom.activePlantsCount > 0 ? Number((grandTotalCost / bom.activePlantsCount).toFixed(2)) : 0;
  const grandCostPerM2 =
    metrics.areaM2 > 0 ? Number((grandTotalCost / metrics.areaM2).toFixed(2)) : 0;

  const handleSwitchCurrency = (next: CurrencyCode) => {
    if (next === currency) return;
    setCurrency(next);
    setUnitPrices(next === 'COP' ? DEFAULT_UNIT_PRICES_COP : DEFAULT_UNIT_PRICES_USD);
    setIrrigationPrices(
      next === 'COP' ? DEFAULT_IRRIGATION_PRICES_COP : DEFAULT_IRRIGATION_PRICES_USD,
    );
  };

  const handleEditUnitPrice = (key: BudgetItemKey, val: number) => {
    setUnitPrices((prev) => ({ ...prev, [key]: Math.max(0, val) }));
  };

  const handleEditIrrigationPrice = (key: IrrigationPriceKey, val: number) => {
    setIrrigationPrices((prev) => ({ ...prev, [key]: Math.max(0, val) }));
  };

  const formatMoney = (amount: number): string => {
    if (currency === 'COP') {
      return `$${Math.round(amount).toLocaleString('es-CO')} COP`;
    }
    return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = staking.rows.filter((r) => {
      if (filter === 'posts' && r.category !== 'post') return false;
      if (filter === 'plants' && r.category !== 'plant') return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.typeLabel.toLowerCase().includes(q) ||
        r.detail.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortKey === 'avance') return a.avanceBaselineM - b.avanceBaselineM;
      if (sortKey === 'entrada') return a.entradaPerpM - b.entradaPerpM;
      if (sortKey === 'distP1') return a.distFromP1M - b.distFromP1M;
      return a.id.localeCompare(b.id, undefined, { numeric: true });
    });
  }, [filter, search, sortKey, staking.rows]);

  const progressCounts = useMemo(() => {
    let marked = 0;
    let done = 0;
    for (const r of filteredRows) {
      const st = getFieldWorkStatus(fieldProgress, r.id);
      if (st === 'marked') marked++;
      else if (st === 'done') done++;
    }
    return { marked, done };
  }, [fieldProgress, filteredRows]);

  const handleCycleStatus = (id: string) => {
    const curr = getFieldWorkStatus(fieldProgress, id);
    onSetFieldWorkStatus(id, cycleFieldWorkStatus(curr));
  };

  const handleExportCsv = () => {
    const baseCsv = generateStakingCsv(filteredRows);
    const csv = appendIrrigationAndCuttingToCsv(baseCsv, irrigation, engineering);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const suffix = filter === 'posts' ? 'postes' : filter === 'plants' ? 'plantas' : 'todo';
    a.href = url;
    a.download = `replanteo-sotara-${suffix}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSvgPlan = () => {
    const svgEl = printSvgRef.current;
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const raw = serializer.serializeToString(svgEl);
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${raw}`], {
      type: 'image/svg+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plano-replanteo-sotara.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    setShowPlanPreview(true);
    setTimeout(() => {
      window.print();
    }, 80);
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-[var(--bg-app)] print:h-auto print:overflow-visible print:bg-white">
      <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6 print:max-w-none print:space-y-4 print:p-0">
        {/* Encabezado y barra de acciones de exportación/impresión */}
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:flex-row sm:items-center print:border-0 print:p-0">
          <div>
            <div className="flex items-center gap-2">
              <ClipboardList size={18} strokeWidth={1.65} className="text-[var(--accent-primary)] print:hidden" />
              <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                {t('stakingTitle')}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {SOTARA_PLOT_METADATA.name} · Línea base P1 → P2:{' '}
              <strong className="font-data text-[var(--text-primary)]">
                {staking.baselineLengthM.toFixed(2)} m
              </strong>{' '}
              (<span className="font-data">Az {frame.baselineAzimuthDeg.toFixed(1)}°</span>{' '}
              {formatCardinalFromAzimuth(frame.baselineAzimuthDeg)}) · Área:{' '}
              <strong className="font-data text-[var(--text-primary)]">
                {metrics.areaM2.toFixed(2)} m²
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 print:hidden">
            <button
              type="button"
              onClick={handleExportCsv}
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
            >
              <FileSpreadsheet size={14} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
              <span>{t('exportCsv')}</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[var(--accent-primary-hover)]"
            >
              <Printer size={14} strokeWidth={1.65} />
              <span>{t('printPdf')}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadSvgPlan}
              title="Descargar plano vectorial limpio en formato SVG"
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Download size={14} strokeWidth={1.65} />
              <span>{t('svgPlan')}</span>
            </button>

            <div className="hidden h-5 w-px bg-[var(--border-hairline)] sm:block" />

            <button
              type="button"
              onClick={onSaveConfigJson}
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <FileJson size={14} strokeWidth={1.65} className="text-[var(--accent-earth)]" />
              <span>{t('saveJson')}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Upload size={14} strokeWidth={1.65} className="text-[var(--accent-water)]" />
              <span>{t('loadJson')}</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onLoadConfigJson(file);
                  e.target.value = '';
                }
              }}
            />
          </div>
        </div>

        {/* Feedback al guardar/cargar configuración JSON */}
        {ioFeedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold print:hidden ${
              ioFeedback.kind === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {ioFeedback.message}
          </div>
        )}

        {/* 1. Cuadro de Lista de Materiales (BOM) */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-2xs print:break-inside-avoid print:rounded-none print:border-slate-300 print:p-3 print:shadow-none">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-amber-800 print:hidden" />
              <h3 className="text-xs font-extrabold tracking-wider text-slate-700 uppercase">
                {t('bomHeader')}
              </h3>
            </div>
            <span className="font-mono-tabular text-[11px] text-slate-500">
              Poste {bom.postTotalLengthM.toFixed(2)} m · Alambres y piola incluyen +10% desperdicio
            </span>
          </div>

          <div className="ui-kpi-band grid-cols-1 divide-y divide-[var(--border-hairline)] sm:grid-cols-2 lg:grid-cols-3 lg:divide-x print:grid-cols-3">
            {/* Postes gruesos */}
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Postes gruesos (Esquinas + Cabeceras)
              </p>
              <p className="font-data mt-1 text-xl font-semibold text-[var(--text-primary)]">
                {bom.heavyPostsCount} <span className="text-xs font-normal text-[var(--text-secondary)]">und.</span>
              </p>
              <p className="font-data mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {bom.cornerPostsCount} esq. + {bom.headerPostsCount} cab. · Ø 15–16 cm ×{' '}
                {bom.postTotalLengthM.toFixed(2)} m
              </p>
              {engineering.hasOverheadStructure && (
                <p className="font-data mt-1.5 inline-block rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-earth)]">
                  FFD: {engineering.cuttingStock.heavyPolesCount} varas ×{' '}
                  {engineering.cuttingStock.stockLengthM.toFixed(1)} m
                </p>
              )}
            </div>

            {/* Postes medianos */}
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Postes medianos (Internos + Perim.)
              </p>
              <p className="font-data mt-1 text-xl font-semibold text-[var(--text-primary)]">
                {bom.mediumPostsCount} <span className="text-xs font-normal text-[var(--text-secondary)]">und.</span>
              </p>
              <p className="font-data mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {bom.interiorPostsCount} int. + {bom.perimeterPostsCount} perim. · Ø 11–13 cm ×{' '}
                {bom.postTotalLengthM.toFixed(2)} m
              </p>
              {engineering.hasOverheadStructure && (
                <p className="font-data mt-1.5 inline-block rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  FFD: {engineering.cuttingStock.mediumPolesCount} varas ×{' '}
                  {engineering.cuttingStock.stockLengthM.toFixed(1)} m
                </p>
              )}
            </div>

            {/* Alambre calibre 12 (+10%) */}
            <div className="p-3.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Alambre calibre 12 (+10% amarres)
              </p>
              <p className="font-data mt-1 text-xl font-semibold text-[var(--text-primary)]">
                {Math.ceil(bom.wire12WithWasteM)}{' '}
                <span className="text-xs font-normal text-[var(--text-secondary)]">m</span>
              </p>
              <p className="font-data mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Neto {bom.wire12NetM.toFixed(0)} m + 10% · ~{bom.wire12ApproxKg.toFixed(1)} kg
              </p>
            </div>

            {/* Alambre calibre 14/16 (+10%) */}
            <div className="border-t border-[var(--border-hairline)] p-3.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Alambre calibre 14/16 techo 60 cm (+10%)
              </p>
              <p className="font-data mt-1 text-xl font-semibold text-[var(--text-primary)]">
                {Math.ceil(bom.wire1416WithWasteM)}{' '}
                <span className="text-xs font-normal text-[var(--text-secondary)]">m</span>
              </p>
              <p className="font-data mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Neto {bom.wire1416NetM.toFixed(0)} m + 10% · ~{bom.wire1416ApproxKg.toFixed(1)} kg
              </p>
            </div>

            {/* Anclajes / muertos y grapas */}
            <div className="border-t border-[var(--border-hairline)] p-3.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Anclajes (Muertos) y grapas 1.5&quot;
              </p>
              <p className="font-data mt-1 text-xl font-semibold text-[var(--text-primary)]">
                {bom.anchorsCount}{' '}
                <span className="text-xs font-normal text-[var(--text-secondary)]">anclajes</span> ·{' '}
                {bom.staplesCount}{' '}
                <span className="text-xs font-normal text-[var(--text-secondary)]">grapas</span>
              </p>
              <p className="font-data mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Grapas aprox. {bom.staplesApproxKg.toFixed(1)} kg (+15% repuesto)
              </p>
            </div>

            {/* Piola agrícola para guiar plántulas */}
            <div className="border-t border-[var(--border-hairline)] p-3.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Piola / fibra guía ({bom.activePlantsCount} plántulas)
              </p>
              <p className="font-data mt-1 text-xl font-semibold text-[var(--text-primary)]">
                {Math.ceil(bom.twineWithWasteM)}{' '}
                <span className="text-xs font-normal text-[var(--text-secondary)]">m</span>
              </p>
              <p className="font-data mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Neto {bom.twineNetM.toFixed(0)} m ({(bom.twineNetM / Math.max(1, bom.activePlantsCount)).toFixed(2)}{' '}
                m/planta) + 10%
              </p>
            </div>
          </div>

          {/* Despiece optimizado de varas comerciales (Bloque 7) */}
          {engineering.hasOverheadStructure && engineering.cuttingStock.totalCommercialPoles > 0 && (
            <div className="mt-3 rounded-xl border border-amber-200/90 bg-amber-50/45 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Scissors className="h-4 w-4 text-amber-800" />
                  <span className="font-extrabold text-amber-950">
                    Compra Optimizada de Madera / Guadua (FFD):{' '}
                    <span className="font-mono-tabular">
                      {engineering.cuttingStock.totalCommercialPoles} varas de{' '}
                      {engineering.cuttingStock.stockLengthM.toFixed(1)} m
                    </span>
                  </span>
                  <span className="font-mono-tabular rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-emerald-900 ring-1 ring-amber-200">
                    {engineering.cuttingStock.heavyPolesCount} gruesas +{' '}
                    {engineering.cuttingStock.mediumPolesCount} medianas · Desperdicio{' '}
                    {engineering.cuttingStock.wastePercent.toFixed(1)}%
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCuttingStockList((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-100 print:hidden"
                >
                  <span>{showCuttingStockList ? 'Ocultar despiece' : 'Ver despiece por vara'}</span>
                  {showCuttingStockList ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {showCuttingStockList && (
                <div className="mt-2.5 grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto pr-1 text-[11px] md:grid-cols-2">
                  {[...engineering.cuttingStock.heavyPoles, ...engineering.cuttingStock.mediumPoles].map(
                    (pole) => (
                      <div
                        key={`bom-pole-${pole.group}-${pole.poleNumber}`}
                        className="font-mono-tabular rounded-md bg-white px-2.5 py-1.5 text-slate-700 ring-1 ring-amber-200/80"
                      >
                        <span className="mr-1.5 rounded bg-amber-100 px-1 py-0.2 text-[9.5px] font-extrabold text-amber-950">
                          {pole.group === 'heavy' ? 'GRUESA' : 'MEDIANA'}
                        </span>
                        {pole.summaryText}
                      </div>
                    ),
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 1B. Estimador Económico de Montaje (COP / USD) */}
        <section className="rounded-lg border border-emerald-200/90 bg-white p-4 shadow-2xs print:break-inside-avoid print:rounded-none print:border-slate-300 print:p-3 print:shadow-none">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-emerald-700 print:hidden" />
              <div>
                <h3 className="text-xs font-extrabold tracking-wider text-slate-700 uppercase">
                  {t('budgetHeader')} ({currency})
                </h3>
                <p className="text-[11px] text-slate-500">
                  {t('budgetSubtitle')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 print:hidden">
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-bold">
                {(['COP', 'USD'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleSwitchCurrency(code)}
                    className={`rounded-md px-2.5 py-1 transition ${
                      currency === code
                        ? 'bg-emerald-700 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setUnitPrices(
                    currency === 'COP' ? DEFAULT_UNIT_PRICES_COP : DEFAULT_UNIT_PRICES_USD,
                  );
                  setIrrigationPrices(
                    currency === 'COP'
                      ? DEFAULT_IRRIGATION_PRICES_COP
                      : DEFAULT_IRRIGATION_PRICES_USD,
                  );
                }}
                title="Restaurar precios de referencia"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Ref.</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/90 text-[10.5px] font-bold tracking-wide text-slate-600 uppercase">
                  <th className="px-3 py-2">{t('budgetConcept')}</th>
                  <th className="px-2.5 py-2 text-right">{t('budgetQty')}</th>
                  <th className="px-2.5 py-2 text-right">{t('budgetUnitPrice')} ({currency})</th>
                  <th className="bg-emerald-50/70 px-3 py-2 text-right text-emerald-950">
                    {t('budgetSubtotal')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {budget.items
                  .filter((it) => it.quantity > 0)
                  .map((item) => (
                    <tr key={item.key} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2">
                        <p className="font-semibold text-slate-800">{item.label}</p>
                        <p className="font-mono-tabular text-[10px] text-slate-500">{item.spec}</p>
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-2.5 py-2 text-right font-bold text-slate-900">
                        {item.quantity} <span className="font-normal text-slate-500">{item.unit}</span>
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        <input
                          type="number"
                          min="0"
                          step={currency === 'COP' ? '500' : '0.25'}
                          aria-label={`Precio unitario ${item.label}`}
                          value={item.unitPrice}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val)) handleEditUnitPrice(item.key, val);
                          }}
                          className="font-mono-tabular w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none print:border-0 print:bg-transparent"
                        />
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap bg-emerald-50/35 px-3 py-2 text-right font-bold text-emerald-950">
                        {formatMoney(item.subtotal)}
                      </td>
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50/90">
                  <td colSpan={3} className="px-3 py-2 text-right text-[11px] font-bold text-slate-600 uppercase">
                    Subtotal Estructura, Siembra y Mano de Obra
                  </td>
                  <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right text-xs font-extrabold text-slate-900">
                    {formatMoney(budget.totalCost)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Sección desplegable: Materiales de Riego por Goteo (Bloque 7) */}
          <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/35 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowIrrigationBomDetails((v) => !v)}
                className="inline-flex items-center gap-2 text-left text-xs font-extrabold text-blue-950"
              >
                <Droplets className="h-4 w-4 text-blue-700" />
                <span>Materiales de Riego por Goteo ({irrigation.hydraulics.statusLabel})</span>
                {showIrrigationBomDetails ? (
                  <ChevronUp className="h-3.5 w-3.5 text-blue-700" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-blue-700" />
                )}
              </button>

              <div className="flex items-center gap-3">
                <span className="font-mono-tabular text-xs font-extrabold text-blue-950">
                  {formatMoney(irrigationBudget.totalCost)}
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-950 print:hidden">
                  <input
                    type="checkbox"
                    checked={includeIrrigationInBudget}
                    onChange={(e) => setIncludeIrrigationInBudget(e.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-700"
                  />
                  <span>Incluir en presupuesto total</span>
                </label>
              </div>
            </div>

            {showIrrigationBomDetails && (
              <div className="mt-2.5 overflow-x-auto rounded-lg border border-blue-200/80 bg-white">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-blue-100 bg-blue-50/60 text-[10px] font-bold tracking-wide text-blue-900 uppercase">
                      <th className="px-3 py-1.5">Insumo de Riego</th>
                      <th className="px-2.5 py-1.5 text-right">Cant.</th>
                      <th className="px-2.5 py-1.5 text-right">Precio Unit. ({currency})</th>
                      <th className="px-3 py-1.5 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {irrigationBudget.items
                      .filter((it) => it.quantity > 0)
                      .map((item) => (
                        <tr key={item.key} className="hover:bg-blue-50/30">
                          <td className="px-3 py-1.5">
                            <p className="font-semibold text-slate-800">{item.label}</p>
                            <p className="font-mono-tabular text-[10px] text-slate-500">{item.spec}</p>
                          </td>
                          <td className="font-mono-tabular whitespace-nowrap px-2.5 py-1.5 text-right font-bold text-slate-900">
                            {item.quantity} <span className="font-normal text-slate-500">{item.unit}</span>
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            <input
                              type="number"
                              min="0"
                              step={currency === 'COP' ? '100' : '0.1'}
                              aria-label={`Precio unitario ${item.label}`}
                              value={item.unitPrice}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                if (Number.isFinite(val)) handleEditIrrigationPrice(item.key, val);
                              }}
                              className="font-mono-tabular w-28 rounded-md border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none print:border-0 print:bg-transparent"
                            />
                          </td>
                          <td className="font-mono-tabular whitespace-nowrap bg-blue-50/35 px-3 py-1.5 text-right font-bold text-blue-950">
                            {formatMoney(item.subtotal)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Total general consolidado */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-emerald-300 bg-emerald-50/80 px-4 py-2.5">
            <span className="text-xs font-extrabold text-emerald-950 uppercase">
              {t('budgetTotal')}{' '}
              {includeIrrigationInBudget ? '(Estructura + Siembra + Riego)' : '(Solo Estructura + Siembra)'}
            </span>
            <span className="font-mono-tabular text-lg font-black text-emerald-950">
              {formatMoney(grandTotalCost)}
            </span>
          </div>

          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs ring-1 ring-slate-200/80">
              <span className="text-slate-500">{t('budgetPerPlant')}</span>{' '}
              <strong className="font-mono-tabular text-slate-900">
                {formatMoney(grandCostPerPlant)}
              </strong>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs ring-1 ring-slate-200/80">
              <span className="text-slate-500">{t('budgetPerM2')}</span>{' '}
              <strong className="font-mono-tabular text-slate-900">
                {formatMoney(grandCostPerM2)}
              </strong>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs ring-1 ring-slate-200/80">
              <span className="text-slate-500">{t('budgetLabor')}</span>{' '}
              <strong className="font-mono-tabular text-slate-900">
                {budget.estimatedLaborDays} jornales
              </strong>
            </div>
          </div>
        </section>

        {/* 2. Plano Imprimible Limpio (Vectorial con numeración y cotas) */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-2xs print:break-inside-avoid print:rounded-none print:border-0 print:p-0 print:shadow-none">
          <div className="mb-3 flex items-center justify-between print:hidden">
            <div>
              <h3 className="text-xs font-extrabold tracking-wider text-slate-700 uppercase">
                Plano Imprimible de Campo (Numeración y Cotas)
              </h3>
              <p className="text-[11px] text-slate-500">
                Vista limpia de alto contraste lista para imprimir en papel/PDF o descargar como SVG.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPlanPreview((v) => !v)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              {showPlanPreview ? 'Ocultar vista previa' : 'Mostrar plano imprimible'}
            </button>
          </div>

          <div className={showPlanPreview ? 'block' : 'hidden print:block'}>
            <PrintablePlanSvg
              ref={printSvgRef}
              vertices={vertices}
              metrics={metrics}
              frame={frame}
              plantingLayout={plantingLayout}
              structure={structure}
            />
          </div>
        </section>

        {/* 3. Tabla Exacta de Replanteo con Triangulación P1 / P2 */}
        <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-2xs print:break-before-page print:rounded-none print:border-0 print:p-0 print:shadow-none">
          <div className="mb-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h3 className="text-xs font-extrabold tracking-wider text-slate-700 uppercase">
                {t('stakingTableHeader')} ({filteredRows.length})
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Usa dos piolas o decámetros amarrados a <strong>P1 (Foto 2)</strong> y{' '}
                <strong>P2 (Foto 1)</strong> con las columnas{' '}
                <strong>Dist. P1</strong> y <strong>Dist. P2</strong> para clavar cada estaca al
                centímetro sin error de GPS.
              </p>
            </div>

            {(progressCounts.marked > 0 || progressCounts.done > 0) && (
              <span className="font-mono-tabular self-start rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-900 sm:self-auto print:hidden">
                Avance obra: {progressCounts.done} listos · {progressCounts.marked} trazados /{' '}
                {filteredRows.length}
              </span>
            )}
          </div>

          {/* Filtros y búsqueda (ocultos al imprimir) */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: `${t('filterAll')} (${staking.rows.length})` },
                  { id: 'posts', label: `${t('filterPosts')} (${staking.postCount})` },
                  { id: 'plants', label: `${t('filterPlants')} (${staking.plantCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                    filter === tab.id
                      ? 'bg-white text-emerald-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar P-01, M-12, cabecera..."
                  className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-2.5 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
                />
              </div>

              <select
                aria-label="Ordenar tabla de replanteo"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="id">Orden: ID (P-01, M-01)</option>
                <option value="avance">Orden: Avance P1→P2</option>
                <option value="entrada">Orden: Entrada 90°</option>
                <option value="distP1">Orden: Cercanía a P1</option>
              </select>
            </div>
          </div>

          {/* Tabla responsiva optimizada para celular e impresión */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 print:overflow-visible print:rounded-none">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/90 text-[10.5px] font-bold tracking-wide text-slate-600 uppercase">
                  <th className="w-24 px-2 py-2.5 text-center">Avance</th>
                  <th className="px-2.5 py-2.5">ID</th>
                  <th className="px-2.5 py-2.5">Tipo / Detalle</th>
                  <th className="px-2.5 py-2.5 text-right">Avance P1→P2</th>
                  <th className="px-2.5 py-2.5 text-right">Entrada 90°</th>
                  <th className="bg-emerald-50/70 px-2.5 py-2.5 text-right text-emerald-900">
                    Dist. desde P1
                  </th>
                  <th className="bg-emerald-50/70 px-2.5 py-2.5 text-right text-emerald-900">
                    Dist. desde P2
                  </th>
                  <th className="px-2.5 py-2.5 text-right">GPS (Lat, Lng)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => {
                  const status = getFieldWorkStatus(fieldProgress, row.id);
                  const isDone = status === 'done';
                  const isMarked = status === 'marked';
                  const isPost = row.category === 'post';
                  return (
                    <tr
                      key={`${row.category}-${row.id}`}
                      onClick={() => handleCycleStatus(row.id)}
                      className={`cursor-pointer transition hover:bg-slate-50 ${
                        isDone ? 'bg-emerald-50/40 opacity-70' : isMarked ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <td className="px-2 py-2 text-center">
                        <span
                          title="Clic para alternar Pendiente → Trazado → Listo (sincronizado con Cámara AR)"
                          className="inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-[10px] font-medium print:hidden"
                          style={
                            isDone
                              ? {
                                  borderColor: 'var(--accent-primary)',
                                  backgroundColor: 'var(--accent-primary-tint)',
                                  color: 'var(--accent-primary)',
                                }
                              : isMarked
                                ? {
                                    borderColor: 'var(--accent-earth)',
                                    backgroundColor: 'var(--accent-earth-tint)',
                                    color: 'var(--accent-earth)',
                                  }
                                : {
                                    borderColor: 'var(--border-hairline)',
                                    backgroundColor: 'var(--bg-subtle)',
                                    color: 'var(--text-secondary)',
                                  }
                          }
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{
                              backgroundColor: isDone
                                ? 'var(--accent-primary)'
                                : isMarked
                                  ? 'var(--accent-earth)'
                                  : 'var(--text-muted)',
                            }}
                          />
                          {FIELD_STATUS_META[status].shortLabel}
                        </span>
                        <span className="hidden h-3 w-3 border border-black print:inline-block" />
                      </td>

                      <td className="px-2.5 py-2">
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 font-mono-tabular text-[11px] font-bold ${
                            row.hasAlert
                              ? 'bg-red-100 text-red-800'
                              : isPost
                                ? 'bg-amber-100 text-amber-950'
                                : row.id.startsWith('G-')
                                  ? 'bg-purple-100 text-purple-900'
                                  : 'bg-green-100 text-green-900'
                          }`}
                        >
                          {row.id}
                        </span>
                      </td>

                      <td className="px-2.5 py-2">
                        <p className="font-semibold text-slate-800">{row.typeLabel}</p>
                        <p className="font-mono-tabular text-[10px] text-slate-500">{row.detail}</p>
                      </td>

                      <td className="font-mono-tabular px-2.5 py-2 text-right font-semibold text-slate-900">
                        {row.avanceBaselineM.toFixed(2)} m
                      </td>

                      <td className="font-mono-tabular px-2.5 py-2 text-right font-semibold text-slate-900">
                        {row.entradaPerpM.toFixed(2)} m
                      </td>

                      <td className="font-mono-tabular bg-emerald-50/35 px-2.5 py-2 text-right font-bold text-emerald-950">
                        {row.distFromP1M.toFixed(2)} m
                      </td>

                      <td className="font-mono-tabular bg-emerald-50/35 px-2.5 py-2 text-right font-bold text-emerald-950">
                        {row.distFromP2M.toFixed(2)} m
                      </td>

                      <td className="font-mono-tabular whitespace-nowrap px-2.5 py-2 text-right text-[10.5px] text-slate-600">
                        {row.gps.lat.toFixed(7)}, {row.gps.lng.toFixed(7)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

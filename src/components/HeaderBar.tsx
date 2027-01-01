import type { ReactNode } from 'react';
import {
  Box,
  Camera,
  CircleDot,
  ClipboardList,
  Columns2,
  Compass,
  Construction,
  Download,
  FolderKanban,
  Globe,
  Grid,
  KeyRound,
  Map,
  Pentagon,
  RotateCcw,
  Smartphone,
  Sparkles,
  Sprout,
  WifiOff,
} from 'lucide-react';
import { useI18n } from '../i18n';

export type SnapStepM = 0 | 0.1 | 0.5 | 1;
export type ViewMode = '2d' | 'split' | '3d' | 'staking' | 'ar';

interface HeaderBarProps {
  plotName: string;
  vertexCount: number;
  isSotaraExample: boolean;
  savedPlotsCount: number;
  isOffline: boolean;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onOpenPlotManager: () => void;
  onOpenApiKeys: () => void;
  onOpenDefineTerrain: () => void;
  radarSlot?: ReactNode;
  climateSlot?: ReactNode;
  engineeringSlot?: ReactNode;
  financeSlot?: ReactNode;
  onLoadSotaraExample: () => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  showDiagonals: boolean;
  onToggleDiagonals: () => void;
  showGpsReference: boolean;
  onToggleGpsReference: () => void;
  showPlants: boolean;
  onTogglePlants: () => void;
  showCanopies: boolean;
  onToggleCanopies: () => void;
  showStructure: boolean;
  onToggleStructure: () => void;
  snapStepM: SnapStepM;
  onChangeSnapStep: (step: SnapStepM) => void;
  onResetAll: () => void;
  onExportJson: () => void;
}

export function HeaderBar({
  plotName,
  vertexCount,
  isSotaraExample,
  savedPlotsCount,
  isOffline,
  canInstallPwa,
  onInstallPwa,
  onOpenPlotManager,
  onOpenApiKeys,
  onOpenDefineTerrain,
  radarSlot,
  climateSlot,
  engineeringSlot,
  financeSlot,
  onLoadSotaraExample,
  viewMode,
  onChangeViewMode,
  showGrid,
  onToggleGrid,
  showPlants,
  onTogglePlants,
  showCanopies,
  onToggleCanopies,
  showStructure,
  onToggleStructure,
  showGpsReference,
  onToggleGpsReference,
  onResetAll,
  onExportJson,
}: HeaderBarProps) {
  const { lang, setLang, t } = useI18n();
  const show2dToggles = viewMode === '2d' || viewMode === 'split';

  return (
    <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white px-4 py-2 shadow-2xs print:hidden">
      {/* Identidad del proyecto */}
      <div className="flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-700 text-white shadow-xs">
          <Compass className="h-5 w-5" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              {t('appTitle')}
            </h1>
            <span className="hidden rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200 sm:inline">
              {vertexCount} {t('verticesLabel')} · Turf.js
            </span>
            {isOffline && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-bold text-amber-900 ring-1 ring-amber-300">
                <WifiOff className="h-3 w-3" />
                <span>{t('offlineMode')}</span>
              </span>
            )}
          </div>
          <p className="max-w-[260px] truncate text-xs text-slate-500">{plotName}</p>
        </div>
      </div>

      {/* Selector de vista: Plano 2D | 2D + 3D | Vista 3D | Replanteo y Materiales */}
      <div className="flex flex-wrap items-center rounded-xl bg-slate-100 p-1 ring-1 ring-slate-200/80">
        {(
          [
            { id: '2d', label: t('view2d'), icon: Map },
            { id: 'split', label: t('viewSplit'), icon: Columns2 },
            { id: '3d', label: t('view3d'), icon: Box },
            { id: 'staking', label: t('viewStaking'), icon: ClipboardList },
            { id: 'ar', label: t('viewAr'), icon: Camera },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = viewMode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChangeViewMode(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                active
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Capas del lienzo y acciones */}
      <div className="flex flex-wrap items-center gap-1.5">
        {show2dToggles && (
          <>
            <button
              type="button"
              onClick={onToggleStructure}
              title="Mostrar/ocultar postes, tensores y cables en 2D"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                showStructure
                  ? 'border-amber-300 bg-amber-50 text-amber-950'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Construction className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Estructura</span>
            </button>

            <button
              type="button"
              onClick={onTogglePlants}
              title="Mostrar/ocultar plantas numeradas en 2D"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                showPlants
                  ? 'border-green-300 bg-green-50 text-green-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Sprout className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Plantas</span>
            </button>

            <button
              type="button"
              onClick={onToggleCanopies}
              disabled={!showPlants}
              title="Mostrar/ocultar radios de copa adulta en 2D"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition disabled:opacity-45 ${
                showPlants && showCanopies
                  ? 'border-green-300 bg-green-50 text-green-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <CircleDot className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleGrid}
              title="Mostrar/ocultar cuadrícula de 1 metro"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                showGrid
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleGpsReference}
              title="Mostrar referencia GPS original"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                showGpsReference
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <span className="h-2.5 w-2.5 rounded-full border border-dashed border-current" />
            </button>

            <div className="h-5 w-px bg-slate-200" />
          </>
        )}

        {radarSlot}
        {climateSlot}
        {engineeringSlot}
        {financeSlot}

        <button
          type="button"
          onClick={onOpenPlotManager}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-950 transition hover:bg-emerald-100"
        >
          <FolderKanban className="h-3.5 w-3.5 text-emerald-700" />
          <span>{t('myPlots')}</span>
          <span className="font-mono-tabular rounded-full bg-emerald-700 px-1.5 py-0.2 text-[10px] font-bold text-white">
            {savedPlotsCount}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenDefineTerrain}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-teal-800"
        >
          <Pentagon className="h-3.5 w-3.5" />
          <span>{t('defineTerrain')}</span>
        </button>

        {!isSotaraExample && (
          <button
            type="button"
            onClick={onLoadSotaraExample}
            title="Cargar lote piloto de ejemplo en Sotará, Cauca"
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">{t('sotaraExample')}</span>
          </button>
        )}

        {canInstallPwa && (
          <button
            type="button"
            onClick={onInstallPwa}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-slate-800"
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span>{t('installApp')}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenApiKeys}
          title="Configurar API Keys gratuitas ($0) para MapTiler y OpenTopography"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          <KeyRound className="h-3.5 w-3.5 text-amber-600" />
          <span className="hidden 2xl:inline">API Keys ($0)</span>
        </button>

        <button
          type="button"
          onClick={onExportJson}
          title="Guardar toda la configuración en archivo JSON local"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">JSON</span>
        </button>

        <button
          type="button"
          onClick={onResetAll}
          title="Restaurar diseño inicial"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{t('reset')}</span>
        </button>

        {/* Selector de idioma ES / EN */}
        <div
          className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-extrabold"
          role="group"
          aria-label="Language switcher"
        >
          <Globe className="mx-1 h-3 w-3 text-slate-500" />
          {(['es', 'en'] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setLang(code)}
              className={`rounded-md px-1.5 py-0.5 uppercase transition ${
                lang === code
                  ? 'bg-emerald-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}

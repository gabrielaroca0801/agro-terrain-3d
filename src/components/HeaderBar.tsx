import { CircleDot, Compass, Download, Grid, Layers, RotateCcw, Sprout } from 'lucide-react';
import { SOTARA_PLOT_METADATA } from '../geo';

export type SnapStepM = 0 | 0.1 | 0.5 | 1;

interface HeaderBarProps {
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
  snapStepM: SnapStepM;
  onChangeSnapStep: (step: SnapStepM) => void;
  onResetAll: () => void;
  onExportJson: () => void;
}

export function HeaderBar({
  showGrid,
  onToggleGrid,
  showDiagonals,
  onToggleDiagonals,
  showGpsReference,
  onToggleGpsReference,
  showPlants,
  onTogglePlants,
  showCanopies,
  onToggleCanopies,
  snapStepM,
  onChangeSnapStep,
  onResetAll,
  onExportJson,
}: HeaderBarProps) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
      {/* Identidad del proyecto */}
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-700 text-white shadow-xs">
          <Compass className="h-5 w-5" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              Agro Terrain 3D
            </h1>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
              Paso 2 · Geo 2D + Siembra
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {SOTARA_PLOT_METADATA.crop} · {SOTARA_PLOT_METADATA.municipality}
          </p>
        </div>
      </div>

      {/* Herramientas del lienzo 2D */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <div className="hidden items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs xl:flex">
          <span className="px-2 font-medium text-slate-500">Snap vértices:</span>
          {([0, 0.1, 0.5, 1] as const).map((step) => (
            <button
              key={step}
              type="button"
              onClick={() => onChangeSnapStep(step)}
              className={`rounded-md px-2 py-1 font-mono-tabular text-[11px] font-medium transition ${
                snapStepM === step
                  ? 'bg-white text-emerald-800 shadow-2xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {step === 0 ? 'Libre' : `${step.toFixed(step === 1 ? 0 : 1)}m`}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onTogglePlants}
          title="Mostrar/ocultar plantas numeradas"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            showPlants
              ? 'border-green-300 bg-green-50 text-green-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Sprout className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Plantas</span>
        </button>

        <button
          type="button"
          onClick={onToggleCanopies}
          disabled={!showPlants}
          title="Mostrar/ocultar radios de copa adulta"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-45 ${
            showPlants && showCanopies
              ? 'border-green-300 bg-green-50 text-green-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <CircleDot className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Copas</span>
        </button>

        <button
          type="button"
          onClick={onToggleGrid}
          title="Mostrar/ocultar cuadrícula de 1 metro"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            showGrid
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Grid className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Grilla 1m</span>
        </button>

        <button
          type="button"
          onClick={onToggleDiagonals}
          title="Mostrar/ocultar diagonales de triangulación"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            showDiagonals
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Diagonales</span>
        </button>

        <button
          type="button"
          onClick={onToggleGpsReference}
          title="Mostrar polígono GPS sin ajuste como referencia"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
            showGpsReference
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span className="h-2 w-2 rounded-full border border-dashed border-current" />
          <span className="hidden lg:inline">Ref. GPS</span>
        </button>

        <div className="h-5 w-px bg-slate-200" />

        <button
          type="button"
          onClick={onExportJson}
          title="Exportar lote y puntos de siembra en JSON"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Exportar</span>
        </button>

        <button
          type="button"
          onClick={onResetAll}
          title="Restaurar coordenadas GPS originales de Sotará y distribución"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Reiniciar</span>
        </button>
      </div>
    </header>
  );
}

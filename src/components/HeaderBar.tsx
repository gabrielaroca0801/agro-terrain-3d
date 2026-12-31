import {
  Box,
  CircleDot,
  ClipboardList,
  Columns2,
  Compass,
  Construction,
  Download,
  Grid,
  Map,
  RotateCcw,
  Sprout,
} from 'lucide-react';
import { SOTARA_PLOT_METADATA } from '../geo';

export type SnapStepM = 0 | 0.1 | 0.5 | 1;
export type ViewMode = '2d' | 'split' | '3d' | 'staking';

interface HeaderBarProps {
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
              Agro Terrain 3D
            </h1>
            <span className="hidden rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200 sm:inline">
              Sotará · Emparrado 2D/3D
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {SOTARA_PLOT_METADATA.crop} · {SOTARA_PLOT_METADATA.municipality}
          </p>
        </div>
      </div>

      {/* Selector de vista: Plano 2D | 2D + 3D | Vista 3D | Replanteo y Materiales */}
      <div className="flex flex-wrap items-center rounded-xl bg-slate-100 p-1 ring-1 ring-slate-200/80">
        {(
          [
            { id: '2d', label: 'Plano 2D', icon: Map },
            { id: 'split', label: '2D + 3D', icon: Columns2 },
            { id: '3d', label: 'Vista 3D', icon: Box },
            { id: 'staking', label: 'Replanteo y Materiales', icon: ClipboardList },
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

        <button
          type="button"
          onClick={onExportJson}
          title="Guardar toda la configuración en archivo JSON local"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden md:inline">JSON</span>
        </button>

        <button
          type="button"
          onClick={onResetAll}
          title="Restaurar diseño inicial"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Reiniciar</span>
        </button>
      </div>
    </header>
  );
}

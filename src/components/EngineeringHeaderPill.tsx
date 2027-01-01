import { Droplets, Wrench } from 'lucide-react';
import type { IrrigationDesignResult } from '../irrigation';
import type { StructuralEngineeringReport } from '../structure';

interface EngineeringHeaderPillProps {
  irrigation: IrrigationDesignResult;
  engineering: StructuralEngineeringReport;
  showIrrigationNetwork: boolean;
  onClick: () => void;
}

/**
 * Pastilla resumen en la barra superior para abrir el panel "Riego e Ingeniería" (Bloque 7).
 */
export function EngineeringHeaderPill({
  irrigation,
  engineering,
  showIrrigationNetwork,
  onClick,
}: EngineeringHeaderPillProps) {
  const hyd = irrigation.hydraulics;
  const hasStructCrit = engineering.hasOverheadStructure && engineering.overallStatus === 'critical';

  const dotClass =
    hasStructCrit || hyd.status === 'pump_required'
      ? 'bg-amber-500'
      : hyd.status === 'raise_tank'
        ? 'bg-sky-500'
        : 'bg-emerald-500';

  const pillTone =
    showIrrigationNetwork
      ? 'border-blue-500 bg-blue-600 text-white hover:bg-blue-700'
      : hasStructCrit
        ? 'border-red-300 bg-red-50 text-red-950 hover:bg-red-100'
        : 'border-cyan-200 bg-cyan-50/90 text-cyan-950 hover:bg-cyan-100';

  const hydShort =
    hyd.status === 'gravity_ok'
      ? `${hyd.criticalPressureMca.toFixed(1)} mca ✓`
      : hyd.status === 'raise_tank'
        ? `+${hyd.recommendedExtraTankHeightM.toFixed(1)}m tanq.`
        : `Bomba ${hyd.recommendedPumpHp}HP`;

  const polesShort = engineering.hasOverheadStructure
    ? ` · ${engineering.cuttingStock.totalCommercialPoles} varas`
    : '';

  return (
    <button
      type="button"
      onClick={onClick}
      title="Abrir Diseñador de Riego por Goteo e Ingeniería Estructural / Corte de Varas (Bloque 7)"
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${pillTone}`}
    >
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${showIrrigationNetwork ? 'bg-white' : dotClass}`}
      />
      <Droplets className="h-3.5 w-3.5 shrink-0" />
      <span className="font-mono-tabular max-w-[240px] truncate">
        Riego · {hydShort}
        {polesShort}
      </span>
      <Wrench className="hidden h-3 w-3 shrink-0 opacity-75 xl:inline" />
    </button>
  );
}

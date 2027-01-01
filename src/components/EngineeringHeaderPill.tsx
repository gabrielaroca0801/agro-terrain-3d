import { Droplets } from 'lucide-react';
import type { IrrigationDesignResult } from '../irrigation';
import type { StructuralEngineeringReport } from '../structure';

interface EngineeringHeaderPillProps {
  irrigation: IrrigationDesignResult;
  engineering: StructuralEngineeringReport;
  showIrrigationNetwork: boolean;
  onClick: () => void;
}

/**
 * Control compacto de Riego por Goteo e Ingeniería Estructural en la barra superior.
 */
export function EngineeringHeaderPill({
  irrigation,
  engineering,
  showIrrigationNetwork,
  onClick,
}: EngineeringHeaderPillProps) {
  const hyd = irrigation.hydraulics;
  const hasStructCrit = engineering.hasOverheadStructure && engineering.overallStatus === 'critical';

  const dotColor = hasStructCrit
    ? 'var(--accent-danger)'
    : hyd.status === 'pump_required' || hyd.status === 'raise_tank'
      ? 'var(--accent-earth)'
      : 'var(--accent-water)';

  const hydShort =
    hyd.status === 'gravity_ok'
      ? `${hyd.criticalPressureMca.toFixed(1)} mca`
      : hyd.status === 'raise_tank'
        ? `+${hyd.recommendedExtraTankHeightM.toFixed(1)}m`
        : `${hyd.recommendedPumpHp} HP`;

  const polesShort = engineering.hasOverheadStructure
    ? ` · ${engineering.cuttingStock.totalCommercialPoles}v`
    : '';

  return (
    <button
      type="button"
      onClick={onClick}
      title={`Riego e Ingeniería (${hydShort}${polesShort}) — Abrir panel hidráulico y estructural`}
      className="ui-btn-touch inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition"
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
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
      <Droplets size={15} strokeWidth={1.65} className="shrink-0 opacity-85" />
      <span className="hidden xl:inline">Riego</span>
      <span className="font-data hidden text-[11px] opacity-80 2xl:inline">
        {hydShort}
        {polesShort}
      </span>
    </button>
  );
}

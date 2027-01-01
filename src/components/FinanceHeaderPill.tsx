import { TrendingUp } from 'lucide-react';
import type { CashFlowReport } from '../economics';

interface FinanceHeaderPillProps {
  report: CashFlowReport;
  onClick: () => void;
}

/**
 * Pastilla resumen en la barra superior para abrir "Crecimiento, Finanzas y Calendario" (Bloque 8).
 */
export function FinanceHeaderPill({ report, onClick }: FinanceHeaderPillProps) {
  const { breakEvenMonth, roi24mPercent } = report.kpis;
  const isPositive = roi24mPercent > 0;

  const toneClass =
    breakEvenMonth !== null && roi24mPercent >= 25
      ? 'border-emerald-300 bg-emerald-50 text-emerald-950 hover:bg-emerald-100'
      : breakEvenMonth !== null
        ? 'border-teal-300 bg-teal-50 text-teal-950 hover:bg-teal-100'
        : 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100';

  const shortBe = breakEvenMonth !== null ? `M${breakEvenMonth}` : '>24m';
  const roiStr = `${isPositive ? '+' : ''}${roi24mPercent.toFixed(0)}%`;

  return (
    <button
      type="button"
      onClick={onClick}
      title="Abrir Flujo de Caja (ROI 24m), Simulador de Crecimiento y Calendario Agronómico (.ics)"
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${toneClass}`}
    >
      <TrendingUp className="h-3.5 w-3.5 shrink-0" />
      <span className="font-mono-tabular whitespace-nowrap">
        ROI {roiStr} · Eq. {shortBe}
      </span>
    </button>
  );
}

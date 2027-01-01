import { TrendingUp } from 'lucide-react';
import type { CashFlowReport } from '../economics';

interface FinanceHeaderPillProps {
  report: CashFlowReport;
  onClick: () => void;
}

/**
 * Indicador compacto de ROI / Punto de equilibrio (reutilizable en menús o barra).
 */
export function FinanceHeaderPill({ report, onClick }: FinanceHeaderPillProps) {
  const { breakEvenMonth, roi24mPercent } = report.kpis;
  const isPositive = roi24mPercent > 0;

  const dotColor =
    breakEvenMonth !== null && roi24mPercent >= 25
      ? 'var(--accent-primary)'
      : breakEvenMonth !== null
        ? 'var(--accent-water)'
        : 'var(--accent-earth)';

  const shortBe = breakEvenMonth !== null ? `M${breakEvenMonth}` : '>24m';
  const roiStr = `${isPositive ? '+' : ''}${roi24mPercent.toFixed(0)}%`;

  return (
    <button
      type="button"
      onClick={onClick}
      title="Abrir Flujo de Caja (ROI 24m), Simulador de Crecimiento y Calendario Agronómico (.ics)"
      className="ui-btn-touch inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
      <TrendingUp size={15} strokeWidth={1.65} className="shrink-0 text-[var(--text-secondary)]" />
      <span className="font-data whitespace-nowrap text-[11px]">
        ROI {roiStr} · {shortBe}
      </span>
    </button>
  );
}

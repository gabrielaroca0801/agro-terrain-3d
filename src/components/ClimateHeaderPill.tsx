import { CloudSun, Loader2, WifiOff } from 'lucide-react';
import type { ClimateAnalysisData, PlotSuitabilityReport } from '../geo';

interface ClimateHeaderPillProps {
  climate: ClimateAnalysisData | null;
  climateLoading: boolean;
  suitability: PlotSuitabilityReport;
  atRiskPlantsCount: number;
  onClick: () => void;
}

/**
 * Control compacto de Hidrología y Clima en la barra superior.
 * Estética neutra 90/8/2 con indicador de estado de 6px y tipografía .font-data.
 */
export function ClimateHeaderPill({
  climate,
  climateLoading,
  suitability,
  atRiskPlantsCount,
  onClick,
}: ClimateHeaderPillProps) {
  const active = suitability.activeEvaluation;
  const hist = climate?.historical ?? null;
  const isOfflineOnly = climate?.status === 'offline' && !hist;

  const dotColor = isOfflineOnly
    ? 'var(--text-muted)'
    : active.level === 'optimal'
      ? 'var(--accent-primary)'
      : active.level === 'manageable'
        ? 'var(--accent-earth)'
        : 'var(--accent-danger)';

  const fullTitle = (() => {
    if (climateLoading && !climate) return 'Clima · Consultando...';
    if (isOfflineOnly) {
      const altPart =
        suitability.altitudeMsnm !== null
          ? ` · ${suitability.altitudeMsnm.toLocaleString('es-CO')} m`
          : '';
      return `Clima${altPart} · Sin conexión`;
    }
    const parts: string[] = ['Clima'];
    if (suitability.altitudeMsnm !== null) {
      parts.push(`${suitability.altitudeMsnm.toLocaleString('es-CO')}m`);
    }
    if (hist) {
      parts.push(`${hist.annualAvgTempC.toFixed(1)}°C`);
      parts.push(`${hist.annualPrecipMm.toLocaleString('es-CO')}mm`);
    }
    parts.push(`${active.shortName} (${active.levelLabel})`);
    return parts.join(' · ');
  })();

  const compactMetric = (() => {
    if (climateLoading && !climate) return '...';
    if (isOfflineOnly) return 'Offline';
    if (hist && suitability.altitudeMsnm !== null) {
      return `${suitability.altitudeMsnm}m · ${hist.annualAvgTempC.toFixed(0)}°C`;
    }
    if (suitability.altitudeMsnm !== null) return `${suitability.altitudeMsnm}m`;
    return active.levelLabel;
  })();

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${fullTitle} — Abrir Hidrología y Clima`}
      className="ui-btn-touch inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
    >
      {climateLoading && !climate ? (
        <Loader2 size={14} strokeWidth={1.65} className="shrink-0 animate-spin text-[var(--text-secondary)]" />
      ) : isOfflineOnly ? (
        <WifiOff size={14} strokeWidth={1.65} className="shrink-0 text-[var(--text-muted)]" />
      ) : (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
        />
      )}
      <CloudSun size={15} strokeWidth={1.65} className="shrink-0 text-[var(--text-secondary)]" />
      <span className="hidden xl:inline">Clima</span>
      <span className="font-data hidden text-[11px] text-[var(--text-secondary)] 2xl:inline">
        {compactMetric}
      </span>
      {atRiskPlantsCount > 0 && (
        <span
          title={`${atRiskPlantsCount} plantas en zona de encharcamiento o cauce`}
          className="font-data rounded px-1 py-0.2 text-[10px] font-semibold"
          style={{
            backgroundColor: 'var(--accent-danger-tint)',
            color: 'var(--accent-danger)',
          }}
        >
          {atRiskPlantsCount}
        </span>
      )}
    </button>
  );
}

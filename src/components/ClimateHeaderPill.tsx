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
 * Pastilla resumen en la barra superior (junto al Radar):
 * Ej.: ● Clima · 2.256m · 16.4°C · 1.850mm · Granadilla Óptimo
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

  const dotClass =
    isOfflineOnly
      ? 'bg-slate-400'
      : active.level === 'optimal'
        ? 'bg-emerald-500'
        : active.level === 'manageable'
          ? 'bg-amber-500'
          : 'bg-red-500';

  const pillToneClass =
    isOfflineOnly
      ? 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
      : active.level === 'optimal'
        ? 'border-emerald-200 bg-emerald-50/90 text-emerald-950 hover:bg-emerald-100'
        : active.level === 'manageable'
          ? 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100'
          : 'border-red-300 bg-red-50 text-red-950 hover:bg-red-100';

  const buildLabel = (): string => {
    if (climateLoading && !climate) {
      return 'Clima · Consultando...';
    }
    if (isOfflineOnly) {
      const altPart =
        suitability.altitudeMsnm !== null
          ? ` · ${suitability.altitudeMsnm.toLocaleString('es-CO')}m`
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
    parts.push(`${active.shortName} ${active.levelLabel}`);
    return parts.join(' · ');
  };

  return (
    <button
      type="button"
      onClick={onClick}
      title="Abrir panel de Hidrología, Curvas de Nivel, Clima Histórico y Aptitud Agronómica"
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${pillToneClass}`}
    >
      {climateLoading && !climate ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
      ) : isOfflineOnly ? (
        <WifiOff className="h-3.5 w-3.5 shrink-0 text-slate-500" />
      ) : (
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
      )}
      <CloudSun className="h-3.5 w-3.5 shrink-0 opacity-80" />
      <span className="font-mono-tabular max-w-[280px] truncate sm:max-w-[370px]">
        {buildLabel()}
      </span>
      {atRiskPlantsCount > 0 && (
        <span
          title={`${atRiskPlantsCount} plantas en zona de encharcamiento o cauce`}
          className="rounded-full bg-red-600 px-1.5 py-0.2 font-mono-tabular text-[9.5px] font-extrabold text-white"
        >
          {atRiskPlantsCount}
        </span>
      )}
    </button>
  );
}

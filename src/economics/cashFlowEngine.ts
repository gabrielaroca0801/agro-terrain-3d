/**
 * Motor Financiero, Flujo de Caja (Mes 0 a 24) y Punto de Equilibrio / ROI Agrícola (Bloque 8).
 * Conectado automáticamente al CAPEX real del BOM + Riego (COP / USD).
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import { evaluateCropGrowthAtMonth, type GrowthCropId } from '../agronomy';
import type { CurrencyCode } from '../structure';

export type FinancialScenarioId = 'conservative' | 'base' | 'optimistic';

export const FINANCIAL_SCENARIO_META: Record<
  FinancialScenarioId,
  { label: string; shortLabel: string; revenueMultiplier: number }
> = {
  conservative: {
    label: 'Conservador (-20% ingreso)',
    shortLabel: 'Conservador (-20%)',
    revenueMultiplier: 0.8,
  },
  base: {
    label: 'Escenario Base',
    shortLabel: 'Base',
    revenueMultiplier: 1.0,
  },
  optimistic: {
    label: 'Optimista (+15% ingreso)',
    shortLabel: 'Optimista (+15%)',
    revenueMultiplier: 1.15,
  },
};

export interface CropFinancialPreset {
  cropId: GrowthCropId;
  /** Rendimiento anual esperado por planta en año pico (kg / planta / año) */
  peakYieldKgPerPlantYear: number;
  farmGatePriceCopPerKg: number;
  farmGatePriceUsdPerKg: number;
  monthlyOpexCopPerPlant: number;
  monthlyOpexUsdPerPlant: number;
}

export const CROP_FINANCIAL_PRESETS: Record<GrowthCropId, CropFinancialPreset> = {
  maracuya: {
    cropId: 'maracuya',
    peakYieldKgPerPlantYear: 18,
    farmGatePriceCopPerKg: 3400,
    farmGatePriceUsdPerKg: 0.85,
    monthlyOpexCopPerPlant: 1200,
    monthlyOpexUsdPerPlant: 0.3,
  },
  granadilla: {
    cropId: 'granadilla',
    peakYieldKgPerPlantYear: 22,
    farmGatePriceCopPerKg: 4500,
    farmGatePriceUsdPerKg: 1.1,
    monthlyOpexCopPerPlant: 1350,
    monthlyOpexUsdPerPlant: 0.34,
  },
  aji_pique: {
    cropId: 'aji_pique',
    peakYieldKgPerPlantYear: 2.5,
    farmGatePriceCopPerKg: 6500,
    farmGatePriceUsdPerKg: 1.6,
    monthlyOpexCopPerPlant: 350,
    monthlyOpexUsdPerPlant: 0.09,
  },
  mora_uchuva: {
    cropId: 'mora_uchuva',
    peakYieldKgPerPlantYear: 8,
    farmGatePriceCopPerKg: 4600,
    farmGatePriceUsdPerKg: 1.12,
    monthlyOpexCopPerPlant: 780,
    monthlyOpexUsdPerPlant: 0.19,
  },
  cafe: {
    cropId: 'cafe',
    peakYieldKgPerPlantYear: 1.8,
    farmGatePriceCopPerKg: 14500,
    farmGatePriceUsdPerKg: 3.55,
    monthlyOpexCopPerPlant: 420,
    monthlyOpexUsdPerPlant: 0.1,
  },
  aguacate: {
    cropId: 'aguacate',
    peakYieldKgPerPlantYear: 35,
    farmGatePriceCopPerKg: 5800,
    farmGatePriceUsdPerKg: 1.42,
    monthlyOpexCopPerPlant: 2200,
    monthlyOpexUsdPerPlant: 0.54,
  },
  citricos: {
    cropId: 'citricos',
    peakYieldKgPerPlantYear: 28,
    farmGatePriceCopPerKg: 2800,
    farmGatePriceUsdPerKg: 0.68,
    monthlyOpexCopPerPlant: 1400,
    monthlyOpexUsdPerPlant: 0.34,
  },
};

export interface CashFlowConfig {
  currency: CurrencyCode;
  scenario: FinancialScenarioId;
  peakYieldKgPerPlantYear: number;
  farmGatePricePerKg: number;
  /** Costo operativo mensual por planta (fertilización, fitosanidad, podas, cosecha y mantenimiento) */
  monthlyOpexPerPlant: number;
  /** Porcentaje de merma / contingencia sobre cosecha (por defecto 10%) */
  wastePercent: number;
  /** Incluir el presupuesto de riego por goteo dentro del CAPEX inicial */
  includeIrrigationInCapex: boolean;
}

export function createDefaultCashFlowConfig(
  cropId: GrowthCropId,
  currency: CurrencyCode = 'COP',
): CashFlowConfig {
  const preset = CROP_FINANCIAL_PRESETS[cropId] ?? CROP_FINANCIAL_PRESETS.maracuya;
  return {
    currency,
    scenario: 'base',
    peakYieldKgPerPlantYear: preset.peakYieldKgPerPlantYear,
    farmGatePricePerKg:
      currency === 'COP' ? preset.farmGatePriceCopPerKg : preset.farmGatePriceUsdPerKg,
    monthlyOpexPerPlant:
      currency === 'COP' ? preset.monthlyOpexCopPerPlant : preset.monthlyOpexUsdPerPlant,
    wastePercent: 10,
    includeIrrigationInCapex: true,
  };
}

export interface MonthlyCashFlowRow {
  month: number;
  stageName: string;
  capex: number;
  opex: number;
  harvestKg: number;
  grossRevenue: number;
  netCashFlow: number;
  cumulativeCashFlow: number;
}

export interface CashFlowReport {
  cropId: GrowthCropId;
  currency: CurrencyCode;
  scenario: FinancialScenarioId;
  months: MonthlyCashFlowRow[];
  kpis: {
    initialCapex: number;
    totalOpex24m: number;
    totalProductionKg: number;
    totalGrossRevenue24m: number;
    netProfit24m: number;
    breakEvenMonth: number | null;
    breakEvenLabel: string;
    roi24mPercent: number;
    productionCostPerKg: number | null;
  };
}

/**
 * Calcula la proyección financiera mensual del Mes 0 al Mes 24 y sus KPIs de retorno (ROI).
 */
export function computeCashFlowProjection(params: {
  cropId: GrowthCropId;
  activePlantsCount: number;
  initialCapex: number;
  config: CashFlowConfig;
  climateDelayPercent?: number;
}): CashFlowReport {
  const { cropId, activePlantsCount, initialCapex, config, climateDelayPercent = 0 } = params;
  const safeCapex = Math.max(0, Number(initialCapex.toFixed(2)));
  const revenueMult = FINANCIAL_SCENARIO_META[config.scenario].revenueMultiplier;
  const yieldRetention = Math.max(0, Math.min(1, 1 - config.wastePercent / 100));

  const months: MonthlyCashFlowRow[] = [];
  let cumulative = -safeCapex;

  // Mes 0: Inversión inicial (CAPEX del BOM + Riego)
  const m0Growth = evaluateCropGrowthAtMonth(cropId, 0, climateDelayPercent);
  months.push({
    month: 0,
    stageName: m0Growth.stageName,
    capex: safeCapex,
    opex: 0,
    harvestKg: 0,
    grossRevenue: 0,
    netCashFlow: -safeCapex,
    cumulativeCashFlow: Number(cumulative.toFixed(2)),
  });

  let totalOpex = 0;
  let totalProductionKg = 0;
  let totalGrossRevenue = 0;
  let breakEvenMonth: number | null = safeCapex === 0 ? 0 : null;

  for (let m = 1; m <= 24; m++) {
    const g = evaluateCropGrowthAtMonth(cropId, m, climateDelayPercent);
    const harvestKg = Number(
      (
        activePlantsCount *
        Math.max(0, config.peakYieldKgPerPlantYear) *
        g.monthlyYieldShare *
        yieldRetention
      ).toFixed(1),
    );
    const grossRevenue = Number(
      (harvestKg * Math.max(0, config.farmGatePricePerKg) * revenueMult).toFixed(2),
    );

    // OPEX mensual (en meses 1-2 es ligeramente menor antes de entrar en cosecha)
    const stageOpexFactor = m <= 2 ? 0.75 : g.monthlyYieldShare > 0.05 ? 1.1 : 1.0;
    const opex = Number(
      (activePlantsCount * Math.max(0, config.monthlyOpexPerPlant) * stageOpexFactor).toFixed(2),
    );

    const netCashFlow = Number((grossRevenue - opex).toFixed(2));
    cumulative = Number((cumulative + netCashFlow).toFixed(2));

    totalOpex += opex;
    totalProductionKg += harvestKg;
    totalGrossRevenue += grossRevenue;

    if (breakEvenMonth === null && cumulative >= 0) {
      breakEvenMonth = m;
    }

    months.push({
      month: m,
      stageName: g.stageName,
      capex: 0,
      opex,
      harvestKg,
      grossRevenue,
      netCashFlow,
      cumulativeCashFlow: cumulative,
    });
  }

  const netProfit24m = Number(cumulative.toFixed(2));
  const totalOutflow = safeCapex + totalOpex;
  const roi24mPercent =
    safeCapex > 0 ? Number(((netProfit24m / safeCapex) * 100).toFixed(1)) : 0;
  const productionCostPerKg =
    totalProductionKg > 0.1 ? Number((totalOutflow / totalProductionKg).toFixed(2)) : null;

  const breakEvenLabel =
    breakEvenMonth !== null ? `Mes ${breakEvenMonth}` : 'Más de 24 meses';

  return {
    cropId,
    currency: config.currency,
    scenario: config.scenario,
    months,
    kpis: {
      initialCapex: safeCapex,
      totalOpex24m: Number(totalOpex.toFixed(2)),
      totalProductionKg: Number(totalProductionKg.toFixed(1)),
      totalGrossRevenue24m: Number(totalGrossRevenue.toFixed(2)),
      netProfit24m,
      breakEvenMonth,
      breakEvenLabel,
      roi24mPercent,
      productionCostPerKg,
    },
  };
}

function escapeCsvCell(v: string): string {
  if (v.includes(',') || v.includes('"') || v.includes('\n')) {
    return `"${v.replace(/"/g, '""')}"`;
  }
  return v;
}

/**
 * Exporta la proyección mensual completa (Mes 0–24) y sus KPIs a CSV compatible con Excel.
 */
export function generateCashFlowCsv(report: CashFlowReport, projectName: string): string {
  const lines: string[] = [
    `Proyeccion Financiera (Mes 0-24),${escapeCsvCell(projectName)},Moneda,${report.currency},Escenario,${report.scenario}`,
    `CAPEX Inicial,${report.kpis.initialCapex.toFixed(2)},Punto Equilibrio,${report.kpis.breakEvenLabel},ROI 24m (%),${report.kpis.roi24mPercent.toFixed(1)}`,
    '',
    'Mes,Fase_Fenologica,CAPEX,OPEX,Cosecha_kg,Ingreso_Bruto,Flujo_Neto,Flujo_Acumulado',
    ...report.months.map((r) =>
      [
        `Mes ${r.month}`,
        r.stageName,
        r.capex.toFixed(2),
        r.opex.toFixed(2),
        r.harvestKg.toFixed(1),
        r.grossRevenue.toFixed(2),
        r.netCashFlow.toFixed(2),
        r.cumulativeCashFlow.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];

  return `\uFEFF${lines.join('\r\n')}`;
}

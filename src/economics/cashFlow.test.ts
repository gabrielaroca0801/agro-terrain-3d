import { describe, expect, it } from 'vitest';
import {
  computeCashFlowProjection,
  createDefaultCashFlowConfig,
  generateCashFlowCsv,
} from './index';

describe('Bloque 8 — Motor Financiero, Flujo de Caja (Mes 0–24) y ROI', () => {
  it('calcula serie Mes 0–24, Punto de Equilibrio, ROI y sensibilidad por escenario', () => {
    const baseCfg = createDefaultCashFlowConfig('granadilla', 'COP');

    const baseReport = computeCashFlowProjection({
      cropId: 'granadilla',
      activePlantsCount: 40,
      initialCapex: 2_400_000,
      config: baseCfg,
    });

    expect(baseReport.months).toHaveLength(25);
    expect(baseReport.months[0].capex).toBe(2_400_000);
    expect(baseReport.months[0].cumulativeCashFlow).toBe(-2_400_000);
    expect(baseReport.kpis.totalProductionKg).toBeGreaterThan(500);
    expect(baseReport.kpis.breakEvenMonth).not.toBeNull();
    expect(baseReport.kpis.breakEvenMonth!).toBeGreaterThanOrEqual(10);
    expect(baseReport.kpis.breakEvenMonth!).toBeLessThanOrEqual(24);
    expect(baseReport.kpis.roi24mPercent).toBeGreaterThan(0);
    expect(baseReport.kpis.productionCostPerKg).not.toBeNull();

    // Escenario optimista (+15%) debe generar más ingresos y mayor ROI que conservador (-20%)
    const optReport = computeCashFlowProjection({
      cropId: 'granadilla',
      activePlantsCount: 40,
      initialCapex: 2_400_000,
      config: { ...baseCfg, scenario: 'optimistic' },
    });
    const consReport = computeCashFlowProjection({
      cropId: 'granadilla',
      activePlantsCount: 40,
      initialCapex: 2_400_000,
      config: { ...baseCfg, scenario: 'conservative' },
    });

    expect(optReport.kpis.totalGrossRevenue24m).toBeGreaterThan(baseReport.kpis.totalGrossRevenue24m);
    expect(baseReport.kpis.totalGrossRevenue24m).toBeGreaterThan(consReport.kpis.totalGrossRevenue24m);
    expect(optReport.kpis.roi24mPercent).toBeGreaterThan(consReport.kpis.roi24mPercent);

    // Exportación CSV incluye los 25 meses y encabezado con BOM UTF-8
    const csv = generateCashFlowCsv(baseReport, 'Lote Sotará');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Mes 0,');
    expect(csv).toContain('Mes 24,');
  });

  it('reporta "Más de 24 meses" en cultivos perennes tardíos como Aguacate cuando no cubren CAPEX en 2 años', () => {
    const cfg = createDefaultCashFlowConfig('aguacate', 'USD');
    const report = computeCashFlowProjection({
      cropId: 'aguacate',
      activePlantsCount: 25,
      initialCapex: 2200,
      config: cfg,
    });

    expect(report.kpis.breakEvenMonth).toBeNull();
    expect(report.kpis.breakEvenLabel).toBe('Más de 24 meses');
    expect(report.months[24].cumulativeCashFlow).toBeLessThan(0);
  });
});

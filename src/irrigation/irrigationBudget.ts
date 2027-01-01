/**
 * Cotizador de insumos de Riego por Goteo (COP / USD) y exportación CSV extendida (Bloque 7).
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import type { CurrencyCode, StructuralEngineeringReport } from '../structure';
import type { IrrigationBom, IrrigationDesignResult } from './irrigationMath';

export interface IrrigationUnitPrices {
  mainPipeM: number;
  lateralPipeM: number;
  emitter: number;
  rowFittings: number;
  zoneValve: number;
  filterSet: number;
  tankUnit: number;
  pumpUnit: number;
}

export type IrrigationPriceKey = keyof IrrigationUnitPrices;

export const DEFAULT_IRRIGATION_PRICES_COP: IrrigationUnitPrices = {
  mainPipeM: 6500, // Tubo PVC/PE matriz 1"–1½" por metro
  lateralPipeM: 1400, // Manguera LDPE 16/20mm por metro
  emitter: 650, // Gotero botón/autocompensado
  rowFittings: 2200, // Conector inicial con empaque + tapón final por surco
  zoneValve: 28000, // Válvula de bola / sector
  filterSet: 145000, // Filtro anillas/malla 120 mesh + ventosa de aire
  tankUnit: 680000, // Tanque de reserva (referencia 2.000 L, editable)
  pumpUnit: 750000, // Motobomba eléctrica/gasolina 0.5–1.5 HP (solo si aplica)
};

export const DEFAULT_IRRIGATION_PRICES_USD: IrrigationUnitPrices = {
  mainPipeM: 1.6,
  lateralPipeM: 0.35,
  emitter: 0.16,
  rowFittings: 0.55,
  zoneValve: 7.0,
  filterSet: 36.0,
  tankUnit: 170.0,
  pumpUnit: 185.0,
};

export interface IrrigationBudgetLineItem {
  key: IrrigationPriceKey;
  label: string;
  spec: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface IrrigationBudgetSummary {
  currency: CurrencyCode;
  items: IrrigationBudgetLineItem[];
  totalCost: number;
}

export function computeIrrigationBudget(
  bom: IrrigationBom,
  currency: CurrencyCode,
  prices: IrrigationUnitPrices,
): IrrigationBudgetSummary {
  const rawItems: Omit<IrrigationBudgetLineItem, 'subtotal'>[] = [
    {
      key: 'mainPipeM',
      label: `Tubería matriz ${bom.mainPipeLabel} (+10%)`,
      spec: `Neto ${bom.mainPipeNetM.toFixed(1)} m + 10% empates`,
      unit: 'm',
      quantity: Math.ceil(bom.mainPipeWithWasteM),
      unitPrice: prices.mainPipeM,
    },
    {
      key: 'lateralPipeM',
      label: `Manguera lateral ${bom.lateralPipeLabel} (+10%)`,
      spec: `Neto ${bom.lateralPipeNetM.toFixed(1)} m + 10%`,
      unit: 'm',
      quantity: Math.ceil(bom.lateralPipeWithWasteM),
      unitPrice: prices.lateralPipeM,
    },
    {
      key: 'emitter',
      label: `Goteros (${bom.emitterFlowLph} L/h)`,
      spec: `${bom.emittersCount} goteros instalados en plantas activas`,
      unit: 'und.',
      quantity: bom.emittersCount,
      unitPrice: prices.emitter,
    },
    {
      key: 'rowFittings',
      label: 'Kit derivación por surco (conector + tapón)',
      spec: `${bom.takeoffConnectorsCount} conectores con empaque + ${bom.endPlugsCount} tapones finales`,
      unit: 'kit',
      quantity: bom.takeoffConnectorsCount,
      unitPrice: prices.rowFittings,
    },
    {
      key: 'zoneValve',
      label: 'Válvulas de sector / control',
      spec: `${bom.zoneValvesCount} ${bom.zoneValvesCount === 1 ? 'sector' : 'sectores'} de riego`,
      unit: 'und.',
      quantity: bom.zoneValvesCount,
      unitPrice: prices.zoneValve,
    },
    {
      key: 'filterSet',
      label: 'Filtro 120 mesh + Válvula de aire (ventosa)',
      spec: `${bom.filterCount} filtro de anillas/malla + ${bom.airValveCount} ventosa`,
      unit: 'set',
      quantity: bom.filterCount,
      unitPrice: prices.filterSet,
    },
    {
      key: 'tankUnit',
      label: `Tanque de reserva (${bom.recommendedTankLiters.toLocaleString('es-CO')} L)`,
      spec: 'Capacidad comercial sugerida según autonomía',
      unit: 'und.',
      quantity: bom.emittersCount > 0 ? 1 : 0,
      unitPrice: prices.tankUnit,
    },
    {
      key: 'pumpUnit',
      label: `Motobomba hidráulica (${bom.recommendedPumpHp} HP)`,
      spec: bom.needsPump ? 'Requerida por presión/desnivel (η = 55%)' : 'No requerida (gravedad suficiente)',
      unit: 'und.',
      quantity: bom.needsPump ? 1 : 0,
      unitPrice: prices.pumpUnit,
    },
  ];

  const items: IrrigationBudgetLineItem[] = rawItems.map((it) => ({
    ...it,
    subtotal: Number((it.quantity * it.unitPrice).toFixed(2)),
  }));

  const totalCost = Number(items.reduce((sum, it) => sum + it.subtotal, 0).toFixed(2));
  return { currency, items, totalCost };
}

function escapeCsv(v: string): string {
  if (v.includes(',') || v.includes('"') || v.includes('\n')) {
    return `"${v.replace(/"/g, '""')}"`;
  }
  return v;
}

/**
 * Añade al CSV de replanteo las secciones de Resumen de Riego por Goteo y
 * Plan de Corte Optimizado de Varas (FFD).
 */
export function appendIrrigationAndCuttingToCsv(
  baseCsv: string,
  irrigation: IrrigationDesignResult,
  engineering: StructuralEngineeringReport,
): string {
  const extraLines: string[] = [];

  extraLines.push('');
  extraLines.push('=== RESUMEN HIDRAULICO Y MATERIALES DE RIEGO POR GOTEO ===');
  extraLines.push('Concepto,Cantidad,Unidad,Detalle');
  extraLines.push(
    [
      'Estado Hidraulico',
      irrigation.hydraulics.criticalPressureMca.toFixed(2),
      'm.c.a.',
      `${irrigation.hydraulics.statusLabel} (${irrigation.hydraulics.criticalPressurePsi.toFixed(1)} PSI · Planta critica ${irrigation.hydraulics.criticalPlantCode ?? 'N/A'})`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  extraLines.push(
    [
      'Caudal por Sector / Tiempo Riego',
      irrigation.hydraulics.zoneFlowLph.toFixed(0),
      'L/h',
      `${irrigation.hydraulics.dailyIrrigationMinutes} min/dia · ${irrigation.config.zonesCount} sector(es)`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  extraLines.push(
    [
      `Tuberia matriz ${irrigation.bom.mainPipeLabel} (+10%)`,
      String(Math.ceil(irrigation.bom.mainPipeWithWasteM)),
      'm',
      `Neto ${irrigation.bom.mainPipeNetM.toFixed(1)} m`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  extraLines.push(
    [
      `Manguera lateral ${irrigation.bom.lateralPipeLabel} (+10%)`,
      String(Math.ceil(irrigation.bom.lateralPipeWithWasteM)),
      'm',
      `Neto ${irrigation.bom.lateralPipeNetM.toFixed(1)} m`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  extraLines.push(
    [
      `Goteros (${irrigation.bom.emitterFlowLph} L/h)`,
      String(irrigation.bom.emittersCount),
      'und.',
      `${irrigation.config.emittersPerPlant} por planta`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  extraLines.push(
    [
      'Conectores iniciales / Tapones finales',
      `${irrigation.bom.takeoffConnectorsCount} / ${irrigation.bom.endPlugsCount}`,
      'und.',
      `Valvulas: ${irrigation.bom.zoneValvesCount} · Filtro 120 mesh: ${irrigation.bom.filterCount} · Ventosa: ${irrigation.bom.airValveCount}`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  extraLines.push(
    [
      'Tanque de reserva',
      String(irrigation.bom.recommendedTankLiters),
      'L',
      `Torre ${irrigation.config.tankElevationMeters.toFixed(1)} m · Autonomia ${irrigation.config.autonomyDays} dias`,
    ]
      .map(escapeCsv)
      .join(','),
  );
  if (irrigation.bom.needsPump) {
    extraLines.push(
      [
        'Motobomba recomendada',
        String(irrigation.bom.recommendedPumpHp),
        'HP',
        `ADT ${irrigation.hydraulics.adtMeters.toFixed(1)} m (eficiencia 55%)`,
      ]
        .map(escapeCsv)
        .join(','),
    );
  }

  if (engineering.hasOverheadStructure) {
    extraLines.push('');
    extraLines.push('=== INGENIERIA ESTRUCTURAL Y PLAN DE CORTE DE VARAS (FFD) ===');
    extraLines.push('Grupo,Vara,Largo_Comercial_m,Cortes_Asignados,Sobrante_m');
    for (const p of engineering.cuttingStock.heavyPoles) {
      extraLines.push(
        [
          'Gruesa (Esq/Cab)',
          `Vara #${p.poleNumber}`,
          p.stockLengthM.toFixed(1),
          p.cuts.map((c) => `${c.postId} (${c.lengthM.toFixed(2)}m)`).join(' + '),
          p.wasteLengthM.toFixed(2),
        ]
          .map(escapeCsv)
          .join(','),
      );
    }
    for (const p of engineering.cuttingStock.mediumPoles) {
      extraLines.push(
        [
          'Mediana (Int/Per)',
          `Vara #${p.poleNumber}`,
          p.stockLengthM.toFixed(1),
          p.cuts.map((c) => `${c.postId} (${c.lengthM.toFixed(2)}m)`).join(' + '),
          p.wasteLengthM.toFixed(2),
        ]
          .map(escapeCsv)
          .join(','),
      );
    }
    extraLines.push(
      [
        'TOTAL VARAS',
        String(engineering.cuttingStock.totalCommercialPoles),
        engineering.cuttingStock.stockLengthM.toFixed(1),
        `${engineering.cuttingStock.heavyPolesCount} gruesas + ${engineering.cuttingStock.mediumPolesCount} medianas`,
        `Desperdicio ${engineering.cuttingStock.wastePercent.toFixed(1)}%`,
      ]
        .map(escapeCsv)
        .join(','),
    );
  }

  return `${baseCsv}\r\n${extraLines.join('\r\n')}`;
}

/**
 * Exportador de Reporte Técnico Multipágina A4 en PDF con jsPDF + jsPDF-AutoTable (Bloque 9).
 * Genera 6+ páginas (Portada/KPIs, Planos 2D/3D, Topografía/Hidrología/Clima,
 * Estructura/Corte FFD/Riego, Presupuesto/Flujo de Caja y Hoja de Replanteo paginada).
 * Devuelve el Blob del PDF (listo para descarga web hoy y compartir nativo en Capacitor Bloque 10).
 */

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FIELD_STATUS_META, getFieldWorkStatus } from '../ar';
import { formatCardinalFromAzimuth, localToGps, resolveElevationSourceId } from '../geo';
import { slugifyFilename, type EngineeringProjectSnapshot } from './types';

function formatMoney(amount: number, currency: 'COP' | 'USD'): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (currency === 'COP') {
    return `${sign}$${Math.round(abs).toLocaleString('es-CO')} COP`;
  }
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} USD`;
}

/**
 * Serializa un elemento SVG del DOM (ej. PlotCanvas2D) a un data URL PNG nítido vía <canvas>.
 */
export async function rasterizeSvgElementToPng(
  svgEl: SVGSVGElement | null,
  targetWidth = 1400,
  targetHeight = 960,
): Promise<string | null> {
  if (!svgEl || typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    const rect = svgEl.getBoundingClientRect();
    const w = Math.max(400, Math.round(rect.width || 900));
    const h = Math.max(300, Math.round(rect.height || 620));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(w));
    clone.setAttribute('height', String(h));
    clone.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const xml = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = url;
      });
      const scale = Math.min(targetWidth / w, targetHeight / h);
      const outW = Math.round(w * scale);
      const outH = Math.round(h * scale);
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#f7faf7';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

/**
 * Construye el reporte técnico multipágina en formato PDF y retorna su Blob.
 */
export function generateTechnicalPdfBlob(snapshot: EngineeringProjectSnapshot): Blob {
  const isEn = snapshot.lang === 'en';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentW = pageW - marginX * 2;

  const centroidGps = localToGps(snapshot.metrics.centroid, snapshot.frame);
  const activeCrop = snapshot.plantingLayout.config.cropName ?? 'Maracuyá';
  const currency = snapshot.budget.currency;
  const grandTotalCapex =
    snapshot.budget.totalCost +
    (snapshot.includeIrrigationInBudget ? snapshot.irrigationBudget.totalCost : 0);

  const drawSectionHeader = (title: string, subtitle?: string) => {
    doc.setFillColor(4, 120, 87); // emerald-700
    doc.rect(0, 0, pageW, 18, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(title, marginX, 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Agro Terrain 3D · ${snapshot.plotName}`, pageW - marginX, 11, { align: 'right' });

    doc.setTextColor(15, 23, 42);
    if (subtitle) {
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.text(subtitle, marginX, 24);
      doc.setTextColor(15, 23, 42);
      return 30;
    }
    return 25;
  };

  // =========================================================================
  // PÁGINA 1 — PORTADA Y RESUMEN EJECUTIVO
  // =========================================================================
  doc.setFillColor(6, 78, 59); // emerald-900 banner
  doc.rect(0, 0, pageW, 46, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text(isEn ? 'TECHNICAL AGRONOMIC REPORT' : 'REPORTE TÉCNICO AGRONÓMICO', marginX, 21);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'normal');
  doc.text(`${snapshot.plotName} · ${activeCrop}`, marginX, 30);
  doc.setFontSize(9);
  const dateStr = new Date(snapshot.exportedAt).toLocaleDateString(isEn ? 'en-US' : 'es-CO', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  doc.text(
    `${isEn ? 'Generated' : 'Generado'}: ${dateStr} · GPS: ${centroidGps.lat.toFixed(6)}, ${centroidGps.lng.toFixed(6)}`,
    marginX,
    38,
  );

  doc.setTextColor(15, 23, 42);
  let y = 56;

  // Tarjetas clave de resumen ejecutivo (2 filas x 3 columnas)
  const kpiCards = [
    {
      label: isEn ? 'Plot Area & Perimeter' : 'Área Total y Perímetro',
      value: `${snapshot.metrics.areaM2.toFixed(1)} m² (${snapshot.metrics.areaHa.toFixed(3)} ha)`,
      sub: `${isEn ? 'Perimeter' : 'Perímetro'}: ${snapshot.metrics.perimeterM.toFixed(1)} m · ${snapshot.vertices.length} pts`,
    },
    {
      label: isEn ? 'Altitude & Thermal Floor' : 'Altitud y Piso Térmico',
      value:
        snapshot.suitability.altitudeMsnm !== null
          ? `${snapshot.suitability.altitudeMsnm.toLocaleString('es-CO')} msnm`
          : 'N/D',
      sub: snapshot.suitability.thermalFloorLabel,
    },
    {
      label: isEn ? 'Crop Suitability' : 'Semáforo Agronómico',
      value: `${snapshot.suitability.activeEvaluation.levelLabel} (${snapshot.suitability.activeEvaluation.score}/100)`,
      sub: `${activeCrop} · ${snapshot.plantingLayout.stats.activeCount} ${isEn ? 'plants' : 'plantas'}`,
    },
    {
      label: isEn ? 'Structure & Posts' : 'Estructura y Postes',
      value: `${snapshot.structure.stats.totalPosts} ${isEn ? 'posts' : 'postes'}`,
      sub: snapshot.engineering.hasOverheadStructure
        ? `FFD: ${snapshot.engineering.cuttingStock.totalCommercialPoles} varas (${snapshot.engineering.cuttingStock.stockLengthM.toFixed(1)}m)`
        : isEn
          ? 'Open field (no trellis)'
          : 'Sin estructura aérea',
    },
    {
      label: isEn ? 'Initial Investment (CAPEX)' : 'Inversión Inicial (CAPEX)',
      value: formatMoney(grandTotalCapex, currency),
      sub: snapshot.includeIrrigationInBudget
        ? isEn
          ? 'Includes structure, planting & irrigation'
          : 'Incluye estructura, siembra y riego'
        : isEn
          ? 'Structure & planting only'
          : 'Solo estructura y siembra',
    },
    {
      label: isEn ? 'Break-even & 24m ROI' : 'Equilibrio y ROI 24m',
      value: `${snapshot.cashFlowReport.kpis.breakEvenLabel} · ${snapshot.cashFlowReport.kpis.roi24mPercent >= 0 ? '+' : ''}${snapshot.cashFlowReport.kpis.roi24mPercent.toFixed(1)}%`,
      sub: `${isEn ? 'Net profit 24m' : 'Utilidad 24m'}: ${formatMoney(snapshot.cashFlowReport.kpis.netProfit24m, snapshot.cashFlowReport.currency)}`,
    },
  ];

  const cardW = (contentW - 8) / 3;
  const cardH = 24;
  kpiCards.forEach((card, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const cx = marginX + col * (cardW + 4);
    const cy = y + row * (cardH + 4);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(cx, cy, cardW, cardH, 2.5, 2.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label.toUpperCase(), cx + 3, cy + 6);
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(card.value, cx + 3, cy + 13.5, { maxWidth: cardW - 6 });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(card.sub, cx + 3, cy + 19.5, { maxWidth: cardW - 6 });
  });

  y += cardH * 2 + 14;

  // Tabla resumen del diseño agronómico
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(isEn ? 'Executive Design Summary' : 'Resumen Ejecutivo del Diseño', marginX, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 8.5, cellPadding: 2.6 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255 },
    head: [[isEn ? 'Parameter' : 'Parámetro', isEn ? 'Specification' : 'Especificación']],
    body: [
      [
        isEn ? 'Planting layout' : 'Distribución de siembra',
        `${snapshot.plantingLayout.resolved.plantSpacingM.toFixed(2)} m × ${snapshot.plantingLayout.resolved.rowSpacingM.toFixed(2)} m · ${snapshot.plantingLayout.resolved.pattern === 'staggered' ? 'Tresbolillo' : 'Cuadrícula'} · ${snapshot.plantingLayout.stats.totalRows} surcos · ${snapshot.plantingLayout.stats.densityPlantsPerHa.toFixed(0)} pl/ha`,
      ],
      [
        isEn ? 'Row orientation & margin' : 'Orientación y retiro perimetral',
        `Ángulo surcos ${snapshot.plantingLayout.resolved.rowAngleDeg}° · Retiro borde ${snapshot.plantingLayout.resolved.borderMarginM.toFixed(1)} m`,
      ],
      [
        isEn ? 'Baseline P1 → P2' : 'Línea base P1 → P2',
        `${snapshot.stakingTable.baselineLengthM.toFixed(2)} m · Azimut ${snapshot.frame.baselineAzimuthDeg.toFixed(1)}° (${formatCardinalFromAzimuth(snapshot.frame.baselineAzimuthDeg)})`,
      ],
      [
        isEn ? 'Drip irrigation status' : 'Diagnóstico de riego',
        `${snapshot.irrigation.hydraulics.statusLabel} · ${snapshot.irrigation.hydraulics.criticalPressureMca.toFixed(1)} m.c.a. (${snapshot.irrigation.hydraulics.criticalPressurePsi.toFixed(1)} PSI) · ${snapshot.irrigation.hydraulics.dailyIrrigationMinutes} min/día`,
      ],
      [
        isEn ? 'Top 3 adapted crops' : 'Top 3 cultivos mejor adaptados',
        snapshot.suitability.top3Crops.map((c) => `${c.cropName} (${c.score}/100)`).join(' · '),
      ],
    ],
  });

  // =========================================================================
  // PÁGINA 2 — PLANOS VISUALES (2D Y 3D)
  // =========================================================================
  doc.addPage();
  y = drawSectionHeader(
    isEn ? '2. Visual Plans (2D CAD & 3D Scene)' : '2. Planos Visuales (Plano 2D y Escena 3D)',
    isEn
      ? 'High-resolution visual snapshots captured directly from the active design.'
      : 'Capturas vectoriales/WebGL del diseño activo en 2D y 3D a escala real 1:1.',
  );

  const imgBoxW = contentW;
  const imgBoxH = 108;

  // Plano 2D
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(isEn ? '2D Topographic & Planting Blueprint' : 'Plano 2D de Replanteo y Distribución', marginX, y);
  y += 3;
  doc.setDrawColor(203, 213, 225);
  doc.rect(marginX, y, imgBoxW, imgBoxH);
  if (snapshot.plan2dPngDataUrl) {
    try {
      doc.addImage(snapshot.plan2dPngDataUrl, 'PNG', marginX + 1, y + 1, imgBoxW - 2, imgBoxH - 2, undefined, 'FAST');
    } catch {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text('Plano 2D no disponible en esta captura.', marginX + 6, y + 14);
    }
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      isEn
        ? '2D view was hidden when generating the PDF. Open 2D or Split view to include it.'
        : 'La vista 2D estaba oculta al exportar. Activa vista 2D o 2D+3D para incrustar el plano.',
      marginX + 6,
      y + 14,
    );
    doc.setTextColor(15, 23, 42);
  }

  y += imgBoxH + 10;

  // Escena 3D
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(isEn ? '3D Terrain & Structure View (1:1 Scale)' : 'Vista 3D de Terreno, Emparrado y Cultivo (Escala 1:1)', marginX, y);
  y += 3;
  doc.setDrawColor(203, 213, 225);
  doc.rect(marginX, y, imgBoxW, imgBoxH);
  if (snapshot.scene3dPngDataUrl) {
    try {
      doc.addImage(snapshot.scene3dPngDataUrl, 'PNG', marginX + 1, y + 1, imgBoxW - 2, imgBoxH - 2, undefined, 'FAST');
    } catch {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text('Captura 3D no disponible.', marginX + 6, y + 14);
    }
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(
      isEn
        ? '3D scene snapshot unavailable (open 3D or Split view before exporting to embed it).'
        : 'Captura 3D no disponible (abre la vista 3D o 2D+3D antes de exportar para incrustarla).',
      marginX + 6,
      y + 14,
    );
    doc.setTextColor(15, 23, 42);
  }

  // =========================================================================
  // PÁGINA 3 — TOPOGRAFÍA, HIDROLOGÍA Y CLIMA
  // =========================================================================
  doc.addPage();
  y = drawSectionHeader(
    isEn ? '3. Topography, Hydrology & Climate' : '3. Topografía, Hidrología y Clima Agronómico',
    isEn
      ? 'Active DEM relief, D8 surface runoff, waterlogging audit, and Open-Meteo historical climate.'
      : 'Relieve DEM activo, escorrentía D8, auditoría de encharcamiento y clima histórico Open-Meteo.',
  );

  const srcId = resolveElevationSourceId(snapshot.slopeConfig);
  const dem = snapshot.slopeConfig.demGrid;
  const hist = snapshot.climate?.historical;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [3, 105, 161], textColor: 255 },
    head: [[isEn ? 'Topography & Hydrology Metric' : 'Métrica Topográfica e Hidrológica', isEn ? 'Value' : 'Valor']],
    body: [
      [isEn ? 'Active elevation source' : 'Fuente topográfica activa', dem?.sourceName ?? srcId],
      [
        isEn ? 'Elevation Min / Max / Relief Δ' : 'Altitud Mín / Máx / Desnivel Δ',
        dem
          ? `${dem.minMsnm.toFixed(1)} m / ${dem.maxMsnm.toFixed(1)} m / Δ ${dem.reliefM.toFixed(2)} m`
          : snapshot.contourAnalysis.isFlatTerrain
            ? '0.0 m (Terreno plano 0%)'
            : `${snapshot.contourAnalysis.meanSlopePct.toFixed(1)}% (${snapshot.contourAnalysis.meanSlopeAngleDeg.toFixed(1)}°)`,
      ],
      [
        isEn ? 'Mean Slope & Runoff Direction' : 'Pendiente media y caída del agua',
        `${snapshot.contourAnalysis.meanSlopePct.toFixed(1)}% (${snapshot.contourAnalysis.meanSlopeAngleDeg.toFixed(1)}°) · Az ${snapshot.contourAnalysis.dominantFallAzimuthDeg}° ${formatCardinalFromAzimuth(snapshot.contourAnalysis.dominantFallAzimuthDeg)}`,
      ],
      [
        isEn ? 'Optimal Anti-erosion Row Angle' : 'Ángulo óptimo de surcos (curva a nivel)',
        `${snapshot.contourAnalysis.contourRowAngleDeg}°`,
      ],
      [
        isEn ? 'Waterlogging Area & Sinks' : 'Área con riesgo de encharcamiento',
        snapshot.flowAnalysis.isFlatTerrain
          ? 'N/A (modo plano 0%)'
          : `${snapshot.flowAnalysis.waterloggingAreaPct.toFixed(1)}% (${snapshot.flowAnalysis.sinkCount} sumideros · ${snapshot.flowAnalysis.drainageTrenches.length} zanjas sugeridas)`,
      ],
      [
        isEn ? 'Plants at Root-Rot / Fusarium Risk' : 'Plantas en riesgo radicular / Fusarium',
        snapshot.flowAnalysis.atRiskPlantIds.length > 0
          ? `${snapshot.flowAnalysis.atRiskPlantIds.length} (${snapshot.flowAnalysis.atRiskPlantIds.slice(0, 14).join(', ')})`
          : '0',
      ],
    ],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60) + 8;

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [4, 120, 87], textColor: 255 },
    head: [[isEn ? 'Annual Climate & Suitability (Open-Meteo)' : 'Clima Histórico 12 Meses y Aptitud (Open-Meteo)', isEn ? 'Result' : 'Resultado']],
    body: [
      [
        isEn ? 'Annual Rainfall / Mean Temp' : 'Lluvia anual / Temperatura media',
        hist
          ? `${hist.annualPrecipMm.toLocaleString('es-CO')} mm/año · ${hist.annualAvgTempC.toFixed(1)} °C (Mín ${hist.annualAvgTempMinC.toFixed(1)}° / Máx ${hist.annualAvgTempMaxC.toFixed(1)}°)`
          : isEn
            ? 'Offline / not available'
            : 'Sin conexión / no disponible',
      ],
      [
        isEn ? 'Max Wind Gust / Solar Radiation / Frost' : 'Ráfaga máx. / Radiación / Heladas',
        hist
          ? `${hist.maxHistoricalWindKmh.toFixed(0)} km/h · ${hist.avgSolarRadiationMjM2.toFixed(1)} MJ/m²/día · ${hist.frostDaysCount} días ≤ 2°C`
          : '—',
      ],
      [
        isEn ? 'Active Crop Assessment' : 'Evaluación del cultivo activo',
        `${snapshot.suitability.activeEvaluation.cropName}: ${snapshot.suitability.activeEvaluation.levelLabel} (${snapshot.suitability.activeEvaluation.score}/100)`,
      ],
    ],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40) + 8;

  if (snapshot.suitability.activeEvaluation.findings.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(isEn ? 'Agronomic Findings & Recommendations' : 'Hallazgos y Recomendaciones Agronómicas', marginX, y);
    y += 3;
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [51, 65, 85], textColor: 255 },
      head: [[isEn ? 'Finding' : 'Hallazgo', isEn ? 'Recommendation' : 'Detalle / Acción']],
      body: snapshot.suitability.activeEvaluation.findings.slice(0, 6).map((f) => [
        f.title,
        f.action ? `${f.detail} Acción: ${f.action}` : f.detail,
      ]),
    });
  }

  // =========================================================================
  // PÁGINA 4 — ESTRUCTURA, CORTE DE MADERA (FFD) Y RIEGO POR GOTEO
  // =========================================================================
  doc.addPage();
  y = drawSectionHeader(
    isEn ? '4. Structural Engineering, Wood Cutting & Irrigation' : '4. Ingeniería Estructural, Corte de Varas y Riego',
    isEn
      ? 'Wire catenary safety factor, FFD commercial pole cutting plan, and Hazen-Williams hydraulics.'
      : 'Catenaria de cables, optimizador de corte FFD de varas comerciales y cálculo hidráulico Hazen-Williams.',
  );

  const eng = snapshot.engineering;
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 8.5, cellPadding: 2.4 },
    headStyles: { fillColor: [180, 83, 9], textColor: 255 },
    head: [[isEn ? 'Structural Engineering Metric' : 'Parámetro Estructural', isEn ? 'Calculated Value' : 'Valor Calculado']],
    body: eng.hasOverheadStructure
      ? [
          [isEn ? 'Selected wire / breaking load' : 'Cable seleccionado / carga rotura', eng.wireSpec.label],
          [
            isEn ? 'Max Tension T_max & Safety Factor' : 'Tensión máx. T_max y Factor de Seguridad',
            `${eng.maxTensionKgf.toFixed(1)} kgf (H=${eng.maxHorizontalTensionKgf.toFixed(1)} kgf) · FS mín = ${eng.minSafetyFactor.toFixed(2)} (Norma ≥ 2.0)`,
          ],
          [
            isEn ? 'Max Sag & Design Wind' : 'Flecha máx. y viento de diseño',
            `${eng.maxSagCm.toFixed(1)} cm · Viento ${eng.config.windSpeedKmh} km/h (${eng.windPressureKgfPerM2} kgf/m²)`,
          ],
          [
            isEn ? 'Header Anchor / Deadman Spec' : 'Anclaje de cabecera y muerto',
            `Tiro ${eng.headerAnchor.maxHeaderPullKgf.toFixed(0)} kgf · Tensor ≥ ${eng.headerAnchor.recommendedGuyAngleDeg}° a ${eng.headerAnchor.recommendedAnchorOffsetM} m · Enterrado ${eng.headerAnchor.recommendedDeadmanDepthM} m`,
          ],
          [
            isEn ? 'Wood Cutting Stock (FFD)' : 'Optimizador de Corte (FFD)',
            `${eng.cuttingStock.totalCommercialPoles} varas de ${eng.cuttingStock.stockLengthM.toFixed(1)} m (${eng.cuttingStock.heavyPolesCount} gruesas + ${eng.cuttingStock.mediumPolesCount} medianas) · Desperdicio ${eng.cuttingStock.wastePercent.toFixed(1)}%`,
          ],
        ]
      : [[isEn ? 'Overhead structure' : 'Estructura aérea', eng.noStructureNotice ?? 'No aplica']],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 50) + 7;

  if (eng.hasOverheadStructure && eng.cuttingStock.totalCommercialPoles > 0) {
    const samplePoles = [...eng.cuttingStock.heavyPoles, ...eng.cuttingStock.mediumPoles].slice(0, 10);
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [120, 53, 15], textColor: 255 },
      head: [[isEn ? 'Group' : 'Tipo', isEn ? 'Cutting Plan per Commercial Pole (First 10)' : 'Despiece por Vara Comercial (Primeras 10)']],
      body: samplePoles.map((p) => [p.group === 'heavy' ? 'Gruesa' : 'Mediana', p.summaryText]),
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40) + 7;
  }

  const ir = snapshot.irrigation;
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 8.5, cellPadding: 2.4 },
    headStyles: { fillColor: [29, 78, 216], textColor: 255 },
    head: [[isEn ? 'Drip Irrigation Hydraulics' : 'Diagnóstico Hidráulico de Riego por Goteo', isEn ? 'Value' : 'Valor']],
    body: [
      [isEn ? 'Hydraulic Status' : 'Semáforo hidráulico', ir.hydraulics.statusLabel],
      [
        isEn ? 'Critical Emitter Pressure' : 'Presión en gotero crítico',
        `${ir.hydraulics.criticalPressureMca.toFixed(2)} m.c.a. (${ir.hydraulics.criticalPressurePsi.toFixed(1)} PSI) · Planta ${ir.hydraulics.criticalPlantCode ?? '—'}`,
      ],
      [
        isEn ? 'Flow & Daily Irrigation Time' : 'Caudal por sector y tiempo diario',
        `${ir.hydraulics.zoneFlowLph.toFixed(0)} L/h (${ir.hydraulics.zoneFlowLs.toFixed(2)} L/s) · ${ir.config.zonesCount} sector(es) · ${ir.hydraulics.dailyIrrigationMinutes} min/día`,
      ],
      [
        isEn ? 'Pipes (+10%) & Emitters' : 'Tuberías (+10%) y goteros',
        `Matriz ${ir.bom.mainPipeLabel}: ${Math.ceil(ir.bom.mainPipeWithWasteM)} m · Lateral ${ir.bom.lateralPipeLabel}: ${Math.ceil(ir.bom.lateralPipeWithWasteM)} m · ${ir.bom.emittersCount} goteros (${ir.bom.emitterFlowLph} L/h)`,
      ],
      [
        isEn ? 'Reserve Tank & Pump' : 'Tanque de reserva y motobomba',
        `Tanque ${ir.bom.recommendedTankLiters.toLocaleString('es-CO')} L (Torre +${ir.config.tankElevationMeters.toFixed(1)} m) · ${
          ir.bom.needsPump ? `Motobomba ${ir.bom.recommendedPumpHp} HP (ADT ${ir.hydraulics.adtMeters.toFixed(1)} m)` : 'Gravedad (sin bomba)'
        }`,
      ],
    ],
  });

  // =========================================================================
  // PÁGINA 5 — PRESUPUESTO (BOM) Y FLUJO DE CAJA 24 MESES
  // =========================================================================
  doc.addPage();
  y = drawSectionHeader(
    isEn ? '5. Bill of Materials (BOM) & 24-Month Cash Flow' : '5. Presupuesto (BOM) y Flujo de Caja a 24 Meses',
    `${isEn ? 'Currency' : 'Moneda'}: ${currency} · ${isEn ? 'Scenario' : 'Escenario'}: ${snapshot.cashFlowReport.scenario}`,
  );

  const bomRows: [string, string, string, string][] = snapshot.budget.items
    .filter((it) => it.quantity > 0)
    .map((it) => [
      `${it.label} (${it.spec})`,
      `${it.quantity} ${it.unit}`,
      formatMoney(it.unitPrice, currency),
      formatMoney(it.subtotal, currency),
    ]);

  if (snapshot.includeIrrigationInBudget) {
    for (const it of snapshot.irrigationBudget.items) {
      if (it.quantity <= 0) continue;
      bomRows.push([
        `[Riego] ${it.label}`,
        `${it.quantity} ${it.unit}`,
        formatMoney(it.unitPrice, currency),
        formatMoney(it.subtotal, currency),
      ]);
    }
  }

  bomRows.push([
    isEn ? 'TOTAL INITIAL CAPEX' : 'TOTAL PRESUPUESTO INICIAL (CAPEX)',
    '',
    '',
    formatMoney(grandTotalCapex, currency),
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 7.8, cellPadding: 2.1 },
    headStyles: { fillColor: [4, 120, 87], textColor: 255 },
    head: [[isEn ? 'Material / Item' : 'Concepto / Material', isEn ? 'Qty' : 'Cant.', isEn ? 'Unit Price' : 'Unitario', isEn ? 'Subtotal' : 'Subtotal']],
    body: bomRows,
    didParseCell(data) {
      if (data.row.index === bomRows.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [236, 253, 245];
      }
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 90) + 8;

  const fk = snapshot.cashFlowReport.kpis;
  const fCur = snapshot.cashFlowReport.currency;
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    styles: { fontSize: 8.2, cellPadding: 2.4 },
    headStyles: { fillColor: [30, 64, 175], textColor: 255 },
    head: [[isEn ? '24-Month Financial Indicator' : 'Indicador Financiero (24 Meses)', isEn ? 'Projected Value' : 'Proyección']],
    body: [
      [isEn ? 'Initial Investment (CAPEX)' : 'Inversión inicial (CAPEX Mes 0)', formatMoney(fk.initialCapex, fCur)],
      [isEn ? 'Accumulated OPEX (24m)' : 'Costos operativos acumulados (24m)', formatMoney(fk.totalOpex24m, fCur)],
      [isEn ? 'Estimated Production (24m)' : 'Producción total estimada (24m)', `${fk.totalProductionKg.toLocaleString('es-CO')} kg`],
      [isEn ? 'Gross Revenue / Net Profit (24m)' : 'Ingresos brutos / Utilidad neta (24m)', `${formatMoney(fk.totalGrossRevenue24m, fCur)} / ${formatMoney(fk.netProfit24m, fCur)}`],
      [isEn ? 'Break-even Point & ROI 24m' : 'Punto de Equilibrio y ROI 24m', `${fk.breakEvenLabel} · ROI ${fk.roi24mPercent >= 0 ? '+' : ''}${fk.roi24mPercent.toFixed(1)}%`],
      [isEn ? 'Production Cost per kg' : 'Costo de producción estimado / kg', fk.productionCostPerKg !== null ? formatMoney(fk.productionCostPerKg, fCur) : '—'],
    ],
  });

  // =========================================================================
  // PÁGINAS FINALES — HOJA DE REPLANTEO EN CAMPO (AUTO-PAGINADA)
  // =========================================================================
  doc.addPage();
  y = drawSectionHeader(
    isEn ? '6. Field Staking Sheet (P1/P2 Triangulation)' : '6. Hoja de Replanteo en Campo (Triangulación P1 / P2)',
    isEn
      ? `Baseline P1→P2: ${snapshot.stakingTable.baselineLengthM.toFixed(2)} m · Total items: ${snapshot.stakingTable.rows.length}`
      : `Línea base P1→P2: ${snapshot.stakingTable.baselineLengthM.toFixed(2)} m · Total estacas: ${snapshot.stakingTable.rows.length}`,
  );

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 18 },
    styles: { fontSize: 7.4, cellPadding: 1.8 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    head: [
      [
        'ID',
        isEn ? 'Type' : 'Tipo',
        'P1→P2 (m)',
        '90° (m)',
        'd(P1) m',
        'd(P2) m',
        'GPS (Lat, Lng)',
        isEn ? 'Status' : 'Estado',
      ],
    ],
    body: snapshot.stakingTable.rows.map((r) => {
      const st = getFieldWorkStatus(snapshot.fieldProgress, r.id);
      return [
        r.id,
        r.typeLabel,
        r.avanceBaselineM.toFixed(2),
        r.entradaPerpM.toFixed(2),
        r.distFromP1M.toFixed(2),
        r.distFromP2M.toFixed(2),
        `${r.gps.lat.toFixed(6)}, ${r.gps.lng.toFixed(6)}`,
        FIELD_STATUS_META[st].shortLabel,
      ];
    }),
  });

  // Pie de página global con numeración ("Página X de Y") y atribuciones legales
  const totalPages = doc.getNumberOfPages();
  const attributionLine =
    'Fuentes: Esri World Imagery · AWS Terrarium / MapTiler DEM · Open-Meteo Archive & Forecast · Turf.js';
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageH - 12, pageW - marginX, pageH - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(attributionLine, marginX, pageH - 7.5);
    doc.text(
      isEn ? `Page ${p} of ${totalPages}` : `Página ${p} de ${totalPages}`,
      pageW - marginX,
      pageH - 7.5,
      { align: 'right' },
    );
  }

  return doc.output('blob');
}

/**
 * Genera y descarga directamente `reporte-tecnico-{nombre-lote}.pdf`, devolviendo también el Blob.
 */
export function downloadTechnicalPdf(snapshot: EngineeringProjectSnapshot): Blob {
  const blob = generateTechnicalPdfBlob(snapshot);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `reporte-tecnico-${slugifyFilename(snapshot.plotName)}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
  return blob;
}

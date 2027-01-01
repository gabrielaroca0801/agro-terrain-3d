import { useState } from 'react';
import type { CashFlowReport } from '../economics';

interface CashFlowChartSvgProps {
  report: CashFlowReport;
}

function formatCompactMoney(value: number, currency: 'COP' | 'USD'): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (currency === 'COP') {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
    return `${sign}$${Math.round(abs)}`;
  }
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatFullMoney(value: number, currency: 'COP' | 'USD'): string {
  if (currency === 'COP') {
    return `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('es-CO')} COP`;
  }
  return `${value < 0 ? '-' : ''}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} USD`;
}

/**
 * Gráfica financiera interactiva en SVG puro (sin librerías externas):
 * - Barras: flujo neto mensual (verde positivo / rojo inversión).
 * - Línea: flujo acumulado (Mes 0–24) cruzando la línea horizontal $0 (Punto de Equilibrio).
 */
export function CashFlowChartSvg({ report }: CashFlowChartSvgProps) {
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const { months, currency, kpis } = report;

  if (months.length === 0) return null;

  const width = 680;
  const height = 250;
  const padL = 62;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  let minVal = 0;
  let maxVal = 0;
  for (const r of months) {
    if (r.netCashFlow < minVal) minVal = r.netCashFlow;
    if (r.netCashFlow > maxVal) maxVal = r.netCashFlow;
    if (r.cumulativeCashFlow < minVal) minVal = r.cumulativeCashFlow;
    if (r.cumulativeCashFlow > maxVal) maxVal = r.cumulativeCashFlow;
  }

  // Margen visual 12% arriba y abajo
  const spanRaw = Math.max(100, maxVal - minVal);
  const yMin = minVal - spanRaw * 0.1;
  const yMax = maxVal + spanRaw * 0.14;
  const ySpan = Math.max(1, yMax - yMin);

  const stepX = plotW / months.length;
  const barW = Math.max(10, stepX * 0.56);

  const xCenter = (idx: number) => padL + stepX * idx + stepX * 0.5;
  const yPos = (val: number) => padT + plotH - ((val - yMin) / ySpan) * plotH;
  const yZero = yPos(0);

  const cumLinePoints = months
    .map((r, i) => `${xCenter(i).toFixed(1)},${yPos(r.cumulativeCashFlow).toFixed(1)}`)
    .join(' ');

  // 5 marcas de eje Y incluyendo $0
  const yTicks = [yMin, yMin * 0.5, 0, yMax * 0.5, yMax].filter(
    (v, idx, arr) => idx === 0 || Math.abs(v - arr[idx - 1]) > ySpan * 0.08,
  );

  const hoveredRow = hoveredMonth !== null ? months[hoveredMonth] ?? null : null;
  const beMonth = kpis.breakEvenMonth;

  return (
    <div className="space-y-2">
      <div className="w-full overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-[500px] select-none"
          role="img"
          aria-label="Gráfica de flujo de caja mensual y acumulado de 0 a 24 meses"
          onMouseLeave={() => setHoveredMonth(null)}
        >
          {/* Rejilla horizontal y eje Y */}
          {yTicks.map((val, idx) => {
            const y = yPos(val);
            const isZero = Math.abs(val) < 1e-3;
            return (
              <g key={`yt-${idx}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke={isZero ? '#0f172a' : '#e2e8f0'}
                  strokeWidth={isZero ? 1.5 : 0.8}
                  strokeDasharray={isZero ? '5 3' : '3 3'}
                />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className={`font-mono-tabular text-[9.5px] ${
                    isZero ? 'fill-slate-900 font-extrabold' : 'fill-slate-500 font-semibold'
                  }`}
                >
                  {isZero ? '$0' : formatCompactMoney(val, currency)}
                </text>
              </g>
            );
          })}

          {/* Barras de flujo neto mensual */}
          {months.map((r, i) => {
            const cx = xCenter(i);
            const yVal = yPos(r.netCashFlow);
            const barTop = Math.min(yZero, yVal);
            const barH = Math.max(1.5, Math.abs(yVal - yZero));
            const isPos = r.netCashFlow >= 0;
            const isHov = hoveredMonth === i;
            return (
              <rect
                key={`bar-${r.month}`}
                x={cx - barW * 0.5}
                y={barTop}
                width={barW}
                height={barH}
                rx={2.5}
                fill={isPos ? (isHov ? '#059669' : '#34d399') : isHov ? '#dc2626' : '#f87171'}
                fillOpacity={isHov ? 0.9 : 0.65}
              />
            );
          })}

          {/* Línea de flujo acumulado */}
          <polyline
            fill="none"
            stroke="#1d4ed8"
            strokeWidth={2.4}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={cumLinePoints}
          />

          {/* Marcador destacado del Punto de Equilibrio (donde acumulado >= 0) */}
          {beMonth !== null && months[beMonth] && (
            <g>
              <line
                x1={xCenter(beMonth)}
                y1={padT}
                x2={xCenter(beMonth)}
                y2={padT + plotH}
                stroke="#059669"
                strokeWidth={1.2}
                strokeDasharray="3 3"
              />
              <circle
                cx={xCenter(beMonth)}
                cy={yPos(months[beMonth].cumulativeCashFlow)}
                r={6.5}
                fill="#10b981"
                fillOpacity={0.25}
                stroke="#059669"
                strokeWidth={1.5}
              />
              <circle
                cx={xCenter(beMonth)}
                cy={yPos(months[beMonth].cumulativeCashFlow)}
                r={3.8}
                fill="#059669"
                stroke="#ffffff"
                strokeWidth={1.5}
              />
              <g
                transform={`translate(${Math.min(width - 66, Math.max(padL + 46, xCenter(beMonth)))}, ${padT + 9})`}
              >
                <rect x={-42} y={-9} width={84} height={17} rx={4} fill="#065f46" />
                <text
                  x={0}
                  y={2.5}
                  textAnchor="middle"
                  className="font-mono-tabular fill-white text-[9px] font-bold"
                >
                  Equilibrio: M{beMonth}
                </text>
              </g>
            </g>
          )}

          {/* Puntos interactivos y etiquetas del eje X */}
          {months.map((r, i) => {
            const cx = xCenter(i);
            const cy = yPos(r.cumulativeCashFlow);
            const isHov = hoveredMonth === i;
            const showLabel = i % 3 === 0 || i === 24;
            return (
              <g
                key={`col-${r.month}`}
                onMouseEnter={() => setHoveredMonth(i)}
                onClick={() => setHoveredMonth(i)}
                className="cursor-pointer"
              >
                {isHov && (
                  <rect
                    x={padL + stepX * i}
                    y={padT}
                    width={stepX}
                    height={plotH}
                    fill="#0f172a"
                    fillOpacity={0.05}
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHov ? 4.4 : 2.3}
                  fill="#1d4ed8"
                  stroke="#ffffff"
                  strokeWidth={1.1}
                />
                {showLabel && (
                  <text
                    x={cx}
                    y={height - 10}
                    textAnchor="middle"
                    className={`font-mono-tabular text-[9.5px] font-bold ${
                      isHov ? 'fill-slate-900' : 'fill-slate-500'
                    }`}
                  >
                    M{r.month}
                  </text>
                )}
                <rect
                  x={padL + stepX * i}
                  y={padT}
                  width={stepX}
                  height={plotH + 22}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Leyenda y detalle del mes seleccionado */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-semibold text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-emerald-400 ring-1 ring-emerald-600" />
            Flujo positivo
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-red-400 ring-1 ring-red-600" />
            Inversión / negativo
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 rounded bg-blue-700" />
            Acumulado
          </span>
        </div>

        {hoveredRow ? (
          <div className="font-mono-tabular flex flex-wrap items-center gap-2 font-bold text-slate-800">
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-white">
              Mes {hoveredRow.month} · {hoveredRow.stageName}
            </span>
            <span className="text-slate-600">{hoveredRow.harvestKg.toFixed(0)} kg</span>
            <span className={hoveredRow.netCashFlow >= 0 ? 'text-emerald-700' : 'text-red-700'}>
              Neto: {formatFullMoney(hoveredRow.netCashFlow, currency)}
            </span>
            <span className="text-blue-800">
              Acum: {formatFullMoney(hoveredRow.cumulativeCashFlow, currency)}
            </span>
          </div>
        ) : (
          <span className="text-[10.5px] text-slate-400">
            Pasa el cursor o toca cualquier mes (M0–M24) para ver el detalle financiero
          </span>
        )}
      </div>
    </div>
  );
}

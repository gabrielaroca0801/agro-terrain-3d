import { useState } from 'react';
import type { MonthlyClimateStat } from '../geo';

interface ClimographSvgProps {
  monthly: MonthlyClimateStat[];
}

/**
 * Climograma anual ligero en SVG puro (sin librerías externas de gráficas):
 * - Barras azules: precipitación mensual (mm) en eje Y izquierdo.
 * - Bandas y líneas: Tmáx (naranja/rojo) y Tmín (azul/teal) mensual (°C) en eje Y derecho.
 */
export function ClimographSvg({ monthly }: ClimographSvgProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (monthly.length === 0) return null;

  const width = 620;
  const height = 228;
  const padL = 44;
  const padR = 42;
  const padT = 22;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxRainRaw = Math.max(80, ...monthly.map((m) => m.totalPrecipMm));
  const maxRain = Math.ceil(maxRainRaw / 50) * 50;

  const minTempRaw = Math.min(...monthly.map((m) => m.avgTempMinC));
  const maxTempRaw = Math.max(...monthly.map((m) => m.avgTempMaxC));
  const minTemp = Math.floor((minTempRaw - 2) / 5) * 5;
  const maxTemp = Math.max(minTemp + 15, Math.ceil((maxTempRaw + 2) / 5) * 5);

  const stepX = plotW / monthly.length;
  const barW = Math.max(12, stepX * 0.56);

  const xCenter = (idx: number) => padL + stepX * idx + stepX * 0.5;
  const yRain = (mm: number) => padT + plotH - (Math.max(0, mm) / maxRain) * plotH;
  const yTemp = (c: number) =>
    padT + plotH - ((c - minTemp) / Math.max(1, maxTemp - minTemp)) * plotH;

  const tmaxPts = monthly.map((m, i) => `${xCenter(i).toFixed(1)},${yTemp(m.avgTempMaxC).toFixed(1)}`);
  const tminPts = monthly.map((m, i) => `${xCenter(i).toFixed(1)},${yTemp(m.avgTempMinC).toFixed(1)}`);
  const bandPolygon = [...tmaxPts, ...[...tminPts].reverse()].join(' ');

  const rainTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxRain * f));
  const tempTicks = [0, 0.25, 0.5, 0.75, 1].map((f) =>
    Math.round(minTemp + (maxTemp - minTemp) * f),
  );

  const hovered = hoveredIdx !== null ? monthly[hoveredIdx] ?? null : null;

  return (
    <div className="space-y-2">
      <div className="relative w-full overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full min-w-[460px] select-none"
          role="img"
          aria-label="Climograma mensual de lluvia y temperatura"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {/* Rejilla horizontal y etiquetas de ambos ejes */}
          {rainTicks.map((rVal, idx) => {
            const y = yRain(rVal);
            const tVal = tempTicks[idx];
            return (
              <g key={`grid-${idx}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth={idx === 0 ? 1.2 : 0.8}
                  strokeDasharray={idx === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className="font-mono-tabular fill-sky-700 text-[9.5px] font-semibold"
                >
                  {rVal}
                </text>
                <text
                  x={width - padR + 6}
                  y={y + 3.5}
                  textAnchor="start"
                  className="font-mono-tabular fill-orange-700 text-[9.5px] font-semibold"
                >
                  {tVal}°
                </text>
              </g>
            );
          })}

          {/* Títulos de ejes */}
          <text
            x={padL - 6}
            y={12}
            textAnchor="end"
            className="fill-sky-800 text-[9px] font-extrabold uppercase"
          >
            mm
          </text>
          <text
            x={width - padR + 6}
            y={12}
            textAnchor="start"
            className="fill-orange-800 text-[9px] font-extrabold uppercase"
          >
            °C
          </text>

          {/* Barras de precipitación mensual */}
          {monthly.map((m, i) => {
            const cx = xCenter(i);
            const y = yRain(m.totalPrecipMm);
            const h = Math.max(1, padT + plotH - y);
            const isHov = hoveredIdx === i;
            return (
              <rect
                key={`rain-${m.monthIndex}`}
                x={cx - barW * 0.5}
                y={y}
                width={barW}
                height={h}
                rx={3}
                fill={isHov ? '#0284c7' : '#38bdf8'}
                fillOpacity={isHov ? 0.78 : 0.48}
                stroke="#0284c7"
                strokeOpacity={0.65}
                strokeWidth={0.8}
              />
            );
          })}

          {/* Banda sombreada entre Tmín y Tmáx */}
          <polygon points={bandPolygon} fill="#fb923c" fillOpacity={0.14} />

          {/* Línea Tmáx */}
          <polyline
            fill="none"
            stroke="#ea580c"
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={tmaxPts.join(' ')}
          />

          {/* Línea Tmín */}
          <polyline
            fill="none"
            stroke="#0f766e"
            strokeWidth={2.0}
            strokeDasharray="4 2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={tminPts.join(' ')}
          />

          {/* Puntos de temperatura + áreas interactivas de hover + etiquetas X */}
          {monthly.map((m, i) => {
            const cx = xCenter(i);
            const yMax = yTemp(m.avgTempMaxC);
            const yMin = yTemp(m.avgTempMinC);
            const isHov = hoveredIdx === i;
            return (
              <g
                key={`col-${m.monthIndex}`}
                onMouseEnter={() => setHoveredIdx(i)}
                className="cursor-pointer"
              >
                {isHov && (
                  <rect
                    x={padL + stepX * i}
                    y={padT}
                    width={stepX}
                    height={plotH}
                    fill="#0f172a"
                    fillOpacity={0.04}
                  />
                )}
                <circle
                  cx={cx}
                  cy={yMax}
                  r={isHov ? 4.4 : 3.0}
                  fill="#ea580c"
                  stroke="#ffffff"
                  strokeWidth={1.3}
                />
                <circle
                  cx={cx}
                  cy={yMin}
                  r={isHov ? 4.2 : 2.8}
                  fill="#0f766e"
                  stroke="#ffffff"
                  strokeWidth={1.3}
                />
                <text
                  x={cx}
                  y={height - 10}
                  textAnchor="middle"
                  className={`text-[10px] font-bold ${
                    isHov ? 'fill-slate-900' : 'fill-slate-500'
                  }`}
                >
                  {m.monthLabel}
                </text>
                {/* Hitbox invisible de toda la columna */}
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

      {/* Leyenda + lectura del mes bajo cursor */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-semibold text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-sky-400/75 ring-1 ring-sky-600" />
            Lluvia (mm)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 rounded bg-orange-600" />
            Tmáx (°C)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 border-b-2 border-dashed border-teal-700" />
            Tmín (°C)
          </span>
        </div>

        {hovered ? (
          <div className="font-mono-tabular flex flex-wrap items-center gap-2 font-bold text-slate-800">
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-white">
              {hovered.monthLabel}
            </span>
            <span className="text-sky-800">{hovered.totalPrecipMm.toFixed(0)} mm</span>
            <span className="text-orange-700">Máx {hovered.avgTempMaxC.toFixed(1)}°</span>
            <span className="text-teal-800">Mín {hovered.avgTempMinC.toFixed(1)}°</span>
            <span className="text-slate-500">Rad {hovered.avgRadiationMjM2.toFixed(1)} MJ/m²</span>
          </div>
        ) : (
          <span className="text-[10.5px] text-slate-400">
            Pasa el cursor por un mes para ver el detalle
          </span>
        )}
      </div>
    </div>
  );
}

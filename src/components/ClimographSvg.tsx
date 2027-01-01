import { useState } from 'react';
import type { MonthlyClimateStat } from '../geo';

interface ClimographSvgProps {
  monthly: MonthlyClimateStat[];
}

/**
 * Climograma anual en SVG puro usando exclusivamente tokens CSS del tema activo
 * y tipografía .font-data en ejes y tooltips.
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
      <div className="relative w-full overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2">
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
                  stroke="var(--border-hairline)"
                  strokeWidth={idx === 0 ? 1.2 : 0.8}
                  strokeDasharray={idx === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className="font-data text-[9.5px] font-medium"
                  fill="var(--accent-water)"
                >
                  {rVal}
                </text>
                <text
                  x={width - padR + 6}
                  y={y + 3.5}
                  textAnchor="start"
                  className="font-data text-[9.5px] font-medium"
                  fill="var(--accent-earth)"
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
            className="font-data text-[9px] font-semibold uppercase"
            fill="var(--accent-water)"
          >
            mm
          </text>
          <text
            x={width - padR + 6}
            y={12}
            textAnchor="start"
            className="font-data text-[9px] font-semibold uppercase"
            fill="var(--accent-earth)"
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
                rx={2}
                fill="var(--accent-water)"
                fillOpacity={isHov ? 0.72 : 0.36}
                stroke="var(--accent-water)"
                strokeOpacity={0.75}
                strokeWidth={0.8}
              />
            );
          })}

          {/* Banda sombreada entre Tmín y Tmáx */}
          <polygon points={bandPolygon} fill="var(--accent-earth)" fillOpacity={0.11} />

          {/* Línea Tmáx */}
          <polyline
            fill="none"
            stroke="var(--accent-earth)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={tmaxPts.join(' ')}
          />

          {/* Línea Tmín */}
          <polyline
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={1.8}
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
                    fill="var(--text-primary)"
                    fillOpacity={0.04}
                  />
                )}
                <circle
                  cx={cx}
                  cy={yMax}
                  r={isHov ? 4.2 : 2.8}
                  fill="var(--accent-earth)"
                  stroke="var(--bg-surface)"
                  strokeWidth={1.2}
                />
                <circle
                  cx={cx}
                  cy={yMin}
                  r={isHov ? 4.0 : 2.6}
                  fill="var(--accent-primary)"
                  stroke="var(--bg-surface)"
                  strokeWidth={1.2}
                />
                <text
                  x={cx}
                  y={height - 10}
                  textAnchor="middle"
                  className="font-data text-[9.5px] font-medium"
                  fill={isHov ? 'var(--text-primary)' : 'var(--text-secondary)'}
                >
                  {m.monthLabel}
                </text>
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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-medium text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[2px]"
              style={{ backgroundColor: 'var(--accent-water)', opacity: 0.65 }}
            />
            Lluvia (mm)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-0.5 w-3.5"
              style={{ backgroundColor: 'var(--accent-earth)' }}
            />
            Tmáx (°C)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-0.5 w-3.5 border-b-2 border-dashed"
              style={{ borderColor: 'var(--accent-primary)' }}
            />
            Tmín (°C)
          </span>
        </div>

        {hovered ? (
          <div className="font-data flex flex-wrap items-center gap-2 font-semibold text-[var(--text-primary)]">
            <span className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px]">
              {hovered.monthLabel}
            </span>
            <span style={{ color: 'var(--accent-water)' }}>
              {hovered.totalPrecipMm.toFixed(0)} mm
            </span>
            <span style={{ color: 'var(--accent-earth)' }}>
              Máx {hovered.avgTempMaxC.toFixed(1)}°
            </span>
            <span style={{ color: 'var(--accent-primary)' }}>
              Mín {hovered.avgTempMinC.toFixed(1)}°
            </span>
            <span className="text-[var(--text-secondary)]">
              Rad {hovered.avgRadiationMjM2.toFixed(1)} MJ/m²
            </span>
          </div>
        ) : (
          <span className="text-[10.5px] text-[var(--text-muted)]">
            Pasa el cursor por un mes para ver el detalle
          </span>
        )}
      </div>
    </div>
  );
}

import { forwardRef, useMemo } from 'react';
import {
  formatCardinalFromAzimuth,
  getTrueNorthVector,
  type LocalFrame,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';
import type { TrellisStructureSummary } from '../structure';

interface PrintablePlanSvgProps {
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
}

/**
 * Plano 2D vectorial limpio en alto contraste diseñado para impresión (PDF/papel)
 * y exportación directa a archivo SVG con numeración de postes, plantas, cotas y Norte real.
 */
export const PrintablePlanSvg = forwardRef<SVGSVGElement, PrintablePlanSvgProps>(
  function PrintablePlanSvg({ vertices, metrics, frame, plantingLayout, structure }, ref) {
    const viewW = 1120;
    const viewH = 760;
    const padPx = 92;

    const transform = useMemo(() => {
      const { bounds } = metrics;
      // Incluir anclajes de tensores fuera del lote para que nada quede cortado
      let minX = bounds.minX;
      let maxX = bounds.maxX;
      let minY = bounds.minY;
      let maxY = bounds.maxY;

      for (const anc of structure.anchors) {
        if (anc.anchorPos.x < minX) minX = anc.anchorPos.x;
        if (anc.anchorPos.x > maxX) maxX = anc.anchorPos.x;
        if (anc.anchorPos.y < minY) minY = anc.anchorPos.y;
        if (anc.anchorPos.y > maxY) maxY = anc.anchorPos.y;
      }

      const spanX = Math.max(maxX - minX, 8);
      const spanY = Math.max(maxY - minY, 8);
      const usableW = viewW - padPx * 2;
      const usableH = viewH - padPx * 2 - 54; // espacio para rótulo inferior
      const scale = Math.min(usableW / spanX, usableH / spanY);

      const offsetX = padPx + (usableW - spanX * scale) * 0.5 - minX * scale;
      const offsetY = padPx + (usableH - spanY * scale) * 0.5 - minY * scale;

      const toSvg = (p: Point2D): Point2D => ({
        x: offsetX + p.x * scale,
        y: offsetY + p.y * scale,
      });

      return {
        scale,
        toSvg,
        gridMinX: Math.floor(minX) - 1,
        gridMaxX: Math.ceil(maxX) + 1,
        gridMinY: Math.floor(minY) - 1,
        gridMaxY: Math.ceil(maxY) + 1,
      };
    }, [metrics, structure.anchors]);

    const { scale, toSvg } = transform;
    const svgVerts = vertices.map((v) => toSvg(v.pos));
    const polyAttr = svgVerts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

    const isClockwise = metrics.signedArea >= 0;
    const trueNorth = getTrueNorthVector(frame);
    const northRotationDeg = (Math.atan2(trueNorth.y, trueNorth.x) * 180) / Math.PI + 90;

    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = transform.gridMinX; x <= transform.gridMaxX; x++) xs.push(x);
    for (let y = transform.gridMinY; y <= transform.gridMaxY; y++) ys.push(y);

    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${viewW} ${viewH}`}
        className="h-auto w-full rounded-lg border border-slate-300 bg-white"
      >
        <rect x="0" y="0" width={viewW} height={viewH} fill="#ffffff" />

        {/* Marco técnico */}
        <rect
          x="14"
          y="14"
          width={viewW - 28}
          height={viewH - 28}
          fill="none"
          stroke="#1e293b"
          strokeWidth="1.5"
        />

        {/* Cuadrícula de 1 m y 5 m */}
        <g>
          {xs.map((x) => {
            const sx = toSvg({ x, y: 0 }).x;
            if (sx < 20 || sx > viewW - 20) return null;
            const isMajor = x % 5 === 0;
            return (
              <line
                key={`px-${x}`}
                x1={sx}
                y1={20}
                x2={sx}
                y2={viewH - 72}
                stroke={isMajor ? '#cbd5e1' : '#f1f5f9'}
                strokeWidth={isMajor ? 1 : 0.7}
              />
            );
          })}
          {ys.map((y) => {
            const sy = toSvg({ x: 0, y }).y;
            if (sy < 20 || sy > viewH - 72) return null;
            const isMajor = y % 5 === 0;
            return (
              <line
                key={`py-${y}`}
                x1={20}
                y1={sy}
                x2={viewW - 20}
                y2={sy}
                stroke={isMajor ? '#cbd5e1' : '#f1f5f9'}
                strokeWidth={isMajor ? 1 : 0.7}
              />
            );
          })}
        </g>

        {/* Polígono del lote */}
        <polygon
          points={polyAttr}
          fill="#f8fafc"
          stroke="#0f172a"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />

        {/* Zona(s) efectiva(s) de siembra (turf.buffer negativo) */}
        {plantingLayout.insetPolygons.map((ring, rIdx) => {
          if (ring.length < 3) return null;
          const attr = ring
            .map((p) => {
              const s = toSvg(p);
              return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={`pr-inset-${rIdx}`}
              points={attr}
              fill="none"
              stroke="#0d9488"
              strokeWidth="1.1"
              strokeDasharray="5 4"
            />
          );
        })}

        {/* Tensores / vientos diagonales */}
        <g>
          {structure.anchors.map((anc) => {
            const a = toSvg(anc.postPos);
            const b = toSvg(anc.anchorPos);
            return (
              <g key={anc.id}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="#475569"
                  strokeWidth="1.1"
                  strokeDasharray="3 2"
                />
                <rect x={b.x - 2.5} y={b.y - 2.5} width="5" height="5" fill="#334155" />
              </g>
            );
          })}
        </g>

        {/* Alambres principales calibre 12 */}
        <g>
          {structure.primaryWires.map((sp) => {
            const a = toSvg(sp.from);
            const b = toSvg(sp.to);
            const isCrit = sp.status === 'critical';
            return (
              <line
                key={sp.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={isCrit ? '#dc2626' : '#334155'}
                strokeWidth={isCrit ? 2.4 : 1.3}
              />
            );
          })}
        </g>

        {/* Plantas activas numeradas con círculo de copa sutil */}
        <g>
          {plantingLayout.plants
            .filter((p) => p.active)
            .map((plant) => {
              const s = toSvg(plant.pos);
              const isM = plant.species === 'maracuya';
              const stroke = isM ? '#15803d' : '#7e22ce';
              return (
                <g key={plant.slotKey}>
                  <circle
                    cx={s.x}
                    cy={s.y}
                    r={plantingLayout.config.canopyRadiusM * scale}
                    fill={isM ? 'rgba(34,197,94,0.08)' : 'rgba(168,85,247,0.08)'}
                    stroke={stroke}
                    strokeOpacity={0.35}
                    strokeWidth="0.9"
                  />
                  <circle cx={s.x} cy={s.y} r="3.6" fill={stroke} />
                  <text
                    x={s.x}
                    y={s.y + 12.5}
                    textAnchor="middle"
                    fontFamily="ui-monospace, Menlo, monospace"
                    fontSize="8.5"
                    fontWeight="700"
                    fill={stroke}
                  >
                    {plant.code}
                  </text>
                </g>
              );
            })}
        </g>

        {/* Postes numerados P-01, P-02... */}
        <g>
          {structure.posts.map((post) => {
            const s = toSvg(post.pos);
            const isHeavy = post.role === 'corner' || post.role === 'header';
            const sz = isHeavy ? 8.5 : 6.5;
            return (
              <g key={post.id}>
                <rect
                  x={s.x - sz * 0.5}
                  y={s.y - sz * 0.5}
                  width={sz}
                  height={sz}
                  fill={post.status === 'critical' ? '#dc2626' : isHeavy ? '#1e293b' : '#78350f'}
                  stroke="#ffffff"
                  strokeWidth="1"
                />
                <text
                  x={s.x}
                  y={s.y - sz * 0.5 - 3}
                  textAnchor="middle"
                  fontFamily="ui-monospace, Menlo, monospace"
                  fontSize="8"
                  fontWeight="700"
                  fill={post.status === 'critical' ? '#b91c1c' : '#0f172a'}
                >
                  {post.id}
                </text>
              </g>
            );
          })}
        </g>

        {/* Medidas exactas de los lados */}
        <g>
          {metrics.edges.map((edge, i) => {
            const pA = svgVerts[i];
            const pB = svgVerts[(i + 1) % svgVerts.length];
            const dx = pB.x - pA.x;
            const dy = pB.y - pA.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = isClockwise ? dy / len : -dy / len;
            const ny = isClockwise ? -dx / len : dx / len;
            const mx = (pA.x + pB.x) * 0.5 + nx * 28;
            const my = (pA.y + pB.y) * 0.5 + ny * 28;
            return (
              <g key={`pe-${edge.index}`} transform={`translate(${mx}, ${my})`}>
                <rect
                  x="-34"
                  y="-10"
                  width="68"
                  height="20"
                  rx="4"
                  fill="#ffffff"
                  stroke="#334155"
                  strokeWidth="0.9"
                />
                <text
                  x="0"
                  y="3.5"
                  textAnchor="middle"
                  fontFamily="ui-monospace, Menlo, monospace"
                  fontSize="11"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {edge.length.toFixed(2)} m
                </text>
              </g>
            );
          })}
        </g>

        {/* Etiquetas de esquinas P1..P4 y ángulos internos */}
        <g>
          {vertices.map((v, i) => {
            const s = svgVerts[i];
            const ang = metrics.angles[i];
            const outX = ang ? -ang.bisectorUnit.x : 0;
            const outY = ang ? -ang.bisectorUnit.y : -1;
            const lx = s.x + outX * 48;
            const ly = s.y + outY * 36;
            const ax = s.x + (ang ? ang.bisectorUnit.x : 0) * 32;
            const ay = s.y + (ang ? ang.bisectorUnit.y : 0) * 32;
            return (
              <g key={`pv-${v.id}`}>
                <text
                  x={ax}
                  y={ay + 3}
                  textAnchor="middle"
                  fontFamily="ui-monospace, Menlo, monospace"
                  fontSize="9.5"
                  fontWeight="700"
                  fill="#047857"
                >
                  {ang?.angleDeg.toFixed(1)}°
                </text>
                <g transform={`translate(${lx}, ${ly})`}>
                  <rect
                    x="-46"
                    y="-12"
                    width="92"
                    height="24"
                    rx="4"
                    fill="#ffffff"
                    stroke="#0f172a"
                    strokeWidth="0.9"
                  />
                  <text
                    x="0"
                    y="-1"
                    textAnchor="middle"
                    fontFamily="Inter, sans-serif"
                    fontSize="9.5"
                    fontWeight="700"
                    fill="#0f172a"
                  >
                    {v.id} ({v.photoRef})
                  </text>
                  <text
                    x="0"
                    y="9.5"
                    textAnchor="middle"
                    fontFamily="ui-monospace, Menlo, monospace"
                    fontSize="8"
                    fill="#475569"
                  >
                    ({v.pos.x.toFixed(2)}, {v.pos.y.toFixed(2)})m
                  </text>
                </g>
              </g>
            );
          })}
        </g>

        {/* Brújula de Norte Real */}
        <g transform={`translate(${viewW - 76}, 76)`}>
          <circle cx="0" cy="0" r="36" fill="#ffffff" stroke="#334155" strokeWidth="1.2" />
          <g transform={`rotate(${northRotationDeg.toFixed(2)})`}>
            <polygon points="0,-26 5,-2 -5,-2" fill="#dc2626" />
            <polygon points="0,24 5,2 -5,2" fill="#94a3b8" />
            <text
              x="0"
              y="-28"
              textAnchor="middle"
              fontFamily="Inter, sans-serif"
              fontSize="10"
              fontWeight="900"
              fill="#b91c1c"
            >
              N
            </text>
          </g>
        </g>

        {/* Rótulo técnico inferior (cajetín de plano) */}
        <g transform={`translate(14, ${viewH - 72})`}>
          <rect
            x="0"
            y="0"
            width={viewW - 28}
            height="58"
            fill="#f8fafc"
            stroke="#1e293b"
            strokeWidth="1.2"
          />
          <text
            x="16"
            y="22"
            fontFamily="Inter, sans-serif"
            fontSize="13"
            fontWeight="800"
            fill="#0f172a"
          >
            PLANO DE REPLANTEO — EMPARRADO MARACUYÁ / GRANADILLA (SOTARÁ, CAUCA)
          </text>
          <text
            x="16"
            y="42"
            fontFamily="ui-monospace, Menlo, monospace"
            fontSize="10.5"
            fill="#334155"
          >
            Origen (0,0): P1 (Foto 2) · Línea Base +X: P1→P2 ({metrics.edges[0]?.length.toFixed(2)} m ·
            Az {frame.baselineAzimuthDeg.toFixed(1)}°{' '}
            {formatCardinalFromAzimuth(frame.baselineAzimuthDeg)}) · Área: {metrics.areaM2.toFixed(2)} m² ·
            Plantas: {plantingLayout.stats.activeCount} · Postes: {structure.stats.totalPosts} ·
            Escala grilla: 1.0 m
          </text>
          {/* Barra gráfica de 5 m */}
          <g transform={`translate(${viewW - 28 - Math.round(5 * scale) - 20}, 20)`}>
            <text
              x="0"
              y="-4"
              fontFamily="ui-monospace, Menlo, monospace"
              fontSize="9"
              fill="#334155"
            >
              0
            </text>
            <text
              x={Math.round(5 * scale)}
              y="-4"
              textAnchor="end"
              fontFamily="ui-monospace, Menlo, monospace"
              fontSize="9"
              fontWeight="700"
              fill="#0f172a"
            >
              5 m
            </text>
            <rect
              x="0"
              y="0"
              width={Math.round(5 * scale)}
              height="8"
              fill="#ffffff"
              stroke="#0f172a"
              strokeWidth="1"
            />
            <rect x="0" y="0" width={Math.round(2.5 * scale)} height="8" fill="#0f172a" />
          </g>
        </g>
      </svg>
    );
  },
);

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import {
  formatCardinalFromAzimuth,
  getTrueNorthVector,
  type LocalFrame,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
} from '../geo';
import type { SnapStepM } from './HeaderBar';

interface PlotCanvas2DProps {
  vertices: PlotVertex[];
  rawGpsLocalPoints: Point2D[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  p4SouthOffsetM: number;
  selectedVertexIndex: number | null;
  onSelectVertex: (idx: number | null) => void;
  onDragVertex: (idx: number, nextPos: Point2D) => void;
  showGrid: boolean;
  showDiagonals: boolean;
  showGpsReference: boolean;
  snapStepM: SnapStepM;
}

interface Camera {
  centerX: number;
  centerY: number;
  pxPerMeter: number;
}

function snapValue(v: number, step: SnapStepM): number {
  if (step <= 0) return v;
  return Math.round(v / step) * step;
}

function chooseScaleBarMeters(pxPerMeter: number): number {
  const targetPx = 110;
  const rawMeters = targetPx / pxPerMeter;
  const nice = [1, 2, 5, 10, 20, 25, 50];
  let best = nice[0];
  let minDiff = Infinity;
  for (const m of nice) {
    const diff = Math.abs(m - rawMeters);
    if (diff < minDiff) {
      minDiff = diff;
      best = m;
    }
  }
  return best;
}

export function PlotCanvas2D({
  vertices,
  rawGpsLocalPoints,
  metrics,
  frame,
  p4SouthOffsetM,
  selectedVertexIndex,
  onSelectVertex,
  onDragVertex,
  showGrid,
  showDiagonals,
  showGpsReference,
  snapStepM,
}: PlotCanvas2DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [size, setSize] = useState({ width: 900, height: 640 });
  const [camera, setCamera] = useState<Camera>({
    centerX: 13,
    centerY: 8.5,
    pxPerMeter: 24,
  });
  const hasAutoFittedRef = useRef(false);

  const [draggingVertexIdx, setDraggingVertexIdx] = useState<number | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ sx: number; sy: number; cx: number; cy: number } | null>(null);
  const [hoverWorld, setHoverWorld] = useState<Point2D | null>(null);

  const fitToView = useCallback(
    (targetWidth = size.width, targetHeight = size.height) => {
      const { bounds } = metrics;
      const padM = 5.5;
      const spanX = Math.max(bounds.width + padM * 2, 12);
      const spanY = Math.max(bounds.height + padM * 2, 12);
      const pxPerMeter = Math.max(
        8,
        Math.min(80, Math.min(targetWidth / spanX, targetHeight / spanY)),
      );
      setCamera({
        centerX: (bounds.minX + bounds.maxX) * 0.5,
        centerY: (bounds.minY + bounds.maxY) * 0.5,
        pxPerMeter,
      });
    },
    [metrics, size.height, size.width],
  );

  // Medir contenedor de forma responsiva
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width < 10 || rect.height < 10) return;
      setSize({ width: rect.width, height: rect.height });
      if (!hasAutoFittedRef.current) {
        hasAutoFittedRef.current = true;
        fitToView(rect.width, rect.height);
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [fitToView]);

  const worldToScreen = useCallback(
    (pt: Point2D): Point2D => ({
      x: size.width * 0.5 + (pt.x - camera.centerX) * camera.pxPerMeter,
      y: size.height * 0.5 + (pt.y - camera.centerY) * camera.pxPerMeter,
    }),
    [camera.centerX, camera.centerY, camera.pxPerMeter, size.height, size.width],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => ({
      x: camera.centerX + (sx - size.width * 0.5) / camera.pxPerMeter,
      y: camera.centerY + (sy - size.height * 0.5) / camera.pxPerMeter,
    }),
    [camera.centerX, camera.centerY, camera.pxPerMeter, size.height, size.width],
  );

  const getLocalPointer = useCallback((clientX: number, clientY: number): Point2D => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  // Zoom con rueda del mouse centrado en el cursor
  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const ptr = getLocalPointer(e.clientX, e.clientY);
      const worldBefore = screenToWorld(ptr.x, ptr.y);
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;

      setCamera((prev) => {
        const nextScale = Math.max(8, Math.min(110, prev.pxPerMeter * factor));
        const nextCenterX = worldBefore.x - (ptr.x - size.width * 0.5) / nextScale;
        const nextCenterY = worldBefore.y - (ptr.y - size.height * 0.5) / nextScale;
        return {
          centerX: nextCenterX,
          centerY: nextCenterY,
          pxPerMeter: nextScale,
        };
      });
    },
    [getLocalPointer, screenToWorld, size.height, size.width],
  );

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const ptr = getLocalPointer(e.clientX, e.clientY);
    setIsPanning(true);
    panStartRef.current = {
      sx: ptr.x,
      sy: ptr.y,
      cx: camera.centerX,
      cy: camera.centerY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const ptr = getLocalPointer(e.clientX, e.clientY);
    const w = screenToWorld(ptr.x, ptr.y);
    setHoverWorld(w);

    if (draggingVertexIdx !== null) {
      onDragVertex(draggingVertexIdx, {
        x: snapValue(w.x, snapStepM),
        y: snapValue(w.y, snapStepM),
      });
      return;
    }

    if (isPanning && panStartRef.current) {
      const dx = (ptr.x - panStartRef.current.sx) / camera.pxPerMeter;
      const dy = (ptr.y - panStartRef.current.sy) / camera.pxPerMeter;
      setCamera((prev) => ({
        ...prev,
        centerX: panStartRef.current!.cx - dx,
        centerY: panStartRef.current!.cy - dy,
      }));
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingVertexIdx !== null) {
      setDraggingVertexIdx(null);
    }
    if (isPanning) {
      setIsPanning(false);
      panStartRef.current = null;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleVertexPointerDown = (idx: number, e: React.PointerEvent<SVGGElement>) => {
    e.stopPropagation();
    onSelectVertex(idx);
    setDraggingVertexIdx(idx);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  // Líneas de cuadrícula de 1 metro y 5 metros
  const gridLines = useMemo(() => {
    const topLeft = screenToWorld(0, 0);
    const bottomRight = screenToWorld(size.width, size.height);
    const minX = Math.floor(topLeft.x) - 1;
    const maxX = Math.ceil(bottomRight.x) + 1;
    const minY = Math.floor(topLeft.y) - 1;
    const maxY = Math.ceil(bottomRight.y) + 1;

    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = minX; x <= maxX; x++) xs.push(x);
    for (let y = minY; y <= maxY; y++) ys.push(y);
    return { xs, ys };
  }, [screenToWorld, size.height, size.width]);

  const screenPoints = useMemo(
    () => vertices.map((v) => worldToScreen(v.pos)),
    [vertices, worldToScreen],
  );
  const rawGpsScreenPoints = useMemo(
    () => rawGpsLocalPoints.map((p) => worldToScreen(p)),
    [rawGpsLocalPoints, worldToScreen],
  );

  const polygonPointsAttr = screenPoints.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  const rawPolygonPointsAttr = rawGpsScreenPoints
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' ');

  const originScreen = worldToScreen({ x: 0, y: 0 });
  const centroidScreen = worldToScreen(metrics.centroid);

  // Flecha de Norte real en el plano rotado
  const trueNorth = useMemo(() => getTrueNorthVector(frame), [frame]);
  const northRotationDeg = (Math.atan2(trueNorth.y, trueNorth.x) * 180) / Math.PI + 90;

  // Barra de escala gráfica
  const scaleBarMeters = chooseScaleBarMeters(camera.pxPerMeter);
  const scaleBarPx = scaleBarMeters * camera.pxPerMeter;

  // Desplazamiento real de P4 respecto a su GPS original
  const p4DeltaFromRaw = useMemo(() => {
    const curr = vertices[3]?.pos;
    const raw = rawGpsLocalPoints[3];
    if (!curr || !raw) return 0;
    return Math.hypot(curr.x - raw.x, curr.y - raw.y);
  }, [rawGpsLocalPoints, vertices]);

  const isClockwise = metrics.signedArea >= 0;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-[#f7faf7] select-none"
    >
      <svg
        ref={svgRef}
        width={size.width}
        height={size.height}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerLeave={() => setHoverWorld(null)}
        className={`block h-full w-full touch-none ${
          draggingVertexIdx !== null
            ? 'cursor-grabbing'
            : isPanning
              ? 'cursor-grabbing'
              : 'cursor-crosshair'
        }`}
      >
        <defs>
          <pattern
            id="plot-hatch"
            width="12"
            height="12"
            patternTransform="rotate(45 0 0)"
            patternUnits="userSpaceOnUse"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="12"
              stroke={metrics.isSelfIntersecting ? '#ef4444' : '#059669'}
              strokeOpacity="0.09"
              strokeWidth="1.5"
            />
          </pattern>
          <marker
            id="arrow-axis-x"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0f766e" />
          </marker>
          <marker
            id="arrow-axis-y"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#64748b" />
          </marker>
          <marker
            id="arrow-p4-offset"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#d97706" />
          </marker>
        </defs>

        {/* Cuadrícula de 1 metro y líneas mayores cada 5 metros */}
        {showGrid && (
          <g className="pointer-events-none">
            {gridLines.xs.map((x) => {
              const sx = worldToScreen({ x, y: 0 }).x;
              const isMajor = x % 5 === 0;
              const isAxis = x === 0;
              if (!isMajor && camera.pxPerMeter < 10) return null;
              return (
                <line
                  key={`gx-${x}`}
                  x1={sx}
                  y1={0}
                  x2={sx}
                  y2={size.height}
                  stroke={isAxis ? '#94a3b8' : isMajor ? '#cbd8d0' : '#e4ece7'}
                  strokeWidth={isAxis ? 1.4 : isMajor ? 1.1 : 0.8}
                  strokeDasharray={isAxis ? '6 4' : undefined}
                />
              );
            })}
            {gridLines.ys.map((y) => {
              const sy = worldToScreen({ x: 0, y }).y;
              const isMajor = y % 5 === 0;
              const isAxis = y === 0;
              if (!isMajor && camera.pxPerMeter < 10) return null;
              return (
                <line
                  key={`gy-${y}`}
                  x1={0}
                  y1={sy}
                  x2={size.width}
                  y2={sy}
                  stroke={isAxis ? '#94a3b8' : isMajor ? '#cbd8d0' : '#e4ece7'}
                  strokeWidth={isAxis ? 1.4 : isMajor ? 1.1 : 0.8}
                  strokeDasharray={isAxis ? '6 4' : undefined}
                />
              );
            })}

            {/* Reglas numéricas en metros (cada 5 m) */}
            {gridLines.xs
              .filter((x) => x % 5 === 0)
              .map((x) => {
                const sx = worldToScreen({ x, y: 0 }).x;
                if (sx < 34 || sx > size.width - 24) return null;
                return (
                  <text
                    key={`tx-${x}`}
                    x={sx + 4}
                    y={15}
                    className="font-mono-tabular fill-slate-400 text-[10px]"
                  >
                    {x}m
                  </text>
                );
              })}
            {gridLines.ys
              .filter((y) => y % 5 === 0)
              .map((y) => {
                const sy = worldToScreen({ x: 0, y }).y;
                if (sy < 26 || sy > size.height - 26) return null;
                return (
                  <text
                    key={`ty-${y}`}
                    x={8}
                    y={sy - 4}
                    className="font-mono-tabular fill-slate-400 text-[10px]"
                  >
                    {y}m
                  </text>
                );
              })}
          </g>
        )}

        {/* Vectores de ejes de replanteo en origen (0, 0) */}
        <g className="pointer-events-none">
          <line
            x1={originScreen.x}
            y1={originScreen.y}
            x2={originScreen.x + 64}
            y2={originScreen.y}
            stroke="#0f766e"
            strokeWidth={1.6}
            markerEnd="url(#arrow-axis-x)"
            opacity={0.75}
          />
          <text
            x={originScreen.x + 70}
            y={originScreen.y - 7}
            className="font-mono-tabular fill-teal-800 text-[10px] font-semibold"
          >
            +X (P1→P2)
          </text>
          <line
            x1={originScreen.x}
            y1={originScreen.y}
            x2={originScreen.x}
            y2={originScreen.y + 56}
            stroke="#64748b"
            strokeWidth={1.4}
            markerEnd="url(#arrow-axis-y)"
            opacity={0.7}
          />
          <text
            x={originScreen.x - 8}
            y={originScreen.y + 52}
            textAnchor="end"
            className="font-mono-tabular fill-slate-500 text-[10px] font-medium"
          >
            +Y (Sur/Int.)
          </text>
        </g>

        {/* Contorno de referencia GPS original (bajo el polígono principal) */}
        {showGpsReference && (
          <g className="pointer-events-none">
            <polygon
              points={rawPolygonPointsAttr}
              fill="none"
              stroke="#94a3b8"
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />
          </g>
        )}

        {/* Polígono principal del lote */}
        <polygon
          points={polygonPointsAttr}
          fill={metrics.isSelfIntersecting ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.13)'}
          stroke={metrics.isSelfIntersecting ? '#dc2626' : '#047857'}
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
        <polygon points={polygonPointsAttr} fill="url(#plot-hatch)" className="pointer-events-none" />

        {/* Diagonales de triangulación (P1-P3 y P2-P4) */}
        {showDiagonals &&
          metrics.diagonals.map((diag, idx) => {
            const pFrom = screenPoints[diag.fromIndex];
            const pTo = screenPoints[diag.toIndex];
            if (!pFrom || !pTo) return null;
            const labelX = pFrom.x + (pTo.x - pFrom.x) * (idx === 0 ? 0.34 : 0.66);
            const labelY = pFrom.y + (pTo.y - pFrom.y) * (idx === 0 ? 0.34 : 0.66);
            return (
              <g key={diag.id} className="pointer-events-none">
                <line
                  x1={pFrom.x}
                  y1={pFrom.y}
                  x2={pTo.x}
                  y2={pTo.y}
                  stroke="#64748b"
                  strokeWidth={1.15}
                  strokeDasharray="5 5"
                  opacity={0.7}
                />
                <g transform={`translate(${labelX}, ${labelY})`}>
                  <rect
                    x={-36}
                    y={-9}
                    width={72}
                    height={18}
                    rx={4}
                    fill="rgba(255,255,255,0.88)"
                    stroke="#cbd5e1"
                    strokeWidth={0.9}
                  />
                  <text
                    x={0}
                    y={3.5}
                    textAnchor="middle"
                    className="font-mono-tabular fill-slate-600 text-[10px] font-medium"
                  >
                    D: {diag.length.toFixed(2)}m
                  </text>
                </g>
              </g>
            );
          })}

        {/* Arcos y etiquetas de ángulos internos */}
        {!metrics.isSelfIntersecting &&
          metrics.angles.map((ang, i) => {
            const vScreen = screenPoints[i];
            const prevScreen = screenPoints[(i - 1 + screenPoints.length) % screenPoints.length];
            const nextScreen = screenPoints[(i + 1) % screenPoints.length];
            if (!vScreen || !prevScreen || !nextScreen) return null;

            const minAdjPx = Math.min(
              Math.hypot(prevScreen.x - vScreen.x, prevScreen.y - vScreen.y),
              Math.hypot(nextScreen.x - vScreen.x, nextScreen.y - vScreen.y),
            );
            const arcR = Math.max(12, Math.min(26, minAdjPx * 0.32));
            const labelR = arcR + 18;

            const x1 = vScreen.x + Math.cos(ang.startAngleRad) * arcR;
            const y1 = vScreen.y + Math.sin(ang.startAngleRad) * arcR;
            const endRad = ang.startAngleRad + ang.sweepRad;
            const x2 = vScreen.x + Math.cos(endRad) * arcR;
            const y2 = vScreen.y + Math.sin(endRad) * arcR;
            const largeArcFlag = ang.sweepRad > Math.PI ? 1 : 0;

            const sectorPath = `M ${vScreen.x} ${vScreen.y} L ${x1} ${y1} A ${arcR} ${arcR} 0 ${largeArcFlag} 1 ${x2} ${y2} Z`;
            const arcPath = `M ${x1} ${y1} A ${arcR} ${arcR} 0 ${largeArcFlag} 1 ${x2} ${y2}`;

            const lx = vScreen.x + ang.bisectorUnit.x * labelR;
            const ly = vScreen.y + ang.bisectorUnit.y * labelR;

            return (
              <g key={`ang-${ang.vertexId}`} className="pointer-events-none">
                <path d={sectorPath} fill="rgba(4, 120, 87, 0.12)" />
                <path d={arcPath} fill="none" stroke="#059669" strokeWidth={1.3} />
                <rect
                  x={lx - 21}
                  y={ly - 8.5}
                  width={42}
                  height={17}
                  rx={4}
                  fill="rgba(255, 255, 255, 0.85)"
                />
                <text
                  x={lx}
                  y={ly + 3.5}
                  textAnchor="middle"
                  className="font-mono-tabular fill-emerald-900 text-[10.5px] font-semibold"
                >
                  {ang.angleDeg.toFixed(1)}°
                </text>
              </g>
            );
          })}

        {/* Etiquetas de medidas exactas de cada lado */}
        {metrics.edges.map((edge, i) => {
          const pA = screenPoints[i];
          const pB = screenPoints[(i + 1) % screenPoints.length];
          if (!pA || !pB) return null;

          const dx = pB.x - pA.x;
          const dy = pB.y - pA.y;
          const lenPx = Math.hypot(dx, dy) || 1;
          // Normal hacia afuera del polígono
          const nx = isClockwise ? dy / lenPx : -dy / lenPx;
          const ny = isClockwise ? -dx / lenPx : dx / lenPx;

          const mx = (pA.x + pB.x) * 0.5 + nx * 24;
          const my = (pA.y + pB.y) * 0.5 + ny * 24;

          return (
            <g key={`edge-${edge.index}`} className="pointer-events-none">
              <g transform={`translate(${mx}, ${my})`}>
                <rect
                  x={-34}
                  y={-11}
                  width={68}
                  height={22}
                  rx={6}
                  fill="#ffffff"
                  stroke="#047857"
                  strokeOpacity={0.35}
                  strokeWidth={1.1}
                />
                <text
                  x={0}
                  y={4}
                  textAnchor="middle"
                  className="font-mono-tabular fill-slate-900 text-[11.5px] font-bold"
                >
                  {edge.length.toFixed(2)} m
                </text>
              </g>
            </g>
          );
        })}

        {/* Área total en el centroide */}
        <g
          transform={`translate(${centroidScreen.x}, ${centroidScreen.y})`}
          className="pointer-events-none"
        >
          <rect
            x={-62}
            y={-22}
            width={124}
            height={44}
            rx={10}
            fill="rgba(255, 255, 255, 0.92)"
            stroke={metrics.isSelfIntersecting ? '#ef4444' : '#059669'}
            strokeWidth={1.2}
          />
          <text
            x={0}
            y={-4}
            textAnchor="middle"
            className="fill-slate-500 text-[9.5px] font-semibold tracking-wider uppercase"
          >
            {metrics.isSelfIntersecting ? 'Polígono cruzado' : 'Área Total'}
          </text>
          <text
            x={0}
            y={14}
            textAnchor="middle"
            className={`font-mono-tabular text-[15px] font-bold ${
              metrics.isSelfIntersecting ? 'fill-red-600' : 'fill-emerald-900'
            }`}
          >
            {metrics.areaM2.toFixed(1)} m²
          </text>
        </g>

        {/* Marcador y cota del desplazamiento de P4 sobre el polígono */}
        {showGpsReference && p4DeltaFromRaw > 0.04 && rawGpsScreenPoints[3] && screenPoints[3] && (
          <g className="pointer-events-none">
            <line
              x1={rawGpsScreenPoints[3].x}
              y1={rawGpsScreenPoints[3].y}
              x2={screenPoints[3].x}
              y2={screenPoints[3].y}
              stroke="#d97706"
              strokeWidth={1.9}
              strokeDasharray="4 3"
              markerEnd="url(#arrow-p4-offset)"
            />
            <circle
              cx={rawGpsScreenPoints[3].x}
              cy={rawGpsScreenPoints[3].y}
              r={4.5}
              fill="#ffffff"
              stroke="#64748b"
              strokeWidth={1.8}
            />
            <g transform={`translate(${rawGpsScreenPoints[3].x}, ${rawGpsScreenPoints[3].y - 16})`}>
              <rect
                x={-24}
                y={-8}
                width={48}
                height={15}
                rx={4}
                fill="rgba(255,255,255,0.9)"
                stroke="#cbd5e1"
                strokeWidth={0.8}
              />
              <text
                x={0}
                y={3}
                textAnchor="middle"
                className="font-mono-tabular fill-slate-600 text-[9.5px] font-semibold"
              >
                P4 GPS
              </text>
            </g>
            <g
              transform={`translate(${(rawGpsScreenPoints[3].x + screenPoints[3].x) * 0.5 - 46}, ${(rawGpsScreenPoints[3].y + screenPoints[3].y) * 0.5 + 4})`}
            >
              <rect
                x={-27}
                y={-9}
                width={54}
                height={18}
                rx={9}
                fill="#fffbeb"
                stroke="#f59e0b"
                strokeWidth={1.1}
              />
              <text
                x={0}
                y={3.5}
                textAnchor="middle"
                className="font-mono-tabular fill-amber-800 text-[10px] font-bold"
              >
                {p4SouthOffsetM >= 0 ? `+${p4SouthOffsetM.toFixed(2)}` : p4SouthOffsetM.toFixed(2)}m
              </text>
            </g>
          </g>
        )}

        {/* Vértices interactivos arrastrables (P1..P4) */}
        {vertices.map((v, i) => {
          const sp = screenPoints[i];
          const ang = metrics.angles[i];
          const isP4 = v.id === 'P4';
          const isP1 = v.id === 'P1';
          const isSelected = selectedVertexIndex === i || draggingVertexIdx === i;

          // Posicionar tarjeta del vértice hacia afuera usando -bisectorUnit
          const outX = ang ? -ang.bisectorUnit.x : 0;
          const outY = ang ? -ang.bisectorUnit.y : -1;
          const labelX = sp.x + outX * 44;
          const labelY = sp.y + outY * 36;

          const accentFill = isP4 ? '#d97706' : isP1 ? '#0f766e' : '#047857';
          const ringStroke = isP4 ? '#fef3c7' : '#d1fae5';

          return (
            <g
              key={v.id}
              onPointerDown={(e) => handleVertexPointerDown(i, e)}
              className="cursor-grab active:cursor-grabbing"
            >
              {/* Halo táctil / selección */}
              <circle
                cx={sp.x}
                cy={sp.y}
                r={isSelected ? 18 : 14}
                fill={accentFill}
                fillOpacity={isSelected ? 0.22 : 0.1}
              />
              {/* Nodo principal */}
              <circle
                cx={sp.x}
                cy={sp.y}
                r={8}
                fill={accentFill}
                stroke={ringStroke}
                strokeWidth={2.5}
              />
              <circle cx={sp.x} cy={sp.y} r={2.4} fill="#ffffff" />

              {/* Etiqueta de vértice y coordenadas */}
              <g transform={`translate(${labelX}, ${labelY})`} className="pointer-events-none">
                <rect
                  x={-54}
                  y={-18}
                  width={108}
                  height={34}
                  rx={6}
                  fill="rgba(255, 255, 255, 0.94)"
                  stroke={isSelected ? accentFill : '#cbd5e1'}
                  strokeWidth={isSelected ? 1.5 : 1}
                />
                <text
                  x={0}
                  y={-4}
                  textAnchor="middle"
                  className="text-[10.5px] font-bold"
                  fill={accentFill}
                >
                  {v.id} · {v.shortLabel}
                </text>
                <text
                  x={0}
                  y={10}
                  textAnchor="middle"
                  className="font-mono-tabular fill-slate-600 text-[9.5px]"
                >
                  ({v.pos.x.toFixed(2)}, {v.pos.y.toFixed(2)}) m
                </text>
              </g>
            </g>
          );
        })}
      </svg>

      {/* Brújula de Norte Real (esquina superior derecha) */}
      <div className="pointer-events-none absolute top-3 right-3 flex flex-col items-center rounded-xl border border-slate-200/90 bg-white/92 px-3 py-2.5 shadow-sm backdrop-blur-xs">
        <div className="relative flex h-16 w-16 items-center justify-center">
          <svg viewBox="-40 -40 80 80" className="h-16 w-16">
            <circle cx="0" cy="0" r="34" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <circle cx="0" cy="0" r="28" fill="none" stroke="#e2e8f0" strokeWidth="0.8" strokeDasharray="2 3" />
            <g transform={`rotate(${northRotationDeg.toFixed(2)})`}>
              {/* Punta Norte (rojo) */}
              <polygon points="0,-27 5.5,-2 -5.5,-2" fill="#dc2626" />
              {/* Punta Sur (pizarra) */}
              <polygon points="0,25 5.5,2 -5.5,2" fill="#94a3b8" />
              <circle cx="0" cy="0" r="3" fill="#ffffff" stroke="#334155" strokeWidth="1.5" />
              <text
                x="0"
                y="-29.5"
                textAnchor="middle"
                className="fill-red-700 text-[10px] font-black"
              >
                N
              </text>
              <text
                x="0"
                y="35"
                textAnchor="middle"
                className="fill-slate-400 text-[8px] font-bold"
              >
                S
              </text>
            </g>
          </svg>
        </div>
        <span className="mt-0.5 text-[10px] font-bold tracking-wide text-slate-700 uppercase">
          Norte Real
        </span>
        <span className="font-mono-tabular text-[10px] text-slate-500">
          Eje X: {frame.baselineAzimuthDeg.toFixed(1)}° {formatCardinalFromAzimuth(frame.baselineAzimuthDeg)}
        </span>
      </div>

      {/* HUD inferior izquierdo: Escala gráfica + Coordenadas del cursor */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200/90 bg-white/92 px-3 py-2 shadow-xs backdrop-blur-xs">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[10px] font-medium text-slate-500">
            <span className="font-mono-tabular">0</span>
            <span className="font-mono-tabular font-semibold text-slate-700">
              {scaleBarMeters} m
            </span>
          </div>
          <div
            style={{ width: `${Math.round(scaleBarPx)}px` }}
            className="flex h-2 overflow-hidden rounded-xs border border-slate-700"
          >
            <div className="h-full w-1/2 bg-slate-800" />
            <div className="h-full w-1/2 bg-white" />
          </div>
        </div>

        <div className="h-6 w-px bg-slate-200" />

        <div className="font-mono-tabular text-[11px] text-slate-600">
          {hoverWorld ? (
            <>
              <span className="text-slate-400">Cursor:</span> X {hoverWorld.x.toFixed(2)} m · Y{' '}
              {hoverWorld.y.toFixed(2)} m
            </>
          ) : (
            <span className="text-slate-400">Arrastra vértices o usa rueda para zoom</span>
          )}
        </div>
      </div>

      {/* Controles de Zoom y Ajuste de vista (esquina inferior derecha) */}
      <div className="absolute right-3 bottom-3 flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 p-1 shadow-xs backdrop-blur-xs">
        <button
          type="button"
          onClick={() =>
            setCamera((prev) => ({ ...prev, pxPerMeter: Math.min(110, prev.pxPerMeter * 1.2) }))
          }
          title="Acercar"
          className="rounded-md p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() =>
            setCamera((prev) => ({ ...prev, pxPerMeter: Math.max(8, prev.pxPerMeter / 1.2) }))
          }
          title="Alejar"
          className="rounded-md p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <Minus className="h-4 w-4" />
        </button>
        <div className="h-4 w-px bg-slate-200" />
        <button
          type="button"
          onClick={() => fitToView()}
          title="Ajustar plano a la vista"
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span>Centrar</span>
        </button>
      </div>
    </div>
  );
}

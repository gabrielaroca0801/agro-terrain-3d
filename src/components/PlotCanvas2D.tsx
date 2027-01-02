import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, Maximize2, Minus, Plus, RotateCcw, X } from 'lucide-react';
import {
  formatCardinalFromAzimuth,
  getDownhillVectorLocal,
  getEffectiveSlopeStats,
  getTrueNorthVector,
  type ContourAnalysisResult,
  type FlowAnalysisResult,
  type LocalFrame,
  type ObstacleKind,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
  type TerrainObstacle,
  type TerrainSlopeConfig,
  type WaterLayerVisibility,
} from '../geo';
import type { PlantNode, PlantingLayoutResult } from '../layout';
import type { IrrigationDesignResult } from '../irrigation';
import type { TrellisStructureSummary } from '../structure';
import { getFieldWorkStatus, type FieldProgressMap } from '../ar';
import type { SnapStepM } from './HeaderBar';
import { MapLayersSheet, type ActiveMapBaseChoice } from './MapLayersSheet';

interface PlotCanvas2DProps {
  vertices: PlotVertex[];
  rawGpsLocalPoints: Point2D[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  p4SouthOffsetM: number;
  selectedVertexIndex: number | null;
  onSelectVertex: (idx: number | null) => void;
  onDragVertex: (idx: number, nextPos: Point2D) => void;
  // Capa de siembra (Paso 2)
  plantingLayout: PlantingLayoutResult;
  selectedPlantKey: string | null;
  onSelectPlant: (slotKey: string | null) => void;
  onTogglePlantActive: (slotKey: string) => void;
  onMovePlantTo: (slotKey: string, nextPos: Point2D) => void;
  onResetPlantOverride: (slotKey: string) => void;
  // Capa estructural (Paso 3)
  structure: TrellisStructureSummary;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
  // Realismo de terreno (Paso 5)
  slopeConfig: TerrainSlopeConfig;
  obstacles: TerrainObstacle[];
  placingObstacleKind: ObstacleKind | null;
  onPlaceObstacleAt: (pos: Point2D) => void;
  onMoveObstacleTo: (id: string, pos: Point2D) => void;
  // Capas y opciones
  showGrid: boolean;
  showDiagonals: boolean;
  showGpsReference: boolean;
  showPlants: boolean;
  showCanopies: boolean;
  showStructure: boolean;
  snapStepM: SnapStepM;
  fieldProgress?: FieldProgressMap;
  // Capas de Agua y Relieve (Bloque 6)
  contourAnalysis?: ContourAnalysisResult;
  flowAnalysis?: FlowAnalysisResult;
  waterLayers?: WaterLayerVisibility;
  // Red de Riego por Goteo e Ingeniería Estructural (Bloque 7)
  irrigation?: IrrigationDesignResult;
  showIrrigationNetwork?: boolean;
  isPlacingTank?: boolean;
  onPlaceTankAt?: (pos: Point2D) => void;
  unsafeSpanIds?: string[];
  unsafePostIds?: string[];
  onRegisterSvgGetter?: (getter: (() => SVGSVGElement | null) | null) => void;
  // Selector unificado de Mapas y Capas (siempre visible en 2D, incluso en Solo Plano)
  apiKeyVersion?: number;
  onSelectMapBase?: (next: ActiveMapBaseChoice) => void;
  onOpenApiKeys?: () => void;
  onChangeWaterLayers?: (patch: Partial<WaterLayerVisibility>) => void;
  onToggleIrrigationNetwork?: () => void;
}

interface Camera {
  centerX: number;
  centerY: number;
  pxPerMeter: number;
}

function snapValue(v: number, step: number): number {
  if (step <= 0) return v;
  return Math.round(v / step) * step;
}

function chooseScaleBarMeters(pxPerMeter: number): number {
  const safePxPerMeter = Number.isFinite(pxPerMeter) && pxPerMeter > 0.1 ? pxPerMeter : 24;
  const targetPx = 110;
  const rawMeters = targetPx / safePxPerMeter;
  const nice = [0.5, 1, 2, 5, 10, 20, 25, 50, 100];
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
  plantingLayout,
  selectedPlantKey,
  onSelectPlant,
  onTogglePlantActive,
  onMovePlantTo,
  onResetPlantOverride,
  structure,
  selectedPostId,
  onSelectPost,
  slopeConfig,
  obstacles,
  placingObstacleKind,
  onPlaceObstacleAt,
  onMoveObstacleTo,
  showGrid,
  showDiagonals,
  showGpsReference,
  showPlants,
  showCanopies,
  showStructure,
  snapStepM,
  fieldProgress,
  contourAnalysis,
  flowAnalysis,
  waterLayers,
  irrigation,
  showIrrigationNetwork = false,
  isPlacingTank = false,
  onPlaceTankAt,
  unsafeSpanIds,
  unsafePostIds,
  onRegisterSvgGetter,
  apiKeyVersion = 0,
  onSelectMapBase,
  onOpenApiKeys,
  onChangeWaterLayers,
  onToggleIrrigationNetwork,
}: PlotCanvas2DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!onRegisterSvgGetter) return;
    onRegisterSvgGetter(() => svgRef.current);
    return () => onRegisterSvgGetter(null);
  }, [onRegisterSvgGetter]);

  const [size, setSize] = useState({ width: 900, height: 640 });
  const safeSize = useMemo(
    () => ({
      width: Number.isFinite(size.width) && size.width >= 10 ? size.width : 900,
      height: Number.isFinite(size.height) && size.height >= 10 ? size.height : 640,
    }),
    [size.height, size.width],
  );

  // Encuadre base del lote + límites seguros de zoom (0.25x..20x) y pan alrededor del bounding box
  const baseFit = useMemo(() => {
    const { bounds } = metrics;
    const minX = Number.isFinite(bounds.minX) ? bounds.minX : 0;
    const maxX = Number.isFinite(bounds.maxX) ? bounds.maxX : 20;
    const minY = Number.isFinite(bounds.minY) ? bounds.minY : 0;
    const maxY = Number.isFinite(bounds.maxY) ? bounds.maxY : 15;
    const widthM = Math.max(1, maxX - minX);
    const heightM = Math.max(1, maxY - minY);
    const padM = Math.max(4.5, Math.min(12, Math.max(widthM, heightM) * 0.2));
    const spanX = Math.max(widthM + padM * 2, 12);
    const spanY = Math.max(heightM + padM * 2, 12);
    const rawFit = Math.min(safeSize.width / spanX, safeSize.height / spanY);
    const fitPxPerMeter = Number.isFinite(rawFit) && rawFit > 0
      ? Math.max(2, Math.min(120, rawFit))
      : 24;
    const minPxPerMeter = Math.max(0.5, fitPxPerMeter * 0.25);
    const maxPxPerMeter = Math.min(600, Math.max(120, fitPxPerMeter * 20));
    const panMarginX = Math.max(widthM * 1.5, 25);
    const panMarginY = Math.max(heightM * 1.5, 25);

    return {
      minX,
      maxX,
      minY,
      maxY,
      centerX: (minX + maxX) * 0.5,
      centerY: (minY + maxY) * 0.5,
      fitPxPerMeter,
      minPxPerMeter,
      maxPxPerMeter,
      panMinX: minX - panMarginX,
      panMaxX: maxX + panMarginX,
      panMinY: minY - panMarginY,
      panMaxY: maxY + panMarginY,
    };
  }, [metrics, safeSize.height, safeSize.width]);

  const sanitizeCamera = useCallback(
    (candidate: Camera, fallback?: Camera): Camera => {
      const fbCenterX =
        fallback && Number.isFinite(fallback.centerX) ? fallback.centerX : baseFit.centerX;
      const fbCenterY =
        fallback && Number.isFinite(fallback.centerY) ? fallback.centerY : baseFit.centerY;
      const fbScale =
        fallback && Number.isFinite(fallback.pxPerMeter) && fallback.pxPerMeter > 0
          ? fallback.pxPerMeter
          : baseFit.fitPxPerMeter;

      const rawScale =
        Number.isFinite(candidate.pxPerMeter) && candidate.pxPerMeter > 0
          ? candidate.pxPerMeter
          : fbScale;
      const pxPerMeter = Math.max(
        baseFit.minPxPerMeter,
        Math.min(baseFit.maxPxPerMeter, rawScale),
      );

      const rawCx = Number.isFinite(candidate.centerX) ? candidate.centerX : fbCenterX;
      const rawCy = Number.isFinite(candidate.centerY) ? candidate.centerY : fbCenterY;
      const centerX = Math.max(baseFit.panMinX, Math.min(baseFit.panMaxX, rawCx));
      const centerY = Math.max(baseFit.panMinY, Math.min(baseFit.panMaxY, rawCy));

      return { centerX, centerY, pxPerMeter };
    },
    [baseFit],
  );

  const [camera, setCamera] = useState<Camera>({
    centerX: 13,
    centerY: 8.5,
    pxPerMeter: 24,
  });
  const cameraRef = useRef<Camera>(camera);
  cameraRef.current = camera;
  const hasAutoFittedRef = useRef(false);

  const [draggingVertexIdx, setDraggingVertexIdx] = useState<number | null>(null);
  const [draggingPlantKey, setDraggingPlantKey] = useState<string | null>(null);
  const [draggingObstacleId, setDraggingObstacleId] = useState<string | null>(null);
  const plantDragOriginRef = useRef<{ sx: number; sy: number; moved: boolean } | null>(null);

  const [isPanning, setIsPanning] = useState(false);
  const activePointersRef = useRef<Map<number, Point2D>>(new Map());
  const panStartRef = useRef<{
    pointerId: number;
    sx: number;
    sy: number;
    cx: number;
    cy: number;
  } | null>(null);
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    startCam: Camera;
  } | null>(null);
  const [hoverWorld, setHoverWorld] = useState<Point2D | null>(null);

  const safeCamera = useMemo(() => sanitizeCamera(camera), [camera, sanitizeCamera]);

  const fitToView = useCallback(
    (targetWidth = safeSize.width, targetHeight = safeSize.height) => {
      const w = Number.isFinite(targetWidth) && targetWidth >= 10 ? targetWidth : safeSize.width;
      const h = Number.isFinite(targetHeight) && targetHeight >= 10 ? targetHeight : safeSize.height;
      const { bounds } = metrics;
      const minX = Number.isFinite(bounds.minX) ? bounds.minX : 0;
      const maxX = Number.isFinite(bounds.maxX) ? bounds.maxX : 20;
      const minY = Number.isFinite(bounds.minY) ? bounds.minY : 0;
      const maxY = Number.isFinite(bounds.maxY) ? bounds.maxY : 15;
      const widthM = Math.max(1, maxX - minX);
      const heightM = Math.max(1, maxY - minY);
      const padM = Math.max(4.5, Math.min(12, Math.max(widthM, heightM) * 0.2));
      const spanX = Math.max(widthM + padM * 2, 12);
      const spanY = Math.max(heightM + padM * 2, 12);
      const rawScale = Math.min(w / spanX, h / spanY);
      const pxPerMeter = Number.isFinite(rawScale) && rawScale > 0
        ? Math.max(2, Math.min(120, rawScale))
        : 24;

      activePointersRef.current.clear();
      panStartRef.current = null;
      pinchStartRef.current = null;
      setIsPanning(false);
      setDraggingVertexIdx(null);
      setDraggingObstacleId(null);
      setDraggingPlantKey(null);
      plantDragOriginRef.current = null;

      setCamera({
        centerX: (minX + maxX) * 0.5,
        centerY: (minY + maxY) * 0.5,
        pxPerMeter,
      });
    },
    [metrics, safeSize.height, safeSize.width],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (
        !rect ||
        !Number.isFinite(rect.width) ||
        !Number.isFinite(rect.height) ||
        rect.width < 10 ||
        rect.height < 10
      ) {
        return;
      }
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
    (pt: Point2D): Point2D => {
      const px = Number.isFinite(pt.x) ? pt.x : 0;
      const py = Number.isFinite(pt.y) ? pt.y : 0;
      return {
        x: safeSize.width * 0.5 + (px - safeCamera.centerX) * safeCamera.pxPerMeter,
        y: safeSize.height * 0.5 + (py - safeCamera.centerY) * safeCamera.pxPerMeter,
      };
    },
    [safeCamera.centerX, safeCamera.centerY, safeCamera.pxPerMeter, safeSize.height, safeSize.width],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => {
      const safeSx = Number.isFinite(sx) ? sx : safeSize.width * 0.5;
      const safeSy = Number.isFinite(sy) ? sy : safeSize.height * 0.5;
      return {
        x: safeCamera.centerX + (safeSx - safeSize.width * 0.5) / safeCamera.pxPerMeter,
        y: safeCamera.centerY + (safeSy - safeSize.height * 0.5) / safeCamera.pxPerMeter,
      };
    },
    [safeCamera.centerX, safeCamera.centerY, safeCamera.pxPerMeter, safeSize.height, safeSize.width],
  );

  /**
   * Convierte coordenadas de puntero en pantalla (`clientX`, `clientY`) a unidades exactas
   * del `viewBox` SVG aplicando la relación `viewBoxWidth / containerRect.width`.
   */
  const getLocalPointer = useCallback(
    (clientX: number, clientY: number): Point2D | null => {
      const rect = svgRef.current?.getBoundingClientRect();
      if (
        !rect ||
        !Number.isFinite(rect.width) ||
        !Number.isFinite(rect.height) ||
        rect.width < 1 ||
        rect.height < 1
      ) {
        return null;
      }
      const scaleX = safeSize.width / rect.width;
      const scaleY = safeSize.height / rect.height;
      const x = (clientX - rect.left) * scaleX;
      const y = (clientY - rect.top) * scaleY;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x, y };
    },
    [safeSize.height, safeSize.width],
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const ptr = getLocalPointer(e.clientX, e.clientY);
      if (!ptr) return;
      const worldBefore = screenToWorld(ptr.x, ptr.y);
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;

      setCamera((prev) => {
        const current = sanitizeCamera(prev);
        const nextScale = Math.max(
          baseFit.minPxPerMeter,
          Math.min(baseFit.maxPxPerMeter, current.pxPerMeter * factor),
        );
        const nextCenterX = worldBefore.x - (ptr.x - safeSize.width * 0.5) / nextScale;
        const nextCenterY = worldBefore.y - (ptr.y - safeSize.height * 0.5) / nextScale;
        return sanitizeCamera(
          {
            centerX: nextCenterX,
            centerY: nextCenterY,
            pxPerMeter: nextScale,
          },
          current,
        );
      });
    },
    [baseFit.maxPxPerMeter, baseFit.minPxPerMeter, getLocalPointer, safeSize.height, safeSize.width, sanitizeCamera, screenToWorld],
  );

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const ptr = getLocalPointer(e.clientX, e.clientY);
    if (!ptr) return;

    if (activePointersRef.current.size === 0) {
      if (isPlacingTank && onPlaceTankAt) {
        const worldPt = screenToWorld(ptr.x, ptr.y);
        if (Number.isFinite(worldPt.x) && Number.isFinite(worldPt.y)) {
          onPlaceTankAt({
            x: snapValue(worldPt.x, 0.1),
            y: snapValue(worldPt.y, 0.1),
          });
        }
        return;
      }
      if (placingObstacleKind) {
        const worldPt = screenToWorld(ptr.x, ptr.y);
        if (Number.isFinite(worldPt.x) && Number.isFinite(worldPt.y)) {
          onPlaceObstacleAt({
            x: snapValue(worldPt.x, 0.1),
            y: snapValue(worldPt.y, 0.1),
          });
        }
        return;
      }
    }

    activePointersRef.current.set(e.pointerId, ptr);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // WebView puede rechazar capture si el puntero ya cerró
    }

    if (activePointersRef.current.size === 1) {
      const currCam = sanitizeCamera(cameraRef.current);
      pinchStartRef.current = null;
      panStartRef.current = {
        pointerId: e.pointerId,
        sx: ptr.x,
        sy: ptr.y,
        cx: currCam.centerX,
        cy: currCam.centerY,
      };
      setIsPanning(true);
    } else if (activePointersRef.current.size >= 2) {
      // Transición a pinch-zoom con 2 dedos: cancelar arrastres de elementos y fijar base
      setDraggingVertexIdx(null);
      setDraggingObstacleId(null);
      setDraggingPlantKey(null);
      plantDragOriginRef.current = null;
      panStartRef.current = null;
      setIsPanning(false);

      const pts = Array.from(activePointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (Number.isFinite(dist) && dist >= 1) {
        pinchStartRef.current = {
          dist,
          midX: (p1.x + p2.x) * 0.5,
          midY: (p1.y + p2.y) * 0.5,
          startCam: sanitizeCamera(cameraRef.current),
        };
      } else {
        pinchStartRef.current = null;
      }
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const ptr = getLocalPointer(e.clientX, e.clientY);
    if (!ptr) return;

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, ptr);
    }

    // Pinch-zoom táctil con 2 dedos (con protección anti división por cero < 1 px y NaN)
    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const currDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const currMidX = (p1.x + p2.x) * 0.5;
      const currMidY = (p1.y + p2.y) * 0.5;

      if (!Number.isFinite(currDist) || currDist < 1) {
        return;
      }

      if (!pinchStartRef.current) {
        pinchStartRef.current = {
          dist: currDist,
          midX: currMidX,
          midY: currMidY,
          startCam: sanitizeCamera(cameraRef.current),
        };
        return;
      }

      const start = pinchStartRef.current;
      if (!Number.isFinite(start.dist) || start.dist < 1) return;

      const scaleRatio = currDist / start.dist;
      if (!Number.isFinite(scaleRatio) || scaleRatio <= 0) return;

      const startCam = start.startCam;
      const anchorWorldX =
        startCam.centerX + (start.midX - safeSize.width * 0.5) / startCam.pxPerMeter;
      const anchorWorldY =
        startCam.centerY + (start.midY - safeSize.height * 0.5) / startCam.pxPerMeter;
      const nextScale = Math.max(
        baseFit.minPxPerMeter,
        Math.min(baseFit.maxPxPerMeter, startCam.pxPerMeter * scaleRatio),
      );
      const nextCenterX = anchorWorldX - (currMidX - safeSize.width * 0.5) / nextScale;
      const nextCenterY = anchorWorldY - (currMidY - safeSize.height * 0.5) / nextScale;

      if (
        Number.isFinite(nextCenterX) &&
        Number.isFinite(nextCenterY) &&
        Number.isFinite(nextScale)
      ) {
        setCamera((prev) =>
          sanitizeCamera(
            { centerX: nextCenterX, centerY: nextCenterY, pxPerMeter: nextScale },
            prev,
          ),
        );
      }
      return;
    }

    const w = screenToWorld(ptr.x, ptr.y);
    if (!Number.isFinite(w.x) || !Number.isFinite(w.y)) return;
    setHoverWorld(w);

    if (draggingVertexIdx !== null) {
      onDragVertex(draggingVertexIdx, {
        x: snapValue(w.x, snapStepM),
        y: snapValue(w.y, snapStepM),
      });
      return;
    }

    if (draggingObstacleId !== null) {
      onMoveObstacleTo(draggingObstacleId, {
        x: snapValue(w.x, 0.1),
        y: snapValue(w.y, 0.1),
      });
      return;
    }

    if (draggingPlantKey !== null) {
      const origin = plantDragOriginRef.current;
      // Umbral pequeño de 4px para distinguir clic de arrastre manual en centímetros
      if (origin && !origin.moved && Math.hypot(ptr.x - origin.sx, ptr.y - origin.sy) < 4) {
        return;
      }
      if (origin) origin.moved = true;
      // Ajuste fino de plantas a 5 cm (0.05 m) para esquivar piedras o troncos con precisión
      onMovePlantTo(draggingPlantKey, {
        x: snapValue(w.x, 0.05),
        y: snapValue(w.y, 0.05),
      });
      return;
    }

    const panStart = panStartRef.current;
    if (isPanning && panStart && panStart.pointerId === e.pointerId) {
      const currScale = sanitizeCamera(cameraRef.current).pxPerMeter;
      const dxWorld = (ptr.x - panStart.sx) / currScale;
      const dyWorld = (ptr.y - panStart.sy) / currScale;
      const nextCx = panStart.cx - dxWorld;
      const nextCy = panStart.cy - dyWorld;
      if (Number.isFinite(nextCx) && Number.isFinite(nextCy)) {
        setCamera((prev) =>
          sanitizeCamera({ ...prev, centerX: nextCx, centerY: nextCy }, prev),
        );
      }
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    activePointersRef.current.delete(e.pointerId);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignorar si el puntero ya no está capturado
    }

    // Transición limpia de 2 dedos -> 1 dedo: reiniciar base de pan en el puntero restante
    if (activePointersRef.current.size === 1) {
      pinchStartRef.current = null;
      const [remId, remPtr] = Array.from(activePointersRef.current.entries())[0];
      const currCam = sanitizeCamera(cameraRef.current);
      panStartRef.current = {
        pointerId: remId,
        sx: remPtr.x,
        sy: remPtr.y,
        cx: currCam.centerX,
        cy: currCam.centerY,
      };
      setIsPanning(true);
      return;
    }

    if (activePointersRef.current.size === 0) {
      pinchStartRef.current = null;
      if (draggingVertexIdx !== null) {
        setDraggingVertexIdx(null);
      }
      if (draggingObstacleId !== null) {
        setDraggingObstacleId(null);
      }
      if (draggingPlantKey !== null) {
        setDraggingPlantKey(null);
        plantDragOriginRef.current = null;
      }
      if (isPanning || panStartRef.current) {
        setIsPanning(false);
        panStartRef.current = null;
      }
    }
  };

  const handleVertexPointerDown = (idx: number, e: React.PointerEvent<SVGGElement>) => {
    e.stopPropagation();
    onSelectVertex(idx);
    onSelectPlant(null);
    setDraggingVertexIdx(idx);
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignorar
    }
  };

  const handlePlantPointerDown = (plant: PlantNode, e: React.PointerEvent<SVGGElement>) => {
    e.stopPropagation();
    const ptr = getLocalPointer(e.clientX, e.clientY);
    onSelectPlant(plant.slotKey);
    onSelectVertex(null);
    setDraggingPlantKey(plant.slotKey);
    if (ptr) {
      plantDragOriginRef.current = { sx: ptr.x, sy: ptr.y, moved: false };
    }
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignorar
    }
  };

  const gridLines = useMemo(() => {
    const topLeft = screenToWorld(0, 0);
    const bottomRight = screenToWorld(safeSize.width, safeSize.height);
    if (
      !Number.isFinite(topLeft.x) ||
      !Number.isFinite(topLeft.y) ||
      !Number.isFinite(bottomRight.x) ||
      !Number.isFinite(bottomRight.y)
    ) {
      return { xs: [] as number[], ys: [] as number[] };
    }
    const minX = Math.floor(topLeft.x) - 1;
    const maxX = Math.ceil(bottomRight.x) + 1;
    const minY = Math.floor(topLeft.y) - 1;
    const maxY = Math.ceil(bottomRight.y) + 1;

    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const stepX = spanX > 220 ? 5 : 1;
    const stepY = spanY > 220 ? 5 : 1;
    const startX = stepX > 1 ? Math.floor(minX / stepX) * stepX : minX;
    const startY = stepY > 1 ? Math.floor(minY / stepY) * stepY : minY;

    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = startX; x <= maxX && xs.length < 260; x += stepX) xs.push(x);
    for (let y = startY; y <= maxY && ys.length < 260; y += stepY) ys.push(y);
    return { xs, ys };
  }, [safeSize.height, safeSize.width, screenToWorld]);

  const screenPoints = useMemo(
    () => vertices.map((v) => worldToScreen(v.pos)),
    [vertices, worldToScreen],
  );
  const rawGpsScreenPoints = useMemo(
    () => rawGpsLocalPoints.map((p) => worldToScreen(p)),
    [rawGpsLocalPoints, worldToScreen],
  );
  const insetScreenRings = useMemo(
    () => plantingLayout.insetPolygons.map((ring) => ring.map((p) => worldToScreen(p))),
    [plantingLayout.insetPolygons, worldToScreen],
  );
  const kinkScreenPoints = useMemo(
    () => metrics.kinkPointsLocal.map((p) => worldToScreen(p)),
    [metrics.kinkPointsLocal, worldToScreen],
  );

  const polygonPointsAttr = screenPoints
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' ');
  const rawPolygonPointsAttr = rawGpsScreenPoints
    .map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    .join(' ');

  const originScreen = worldToScreen({ x: 0, y: 0 });
  const centroidScreen = worldToScreen(metrics.centroid);

  const trueNorth = useMemo(() => getTrueNorthVector(frame), [frame]);
  const northRotationDeg = (Math.atan2(trueNorth.y, trueNorth.x) * 180) / Math.PI + 90;
  const effectiveSlope = useMemo(() => getEffectiveSlopeStats(slopeConfig), [slopeConfig]);
  const downhillVec = useMemo(
    () => getDownhillVectorLocal(effectiveSlope.fallAzimuthDeg, frame),
    [effectiveSlope.fallAzimuthDeg, frame],
  );
  const downhillRotationDeg = (Math.atan2(downhillVec.y, downhillVec.x) * 180) / Math.PI + 90;

  const scaleBarMeters = chooseScaleBarMeters(safeCamera.pxPerMeter);
  const scaleBarPx = Math.max(24, Math.min(220, scaleBarMeters * safeCamera.pxPerMeter));

  const p4DeltaFromRaw = useMemo(() => {
    if (vertices.length !== 4 || rawGpsLocalPoints.length !== 4) return 0;
    const curr = vertices[3]?.pos;
    const raw = rawGpsLocalPoints[3];
    if (!curr || !raw) return 0;
    return Math.hypot(curr.x - raw.x, curr.y - raw.y);
  }, [rawGpsLocalPoints, vertices]);

  const selectedPlant = useMemo(
    () => plantingLayout.plants.find((p) => p.slotKey === selectedPlantKey) ?? null,
    [plantingLayout.plants, selectedPlantKey],
  );

  const atRiskPlantSet = useMemo(
    () => new Set(flowAnalysis?.atRiskPlantSlotKeys ?? []),
    [flowAnalysis?.atRiskPlantSlotKeys],
  );
  const unsafeSpanSet = useMemo(() => new Set(unsafeSpanIds ?? []), [unsafeSpanIds]);
  const unsafePostSet = useMemo(() => new Set(unsafePostIds ?? []), [unsafePostIds]);

  const isClockwise = metrics.signedArea >= 0;
  const canopyRadiusPx = plantingLayout.config.canopyRadiusM * safeCamera.pxPerMeter;
  const safeViewBox = `0 0 ${safeSize.width} ${safeSize.height}`;

  return (
    <div
      ref={containerRef}
      style={{ touchAction: 'none' }}
      className="relative h-full w-full overflow-hidden bg-[#f7faf7] touch-none select-none"
    >
      <svg
        ref={svgRef}
        width={safeSize.width}
        height={safeSize.height}
        viewBox={safeViewBox}
        style={{ touchAction: 'none' }}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onLostPointerCapture={handleCanvasPointerUp}
        onPointerLeave={() => setHoverWorld(null)}
        className={`block h-full w-full touch-none select-none ${
          draggingVertexIdx !== null || draggingPlantKey !== null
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
              strokeOpacity="0.06"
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
          <marker
            id="arrow-hydro-flow"
            viewBox="0 0 10 10"
            refX="7"
            refY="5"
            markerWidth="5.5"
            markerHeight="5.5"
            orient="auto"
          >
            <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0284c7" />
          </marker>
        </defs>

        {/* Cuadrícula de 1 metro y líneas mayores cada 5 metros */}
        {showGrid && (
          <g className="pointer-events-none">
            {gridLines.xs.map((x) => {
              const sx = worldToScreen({ x, y: 0 }).x;
              const isMajor = x % 5 === 0;
              const isAxis = x === 0;
              if (!isMajor && safeCamera.pxPerMeter < 10) return null;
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
              if (!isMajor && safeCamera.pxPerMeter < 10) return null;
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

        {/* Contorno de referencia GPS original */}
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
          fill={metrics.isSelfIntersecting ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.08)'}
          stroke={metrics.isSelfIntersecting ? '#dc2626' : '#047857'}
          strokeWidth={2.5}
          strokeLinejoin="round"
        />
        <polygon
          points={polygonPointsAttr}
          fill="url(#plot-hatch)"
          className="pointer-events-none"
        />

        {/* CAPAS HIDROLÓGICAS Y DE RELIEVE (Bloque 6): Encharcamiento, Curvas de Nivel y Flujo D8 */}
        {waterLayers?.showWaterlogging && flowAnalysis && !flowAnalysis.isFlatTerrain && (
          <g className="pointer-events-none">
            {flowAnalysis.waterloggingCells.map((cell) => {
              const ptsAttr = cell.cornersLocal
                .map((c) => {
                  const s = worldToScreen(c);
                  return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                })
                .join(' ');
              const fill =
                cell.risk === 'high'
                  ? 'rgba(220, 38, 38, 0.32)'
                  : cell.risk === 'medium'
                    ? 'rgba(37, 99, 235, 0.28)'
                    : 'rgba(56, 189, 248, 0.16)';
              const stroke =
                cell.risk === 'high'
                  ? 'rgba(185, 28, 28, 0.55)'
                  : cell.risk === 'medium'
                    ? 'rgba(29, 78, 216, 0.4)'
                    : 'none';
              return (
                <polygon
                  key={cell.id}
                  points={ptsAttr}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={cell.risk === 'high' ? 1 : 0.6}
                />
              );
            })}

            {/* Zanjas de drenaje sugeridas (línea punteada azul) */}
            {flowAnalysis.drainageTrenches.map((trench) => {
              const ptsAttr = trench.pointsLocal
                .map((p) => {
                  const s = worldToScreen(p);
                  return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <polyline
                  key={trench.id}
                  points={ptsAttr}
                  fill="none"
                  stroke="#0369a1"
                  strokeWidth={2.6}
                  strokeDasharray="7 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}
          </g>
        )}

        {waterLayers?.showContours && contourAnalysis && !contourAnalysis.isFlatTerrain && (
          <g className="pointer-events-none">
            {contourAnalysis.contours.map((ctr, idx) => {
              const ptsAttr = ctr.points
                .map((p) => {
                  const s = worldToScreen({ x: p.x, y: p.y });
                  return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                })
                .join(' ');
              const lbl = worldToScreen({ x: ctr.labelPoint.x, y: ctr.labelPoint.y });
              const showLabel = ctr.isMajor || idx % 2 === 0;
              return (
                <g key={ctr.id}>
                  <polyline
                    points={ptsAttr}
                    fill="none"
                    stroke={ctr.isMajor ? '#92400e' : '#b45309'}
                    strokeOpacity={ctr.isMajor ? 0.85 : 0.55}
                    strokeWidth={ctr.isMajor ? 1.7 : 1.0}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {showLabel && safeCamera.pxPerMeter >= 12 && (
                    <g transform={`translate(${lbl.x.toFixed(1)}, ${lbl.y.toFixed(1)})`}>
                      <rect
                        x={-21}
                        y={-6.5}
                        width={42}
                        height={13}
                        rx={3}
                        fill="rgba(255, 251, 235, 0.9)"
                        stroke="#d97706"
                        strokeOpacity={0.55}
                        strokeWidth={0.7}
                      />
                      <text
                        x={0}
                        y={3}
                        textAnchor="middle"
                        className="font-mono-tabular fill-amber-950 text-[8.5px] font-bold"
                      >
                        {ctr.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {waterLayers?.showFlowVectors && flowAnalysis && !flowAnalysis.isFlatTerrain && (
          <g className="pointer-events-none">
            {flowAnalysis.flowVectors.map((fv) => {
              const lenM = 0.85 + fv.intensity * 1.15;
              const start = worldToScreen({ x: fv.x - fv.dx * lenM * 0.35, y: fv.y - fv.dy * lenM * 0.35 });
              const end = worldToScreen({ x: fv.x + fv.dx * lenM * 0.65, y: fv.y + fv.dy * lenM * 0.65 });
              return (
                <line
                  key={fv.id}
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke="#0284c7"
                  strokeOpacity={0.6 + fv.intensity * 0.38}
                  strokeWidth={1.3 + fv.intensity * 1.1}
                  strokeLinecap="round"
                  markerEnd="url(#arrow-hydro-flow)"
                />
              );
            })}
          </g>
        )}

        {/* Polígono(s) interior(es) de retiro perimetral (turf.buffer negativo — soporta L/U) */}
        {showPlants &&
          insetScreenRings.map((ring, rIdx) => {
            if (ring.length < 3) return null;
            const attr = ring.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
            return (
              <polygon
                key={`inset-ring-${rIdx}`}
                points={attr}
                fill="rgba(16, 185, 129, 0.04)"
                stroke="#0d9488"
                strokeOpacity={0.6}
                strokeWidth={1.3}
                strokeDasharray="4 4"
                className="pointer-events-none"
              />
            );
          })}

        {/* Marcadores rojos exactos de cruces de bordes detectados por turf.kinks */}
        {kinkScreenPoints.map((kp, idx) => (
          <g key={`kink-${idx}`} className="pointer-events-none">
            <circle
              cx={kp.x}
              cy={kp.y}
              r={12}
              fill="rgba(239, 68, 68, 0.25)"
              stroke="#dc2626"
              strokeWidth={2}
            />
            <line x1={kp.x - 5} y1={kp.y - 5} x2={kp.x + 5} y2={kp.y + 5} stroke="#b91c1c" strokeWidth={2.2} />
            <line x1={kp.x + 5} y1={kp.y - 5} x2={kp.x - 5} y2={kp.y + 5} stroke="#b91c1c" strokeWidth={2.2} />
          </g>
        ))}

        {/* Diagonales de triangulación (P1-P3 y P2-P4) */}
        {showDiagonals &&
          metrics.diagonals.map((diag, idx) => {
            const pFrom = screenPoints[diag.fromIndex];
            const pTo = screenPoints[diag.toIndex];
            if (!pFrom || !pTo) return null;
            const labelX = pFrom.x + (pTo.x - pFrom.x) * (idx === 0 ? 0.24 : 0.76);
            const labelY = pFrom.y + (pTo.y - pFrom.y) * (idx === 0 ? 0.24 : 0.76);
            return (
              <g key={diag.id} className="pointer-events-none">
                <line
                  x1={pFrom.x}
                  y1={pFrom.y}
                  x2={pTo.x}
                  y2={pTo.y}
                  stroke="#64748b"
                  strokeWidth={1.1}
                  strokeDasharray="5 5"
                  opacity={showPlants ? 0.4 : 0.7}
                />
                {!showPlants && (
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
                )}
              </g>
            );
          })}

        {/* CAPA DE SIEMBRA (Paso 2): Líneas de surcos, copas adultas, alertas y plantas numeradas */}
        {showPlants && !metrics.isSelfIntersecting && (
          <g>
            {/* Guías sutiles de surcos por cultivo */}
            <g className="pointer-events-none">
              {plantingLayout.rows.map((row) => {
                if (row.points.length < 2) return null;
                const first = worldToScreen(row.points[0]);
                const last = worldToScreen(row.points[row.points.length - 1]);
                const strokeColor = row.species === 'maracuya' ? '#16a34a' : '#9333ea';
                return (
                  <line
                    key={`row-line-${row.rowIndex}`}
                    x1={first.x}
                    y1={first.y}
                    x2={last.x}
                    y2={last.y}
                    stroke={strokeColor}
                    strokeOpacity={0.28}
                    strokeWidth={1.3}
                    strokeDasharray="3 4"
                  />
                );
              })}
            </g>

            {/* Círculos semitransparentes de copa adulta */}
            {showCanopies && (
              <g className="pointer-events-none">
                {plantingLayout.plants.map((plant) => {
                  if (!plant.active) return null;
                  const sp = worldToScreen(plant.pos);
                  const isDanger = plant.overlapSeverity === 'danger';
                  const isWarn = plant.overlapSeverity === 'warning';
                  const isMaracuya = plant.species === 'maracuya';

                  const fill = isDanger
                    ? 'rgba(239, 68, 68, 0.22)'
                    : isWarn
                      ? 'rgba(245, 158, 11, 0.20)'
                      : isMaracuya
                        ? 'rgba(34, 197, 94, 0.14)'
                        : 'rgba(168, 85, 247, 0.14)';

                  const stroke = isDanger
                    ? '#dc2626'
                    : isWarn
                      ? '#d97706'
                      : isMaracuya
                        ? '#16a34a'
                        : '#9333ea';

                  return (
                    <circle
                      key={`canopy-${plant.slotKey}`}
                      cx={sp.x}
                      cy={sp.y}
                      r={canopyRadiusPx}
                      fill={fill}
                      stroke={stroke}
                      strokeOpacity={isDanger || isWarn ? 0.85 : 0.42}
                      strokeWidth={isDanger ? 1.8 : isWarn ? 1.5 : 1}
                      strokeDasharray={isDanger || isWarn ? '4 3' : undefined}
                    />
                  );
                })}
              </g>
            )}

            {/* Conectores visuales de alerta entre pares con distancia < 2.3 m */}
            <g className="pointer-events-none">
              {plantingLayout.overlaps.map((ov) => {
                const pA = worldToScreen(ov.posA);
                const pB = worldToScreen(ov.posB);
                const mx = (pA.x + pB.x) * 0.5;
                const my = (pA.y + pB.y) * 0.5;
                const isDanger = ov.severity === 'danger';
                return (
                  <g key={`ov-${ov.plantAKey}-${ov.plantBKey}`}>
                    <line
                      x1={pA.x}
                      y1={pA.y}
                      x2={pB.x}
                      y2={pB.y}
                      stroke={isDanger ? '#dc2626' : '#d97706'}
                      strokeWidth={isDanger ? 2.1 : 1.7}
                      strokeDasharray="3 2"
                    />
                    {safeCamera.pxPerMeter >= 18 && (
                      <g transform={`translate(${mx}, ${my})`}>
                        <rect
                          x={-19}
                          y={-7.5}
                          width={38}
                          height={15}
                          rx={4}
                          fill={isDanger ? '#fef2f2' : '#fffbeb'}
                          stroke={isDanger ? '#dc2626' : '#d97706'}
                          strokeWidth={0.9}
                        />
                        <text
                          x={0}
                          y={3}
                          textAnchor="middle"
                          className={`font-mono-tabular text-[8.5px] font-bold ${
                            isDanger ? 'fill-red-700' : 'fill-amber-800'
                          }`}
                        >
                          {ov.distanceM.toFixed(2)}m
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Nodos interactivos de cada planta (M-01, M-02... / G-01...) */}
            {plantingLayout.plants.map((plant) => {
              const sp = worldToScreen(plant.pos);
              const baseSp = worldToScreen(plant.basePos);
              const isSelected = selectedPlantKey === plant.slotKey;
              const isMaracuya = plant.species === 'maracuya';
              const isDanger = plant.active && plant.overlapSeverity === 'danger';
              const isWarn = plant.active && plant.overlapSeverity === 'warning';
              const workStatus = fieldProgress
                ? getFieldWorkStatus(fieldProgress, plant.code)
                : 'pending';

              const stemColor = !plant.active
                ? '#94a3b8'
                : isDanger
                  ? '#dc2626'
                  : isWarn
                    ? '#d97706'
                    : isMaracuya
                      ? '#15803d'
                      : '#7e22ce';

              return (
                <g
                  key={`plant-${plant.slotKey}`}
                  onPointerDown={(e) => handlePlantPointerDown(plant, e)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onTogglePlantActive(plant.slotKey);
                  }}
                  className="cursor-pointer"
                >
                  {/* Guía de desplazamiento manual si fue movida */}
                  {plant.isMoved && (
                    <g className="pointer-events-none">
                      <line
                        x1={baseSp.x}
                        y1={baseSp.y}
                        x2={sp.x}
                        y2={sp.y}
                        stroke="#475569"
                        strokeWidth={1.1}
                        strokeDasharray="2 2"
                      />
                      <circle cx={baseSp.x} cy={baseSp.y} r={2.2} fill="#64748b" />
                    </g>
                  )}

                  {/* Halo de alerta radicular / encharcamiento (Bloque 6) */}
                  {waterLayers?.showWaterlogging &&
                    plant.active &&
                    atRiskPlantSet.has(plant.slotKey) && (
                      <circle
                        cx={sp.x}
                        cy={sp.y}
                        r={12.5}
                        fill="rgba(239, 68, 68, 0.22)"
                        stroke="#dc2626"
                        strokeWidth={2}
                        strokeDasharray="3 2"
                        className="pointer-events-none"
                      />
                    )}

                  {/* Anillo de selección */}
                  {isSelected && (
                    <circle
                      cx={sp.x}
                      cy={sp.y}
                      r={13}
                      fill={stemColor}
                      fillOpacity={0.18}
                      stroke={stemColor}
                      strokeWidth={1.6}
                    />
                  )}

                  {/* Tronco / punto exacto de siembra */}
                  {plant.active ? (
                    <>
                      <circle
                        cx={sp.x}
                        cy={sp.y}
                        r={isSelected ? 6.5 : 5.2}
                        fill={stemColor}
                        stroke="#ffffff"
                        strokeWidth={1.8}
                      />
                      <circle cx={sp.x} cy={sp.y} r={1.6} fill="#ffffff" />
                      {workStatus === 'marked' && (
                        <circle
                          cx={sp.x}
                          cy={sp.y}
                          r={8.5}
                          fill="none"
                          stroke="#f59e0b"
                          strokeWidth={2}
                          strokeDasharray="2.5 2"
                          className="pointer-events-none"
                        />
                      )}
                      {workStatus === 'done' && (
                        <g className="pointer-events-none" transform={`translate(${sp.x + 5.5}, ${sp.y - 5.5})`}>
                          <circle r={4.2} fill="#16a34a" stroke="#ffffff" strokeWidth={1.1} />
                          <path
                            d="M -1.8 0 L -0.4 1.5 L 2 -1.4"
                            fill="none"
                            stroke="#ffffff"
                            strokeWidth={1.2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </g>
                      )}
                    </>
                  ) : (
                    <g>
                      <circle
                        cx={sp.x}
                        cy={sp.y}
                        r={6}
                        fill="#f8fafc"
                        stroke="#94a3b8"
                        strokeWidth={1.4}
                        strokeDasharray="2 2"
                      />
                      <line
                        x1={sp.x - 3}
                        y1={sp.y - 3}
                        x2={sp.x + 3}
                        y2={sp.y + 3}
                        stroke="#94a3b8"
                        strokeWidth={1.4}
                      />
                      <line
                        x1={sp.x + 3}
                        y1={sp.y - 3}
                        x2={sp.x - 3}
                        y2={sp.y + 3}
                        stroke="#94a3b8"
                        strokeWidth={1.4}
                      />
                    </g>
                  )}

                  {/* Código numerado (M-01, M-02... / G-01...) */}
                  {safeCamera.pxPerMeter >= 14 && (
                    <g
                      transform={`translate(${sp.x}, ${sp.y + 13})`}
                      className="pointer-events-none"
                    >
                      <rect
                        x={-16}
                        y={-6.5}
                        width={32}
                        height={13}
                        rx={3.5}
                        fill={plant.active ? 'rgba(255,255,255,0.9)' : 'rgba(241,245,249,0.82)'}
                        stroke={isSelected ? stemColor : '#cbd5e1'}
                        strokeWidth={isSelected ? 1.1 : 0.7}
                      />
                      <text
                        x={0}
                        y={3}
                        textAnchor="middle"
                        className="font-mono-tabular text-[8.5px] font-bold"
                        fill={plant.active ? stemColor : '#94a3b8'}
                      >
                        {plant.code}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* CAPA DE RED DE RIEGO POR GOTEO 2D (Bloque 7): Matriz, Laterales, Goteros y Tanque */}
        {showIrrigationNetwork && irrigation && !metrics.isSelfIntersecting && (
          <g className="pointer-events-none">
            {/* Mangueras laterales por surco (azul cielo) */}
            {irrigation.laterals.map((lat) => {
              if (lat.pointsLocal.length < 2) return null;
              const pts = lat.pointsLocal
                .map((p) => {
                  const s = worldToScreen(p);
                  return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <polyline
                  key={lat.id}
                  points={pts}
                  fill="none"
                  stroke="#0ea5e9"
                  strokeWidth={2.0}
                  strokeOpacity={0.9}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}

            {/* Tubería de alimentación y matriz perpendicular (azul intenso) */}
            {irrigation.feederLineLocal.length >= 2 && (
              <polyline
                points={irrigation.feederLineLocal
                  .map((p) => {
                    const s = worldToScreen(p);
                    return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                  })
                  .join(' ')}
                fill="none"
                stroke="#1d4ed8"
                strokeWidth={3.4}
                strokeLinecap="round"
              />
            )}
            {irrigation.headerLineLocal.length >= 2 && (
              <polyline
                points={irrigation.headerLineLocal
                  .map((p) => {
                    const s = worldToScreen(p);
                    return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                  })
                  .join(' ')}
                fill="none"
                stroke="#1d4ed8"
                strokeWidth={3.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Goteros sobre cada planta activa */}
            {irrigation.emitters.map((em) => {
              const s = worldToScreen(em.pos);
              return (
                <circle
                  key={`em-${em.plantSlotKey}`}
                  cx={s.x + 5}
                  cy={s.y + 5}
                  r={2.5}
                  fill="#0284c7"
                  stroke="#ffffff"
                  strokeWidth={0.9}
                />
              );
            })}

            {/* Ícono del Tanque de Agua */}
            {(() => {
              const ts = worldToScreen(irrigation.resolvedSourcePos);
              const tankLabel = `${irrigation.bom.recommendedTankLiters.toLocaleString('es-CO')}L · +${irrigation.config.tankElevationMeters.toFixed(1)}m`;
              return (
                <g transform={`translate(${ts.x.toFixed(1)}, ${ts.y.toFixed(1)})`}>
                  <circle
                    cx={0}
                    cy={0}
                    r={13}
                    fill="#1d4ed8"
                    fillOpacity={0.22}
                    stroke="#1d4ed8"
                    strokeWidth={2}
                  />
                  <circle
                    cx={0}
                    cy={0}
                    r={7.5}
                    fill="#2563eb"
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                  <text
                    x={0}
                    y={2.5}
                    textAnchor="middle"
                    className="fill-white text-[8px] font-black"
                  >
                    T
                  </text>
                  <g transform="translate(0, -21)">
                    <rect
                      x={-42}
                      y={-8}
                      width={84}
                      height={16}
                      rx={4}
                      fill="#1e3a8a"
                      fillOpacity={0.92}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      className="font-mono-tabular fill-white text-[8.5px] font-bold"
                    >
                      {tankLabel}
                    </text>
                  </g>
                </g>
              );
            })()}
          </g>
        )}

        {/* CAPA ESTRUCTURAL 2D (Paso 3): Malla secundaria, tensores, cables cal. 12 y postes numerados */}
        {showStructure && !metrics.isSelfIntersecting && (
          <g>
            {/* Malla secundaria 60 cm (guía fina de techo) */}
            <g className="pointer-events-none" opacity={0.28}>
              {structure.secondaryWires.map((w) => {
                const a = worldToScreen(w.from);
                const b = worldToScreen(w.to);
                return (
                  <line
                    key={w.id}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="#64748b"
                    strokeWidth={0.65}
                  />
                );
              })}
            </g>

            {/* Tensores / vientos diagonales saliendo hacia afuera */}
            <g className="pointer-events-none">
              {structure.anchors.map((anc) => {
                const pPost = worldToScreen(anc.postPos);
                const pAnc = worldToScreen(anc.anchorPos);
                return (
                  <g key={anc.id}>
                    <line
                      x1={pPost.x}
                      y1={pPost.y}
                      x2={pAnc.x}
                      y2={pAnc.y}
                      stroke="#475569"
                      strokeWidth={1.3}
                      strokeDasharray="3 2"
                    />
                    <rect
                      x={pAnc.x - 3}
                      y={pAnc.y - 3}
                      width={6}
                      height={6}
                      rx={1}
                      fill="#334155"
                      stroke="#ffffff"
                      strokeWidth={0.8}
                    />
                  </g>
                );
              })}
            </g>

            {/* Alambres principales calibre 12 (resaltados en rojo si superan vano o carga crítica) */}
            <g className="pointer-events-none">
              {structure.primaryWires.map((sp) => {
                const a = worldToScreen(sp.from);
                const b = worldToScreen(sp.to);
                const isCritical = sp.status === 'critical' || unsafeSpanSet.has(sp.id);
                const isWarning = !isCritical && sp.status === 'warning';
                const mx = (a.x + b.x) * 0.5;
                const my = (a.y + b.y) * 0.5;
                return (
                  <g key={sp.id}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={isCritical ? '#dc2626' : isWarning ? '#d97706' : '#475569'}
                      strokeWidth={isCritical ? 3.2 : sp.kind === 'perimeter_cable' ? 1.8 : 1.5}
                      strokeOpacity={isCritical ? 0.95 : 0.72}
                    />
                    {isCritical && safeCamera.pxPerMeter >= 15 && (
                      <g transform={`translate(${mx}, ${my - 9})`}>
                        <rect
                          x={-30}
                          y={-7.5}
                          width={60}
                          height={15}
                          rx={4}
                          fill="#fef2f2"
                          stroke="#dc2626"
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={3}
                          textAnchor="middle"
                          className="font-mono-tabular fill-red-700 text-[8.5px] font-bold"
                        >
                          +poste ({sp.lengthM.toFixed(1)}m)
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Postes numerados P-01, P-02... */}
            {structure.posts.map((post) => {
              const sp = worldToScreen(post.pos);
              const isHeavy = post.role === 'corner' || post.role === 'header';
              const isCritical = post.status === 'critical' || unsafePostSet.has(post.id);
              const isWarning = !isCritical && post.status === 'warning';
              const isSelected = selectedPostId === post.id;
              const postWorkStatus = fieldProgress
                ? getFieldWorkStatus(fieldProgress, post.id)
                : 'pending';
              const sizePx = isHeavy ? 10 : post.role === 'perimeter' ? 8.5 : 7.5;
              const fill = isCritical
                ? '#dc2626'
                : isHeavy
                  ? '#3b2213'
                  : post.role === 'perimeter'
                    ? '#5c3820'
                    : '#7a5233';

              return (
                <g
                  key={post.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectPost(isSelected ? null : post.id);
                    onSelectPlant(null);
                  }}
                  className="cursor-pointer"
                >
                  {(isCritical || isWarning || isSelected) && (
                    <circle
                      cx={sp.x}
                      cy={sp.y}
                      r={sizePx * 0.9 + 4}
                      fill={isCritical ? '#ef4444' : '#f59e0b'}
                      fillOpacity={0.22}
                      stroke={isCritical ? '#dc2626' : '#d97706'}
                      strokeWidth={1.4}
                    />
                  )}
                  <rect
                    x={sp.x - sizePx * 0.5}
                    y={sp.y - sizePx * 0.5}
                    width={sizePx}
                    height={sizePx}
                    rx={isHeavy ? 2 : 1.5}
                    fill={fill}
                    stroke="#ffffff"
                    strokeWidth={1.4}
                  />
                  {postWorkStatus === 'marked' && (
                    <circle
                      cx={sp.x}
                      cy={sp.y}
                      r={sizePx * 0.75 + 2.5}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth={1.8}
                      strokeDasharray="2 2"
                      className="pointer-events-none"
                    />
                  )}
                  {postWorkStatus === 'done' && (
                    <g
                      className="pointer-events-none"
                      transform={`translate(${sp.x + sizePx * 0.55}, ${sp.y - sizePx * 0.55})`}
                    >
                      <circle r={4.2} fill="#16a34a" stroke="#ffffff" strokeWidth={1.1} />
                      <path
                        d="M -1.8 0 L -0.4 1.5 L 2 -1.4"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth={1.2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  )}
                  {safeCamera.pxPerMeter >= 18 && post.role !== 'corner' && (
                    <text
                      x={sp.x}
                      y={sp.y - sizePx * 0.5 - 3}
                      textAnchor="middle"
                      className="pointer-events-none font-mono-tabular text-[8px] font-bold"
                      fill={isCritical ? '#b91c1c' : '#451a03'}
                    >
                      {post.id}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* OBSTÁCULOS REALES (árboles, piedras, zonas húmedas) arrastrables en 2D */}
        {obstacles.length > 0 && (
          <g>
            {obstacles.map((obs) => {
              const sp = worldToScreen(obs.pos);
              const rPx = obs.radiusM * safeCamera.pxPerMeter;
              const style =
                obs.kind === 'tree'
                  ? { fill: 'rgba(21, 128, 61, 0.22)', stroke: '#166534', badge: '#166534' }
                  : obs.kind === 'rock'
                    ? { fill: 'rgba(100, 116, 139, 0.28)', stroke: '#475569', badge: '#334155' }
                    : { fill: 'rgba(14, 165, 233, 0.24)', stroke: '#0284c7', badge: '#0369a1' };

              return (
                <g
                  key={obs.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDraggingObstacleId(obs.id);
                    try {
                      svgRef.current?.setPointerCapture(e.pointerId);
                    } catch {
                      // Ignorar
                    }
                  }}
                  className="cursor-grab active:cursor-grabbing"
                >
                  <circle
                    cx={sp.x}
                    cy={sp.y}
                    r={rPx}
                    fill={style.fill}
                    stroke={style.stroke}
                    strokeWidth={1.6}
                    strokeDasharray="5 3"
                  />
                  <circle cx={sp.x} cy={sp.y} r={5.5} fill={style.badge} stroke="#fff" strokeWidth={1.5} />
                  <g transform={`translate(${sp.x}, ${sp.y - 12})`} className="pointer-events-none">
                    <rect
                      x={-28}
                      y={-8}
                      width={56}
                      height={15}
                      rx={4}
                      fill="rgba(255,255,255,0.92)"
                      stroke={style.stroke}
                      strokeWidth={0.9}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      className="font-mono-tabular text-[8.5px] font-bold"
                      fill={style.badge}
                    >
                      {obs.id} · {obs.radiusM.toFixed(1)}m
                    </text>
                  </g>
                </g>
              );
            })}
          </g>
        )}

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
            const arcR = Math.max(12, Math.min(24, minAdjPx * 0.28));
            const labelR = arcR + 17;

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
                <path d={sectorPath} fill="rgba(4, 120, 87, 0.1)" />
                <path d={arcPath} fill="none" stroke="#059669" strokeWidth={1.25} />
                <rect
                  x={lx - 20}
                  y={ly - 8}
                  width={40}
                  height={16}
                  rx={4}
                  fill="rgba(255, 255, 255, 0.86)"
                />
                <text
                  x={lx}
                  y={ly + 3.5}
                  textAnchor="middle"
                  className="font-mono-tabular fill-emerald-900 text-[10px] font-semibold"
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

        {/* Etiqueta de área en el centroide solo cuando la capa de plantas está oculta */}
        {!showPlants && (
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
        )}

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
            <g transform={`translate(${rawGpsScreenPoints[3].x - 36}, ${rawGpsScreenPoints[3].y - 10})`}>
              <rect
                x={-24}
                y={-8}
                width={48}
                height={15}
                rx={4}
                fill="rgba(255,255,255,0.92)"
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
                {p4SouthOffsetM >= 0
                  ? `+${p4SouthOffsetM.toFixed(2)}`
                  : p4SouthOffsetM.toFixed(2)}
                m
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
              <circle
                cx={sp.x}
                cy={sp.y}
                r={isSelected ? 18 : 14}
                fill={accentFill}
                fillOpacity={isSelected ? 0.22 : 0.1}
              />
              <circle
                cx={sp.x}
                cy={sp.y}
                r={8}
                fill={accentFill}
                stroke={ringStroke}
                strokeWidth={2.5}
              />
              <circle cx={sp.x} cy={sp.y} r={2.4} fill="#ffffff" />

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

      {/* HUD superior izquierdo: Resumen en vivo + Alerta de solapamiento de copas */}
      <div className="pointer-events-none absolute top-3 right-28 left-3 flex flex-col items-start gap-2">
        <div className="ui-floating flex flex-wrap items-center gap-3 rounded-lg px-3 py-1.5">
          <div>
            <p className="text-[10px] font-medium text-[var(--text-muted)]">Área lote</p>
            <p className="font-data text-[13px] font-semibold text-[var(--text-primary)]">
              {metrics.areaM2.toFixed(1)} m²
            </p>
          </div>
          <div className="h-6 w-px bg-[var(--border-hairline)]" />
          <div>
            <p className="text-[10px] font-medium text-[var(--text-muted)]">Plantas activas</p>
            <p className="font-data text-[13px] font-semibold text-[var(--text-primary)]">
              {plantingLayout.stats.activeCount}{' '}
              <span className="text-[10.5px] font-normal text-[var(--text-secondary)]">
                ({plantingLayout.stats.totalRows} surcos)
              </span>
            </p>
          </div>
          <div className="h-6 w-px bg-[var(--border-hairline)]" />
          <div>
            <p className="text-[10px] font-medium text-[var(--text-muted)]">Retiro borde</p>
            <p className="font-data text-[13px] font-semibold text-[var(--text-primary)]">
              {plantingLayout.resolved.borderMarginM.toFixed(1)} m
            </p>
          </div>
        </div>

        {showPlants && plantingLayout.stats.hasOverlapAlert && (
          <div
            className="ui-floating flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium"
            style={{
              borderColor:
                plantingLayout.stats.dangerPairCount > 0
                  ? 'var(--accent-danger)'
                  : 'var(--accent-earth)',
              color:
                plantingLayout.stats.dangerPairCount > 0
                  ? 'var(--accent-danger)'
                  : 'var(--accent-earth)',
            }}
          >
            <AlertTriangle size={14} strokeWidth={1.65} className="shrink-0" />
            <span>
              Riesgo sombra/hongos:{' '}
              <span className="font-data font-semibold">{plantingLayout.overlaps.length}</span>{' '}
              {plantingLayout.overlaps.length === 1 ? 'par' : 'pares'} &lt; 2.3 m (requiere poda
              estricta)
            </span>
          </div>
        )}
        {metrics.isSelfIntersecting && (
          <div
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-semibold text-white"
            style={{
              backgroundColor: 'var(--accent-danger)',
              borderColor: 'var(--accent-danger)',
            }}
          >
            <AlertTriangle size={14} strokeWidth={1.65} className="shrink-0" />
            <span>
              Cruce de bordes detectado (turf.kinks). Arrastra los vértices o reordénalos en Definir
              Terreno.
            </span>
          </div>
        )}

        {showStructure && structure.stats.hasCriticalAlerts && (
          <div
            className="ui-floating flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium"
            style={{
              borderColor: 'var(--accent-danger)',
              color: 'var(--accent-danger)',
            }}
          >
            <AlertTriangle size={14} strokeWidth={1.65} className="shrink-0" />
            <span>
              Estructura crítica:{' '}
              <span className="font-data font-semibold">{structure.stats.criticalSpanCount}</span>{' '}
              tramos ·{' '}
              <span className="font-data font-semibold">{structure.stats.criticalPostCount}</span>{' '}
              postes (agregar poste intermedio)
            </span>
          </div>
        )}
        {isPlacingTank && (
          <div
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium text-white"
            style={{
              backgroundColor: 'var(--accent-water)',
              borderColor: 'var(--accent-water)',
            }}
          >
            <span>
              Haz clic sobre el plano 2D para ubicar el Tanque / Toma de agua (recalcula presión y tuberías al instante)
            </span>
          </div>
        )}
        {placingObstacleKind && (
          <div
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs font-medium text-white"
            style={{
              backgroundColor: 'var(--accent-primary)',
              borderColor: 'var(--accent-primary)',
            }}
          >
            <span>
              Haz clic sobre el plano 2D para ubicar{' '}
              {placingObstacleKind === 'tree'
                ? 'Árbol'
                : placingObstacleKind === 'rock'
                  ? 'Piedra'
                  : 'Zona húmeda'}
            </span>
          </div>
        )}
      </div>

      {/* Selector de Mapas Base y Capas (siempre visible z-[1000]) + Brújula Norte Real */}
      <div className="pointer-events-none absolute top-3 right-3 z-[1000] flex flex-col items-end gap-2">
        {onSelectMapBase && onOpenApiKeys && (
          <MapLayersSheet
            activeBase="cad-offline"
            apiKeyVersion={apiKeyVersion}
            onSelectBase={onSelectMapBase}
            onOpenApiKeys={onOpenApiKeys}
            waterLayers={waterLayers}
            onChangeWaterLayers={onChangeWaterLayers}
            showIrrigationNetwork={showIrrigationNetwork}
            onToggleIrrigationNetwork={onToggleIrrigationNetwork}
            atRiskPlantsCount={flowAnalysis?.atRiskPlantIds.length ?? 0}
          />
        )}

        <div className="ui-floating hidden flex-col items-center rounded-lg px-2.5 py-2 sm:flex">
          <div className="relative flex h-16 w-16 items-center justify-center">
            <svg viewBox="-40 -40 80 80" className="h-16 w-16">
              <circle cx="0" cy="0" r="34" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
              <circle
                cx="0"
                cy="0"
                r="28"
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="0.8"
                strokeDasharray="2 3"
              />
              <g transform={`rotate(${northRotationDeg.toFixed(2)})`}>
                <polygon points="0,-27 5.5,-2 -5.5,-2" fill="#dc2626" />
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
            Eje X: {frame.baselineAzimuthDeg.toFixed(1)}°{' '}
            {formatCardinalFromAzimuth(frame.baselineAzimuthDeg)}
          </span>
        </div>

        {effectiveSlope.slopeDeg > 0.5 && (
          <div className="ui-floating flex flex-col items-center rounded-lg px-2.5 py-1.5">
            <svg viewBox="-22 -22 44 44" className="h-8 w-8">
              <circle cx="0" cy="0" r="18" fill="var(--bg-surface)" stroke="var(--accent-water)" strokeWidth="1.2" />
              <g transform={`rotate(${downhillRotationDeg.toFixed(2)})`}>
                <line x1="0" y1="10" x2="0" y2="-10" stroke="var(--accent-water)" strokeWidth="2.2" />
                <polygon points="0,-14 5,-6 -5,-6" fill="var(--accent-water)" />
              </g>
            </svg>
            <span className="font-data text-[9.5px] font-semibold text-[var(--accent-water)]">
              {effectiveSlope.isDemActive ? 'DEM' : 'Agua'} {effectiveSlope.slopeDeg.toFixed(0)}°{' '}
              {formatCardinalFromAzimuth(effectiveSlope.fallAzimuthDeg)}
            </span>
          </div>
        )}
      </div>

      {/* Barra flotante de acción rápida para planta seleccionada */}
      {showPlants && selectedPlant && (
        <div className="ui-floating absolute bottom-14 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-lg px-3 py-1.5 text-xs">
          <span
            className={`rounded-md px-2 py-0.5 font-mono-tabular text-xs font-bold text-white ${
              !selectedPlant.active
                ? 'bg-slate-400'
                : selectedPlant.species === 'maracuya'
                  ? 'bg-green-600'
                  : 'bg-purple-600'
            }`}
          >
            {selectedPlant.code}
          </span>
          <span className="font-mono-tabular text-[11px] text-slate-600">
            ({selectedPlant.pos.x.toFixed(2)}, {selectedPlant.pos.y.toFixed(2)}) m
          </span>
          <div className="h-4 w-px bg-slate-200" />
          <button
            type="button"
            onClick={() => onTogglePlantActive(selectedPlant.slotKey)}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
              selectedPlant.active
                ? 'bg-slate-100 text-slate-700 hover:bg-red-50 hover:text-red-700'
                : 'bg-emerald-600 text-white hover:bg-emerald-700'
            }`}
          >
            {selectedPlant.active ? (
              <>
                <EyeOff className="h-3.5 w-3.5" />
                <span>Desactivar</span>
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" />
                <span>Activar</span>
              </>
            )}
          </button>
          {(selectedPlant.isMoved || !selectedPlant.active) && (
            <button
              type="button"
              onClick={() => onResetPlantOverride(selectedPlant.slotKey)}
              title="Restaurar posición original"
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Restaurar</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectPlant(null)}
            title="Cerrar selección"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Barra inferior: Escala gráfica + Zoom sin solapamiento en vista dividida */}
      <div className="pointer-events-none absolute right-3 bottom-3 left-3 flex items-end justify-between gap-2">
        <div className="ui-floating flex min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5">
          <div className="flex shrink-0 flex-col gap-1">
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

          <div className="hidden h-6 w-px shrink-0 bg-slate-200 sm:block" />

          <div className="font-mono-tabular hidden truncate text-[11px] text-slate-600 sm:block">
            {hoverWorld ? (
              <>
                <span className="text-slate-400">Cursor:</span> X {hoverWorld.x.toFixed(2)}m · Y{' '}
                {hoverWorld.y.toFixed(2)}m
              </>
            ) : (
              <span className="text-slate-400">Arrastra plantas o vértices</span>
            )}
          </div>
        </div>

        {/* Controles de Zoom y botón flotante siempre visible "Centrar plano" */}
        <div className="ui-floating pointer-events-auto z-20 flex shrink-0 items-center gap-1 rounded-md p-1 shadow-sm">
          <button
            type="button"
            onClick={() =>
              setCamera((prev) =>
                sanitizeCamera(
                  { ...prev, pxPerMeter: sanitizeCamera(prev).pxPerMeter * 1.2 },
                  prev,
                ),
              )
            }
            title="Acercar"
            className="min-h-[34px] rounded-md p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() =>
              setCamera((prev) =>
                sanitizeCamera(
                  { ...prev, pxPerMeter: sanitizeCamera(prev).pxPerMeter / 1.2 },
                  prev,
                ),
              )
            }
            title="Alejar"
            className="min-h-[34px] rounded-md p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <Minus className="h-4 w-4" />
          </button>
          <div className="h-4 w-px bg-slate-200" />
          <button
            type="button"
            onClick={() => fitToView()}
            title="Restablecer zoom y encuadre completo del lote"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#1E5631] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[#164225]"
          >
            <Maximize2 className="h-3.5 w-3.5 shrink-0" />
            <span>Centrar plano</span>
          </button>
        </div>
      </div>
    </div>
  );
}

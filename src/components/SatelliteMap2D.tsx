import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { saveOrShareFile } from '../mobile';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Pane,
  Polygon,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ClipboardPaste,
  Columns2,
  Copy,
  Crosshair,
  ExternalLink,
  Globe,
  Maximize2,
  Move,
  PlusCircle,
  RotateCcw,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { MapLayersSheet, type ActiveMapBaseChoice } from './MapLayersSheet';
import {
  IMAGERY_LAYERS,
  SATELLITE_IMAGERY_IDS,
  buildGoogleEarthWebUrl,
  buildGoogleMapsHdUrl,
  gpsToLocal,
  isImageryLayerAvailable,
  localToGps,
  parseCoordFromClipboard,
  serializePolygonToKml,
  shiftGpsByMeters,
  unshiftGpsByMeters,
  type ContourAnalysisResult,
  type FlowAnalysisResult,
  type GpsCoord,
  type LocalFrame,
  type MapBaseLayerId,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
  type SatelliteAlignmentOffset,
  type SatelliteImageryId,
  type TerrainObstacle,
  type WaterLayerVisibility,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';
import type { IrrigationDesignResult } from '../irrigation';
import type { TrellisStructureSummary } from '../structure';

interface SatelliteMap2DProps {
  plotName: string;
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  obstacles: TerrainObstacle[];
  satAlignment: SatelliteAlignmentOffset;
  onChangeSatAlignment: (next: SatelliteAlignmentOffset) => void;
  activeSatelliteId: SatelliteImageryId;
  onChangeSatelliteId: (id: SatelliteImageryId) => void;
  activeBaseLayerId?: MapBaseLayerId;
  onChangeBaseLayerId?: (id: MapBaseLayerId) => void;
  onSwitchToCad?: () => void;
  onOpenApiKeys: () => void;
  apiKeyVersion: number;
  onEditVertexGps: (idx: number, nextGps: GpsCoord) => void;
  onAppendVertexGps: (nextGps: GpsCoord) => void;
  showPlants: boolean;
  showCanopies: boolean;
  showStructure: boolean;
  contourAnalysis?: ContourAnalysisResult;
  flowAnalysis?: FlowAnalysisResult;
  waterLayers?: WaterLayerVisibility;
  onChangeWaterLayers?: (patch: Partial<WaterLayerVisibility>) => void;
  irrigation?: IrrigationDesignResult;
  showIrrigationNetwork?: boolean;
  onToggleIrrigationNetwork?: () => void;
  isPlacingTank?: boolean;
  onPlaceTankAt?: (pos: Point2D) => void;
  unsafeSpanIds?: string[];
  invalidateNonce?: number;
}

function clampOffset(v: number): number {
  return Math.max(-10, Math.min(10, Number(v.toFixed(1))));
}

function createVertexDivIcon(id: string, isP4: boolean, isP1: boolean): L.DivIcon {
  const bg = isP4 ? '#d97706' : isP1 ? '#0f766e' : '#047857';
  return L.divIcon({
    className: 'agro-leaflet-vertex-icon',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:${bg};color:#ffffff;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;font-family:ui-monospace,monospace;font-size:10px;font-weight:800;cursor:grab;">${id}</div>`,
  });
}

function createReticleDivIcon(): L.DivIcon {
  return L.divIcon({
    className: 'agro-reticle-marker',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `<div style="position:relative;width:44px;height:44px;display:flex;align-items:center;justify-content:center;">
      <div class="agro-reticle-ring" style="position:absolute;inset:2px;border-radius:9999px;border:3px solid #f59e0b;background:rgba(245,158,11,0.18);"></div>
      <div style="width:14px;height:14px;border-radius:9999px;background:#ef4444;border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.45);"></div>
    </div>`,
  });
}

/**
 * Sincroniza el recorte clip-path de la cortina comparadora en coordenadas de capa de Leaflet
 * para que la línea divisoria se mantenga fija en pantalla incluso al arrastrar o hacer zoom.
 */
function CompareCurtainSync({
  enabled,
  splitPct,
}: {
  enabled: boolean;
  splitPct: number;
}) {
  const map = useMap();

  useEffect(() => {
    const applyClip = () => {
      const pane = map.getPane('agro-compare-pane');
      if (!pane) return;
      if (!enabled) {
        pane.style.clipPath = '';
        return;
      }
      const size = map.getSize();
      const splitX = (splitPct / 100) * size.x;
      const nw = map.containerPointToLayerPoint([splitX, 0]);
      const se = map.containerPointToLayerPoint([size.x, size.y]);
      pane.style.clipPath = `polygon(${nw.x}px ${nw.y}px, ${se.x}px ${nw.y}px, ${se.x}px ${se.y}px, ${nw.x}px ${se.y}px)`;
    };

    applyClip();
    map.on('move zoom resize viewreset', applyClip);
    return () => {
      map.off('move zoom resize viewreset', applyClip);
    };
  }, [enabled, map, splitPct]);

  return null;
}

/**
 * Hace pan suave hacia el puntero rápido capturado desde el portapapeles.
 */
function MapPanToTarget({
  target,
  panNonce,
}: {
  target: [number, number] | null;
  panNonce: number;
}) {
  const map = useMap();

  useEffect(() => {
    if (!target || panNonce === 0) return;
    map.panTo(target, { animate: true, duration: 0.45 });
  }, [map, panNonce, target]);

  return null;
}

/**
 * Mantiene el mapa Leaflet ajustado cuando cambia el tamaño del contenedor (ej. 2D vs 2D+3D)
 * y permite centrar el lote con un clic.
 */
function MapViewportSync({
  boundsLatLng,
  fitTrigger,
  invalidateNonce = 0,
}: {
  boundsLatLng: [number, number][];
  fitTrigger: number;
  invalidateNonce?: number;
}) {
  const map = useMap();
  const hasFittedInitialRef = useRef(false);

  useEffect(() => {
    const container = map.getContainer();
    let timerId: number | null = null;

    const triggerInvalidate = () => {
      map.invalidateSize({ animate: false });
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        map.invalidateSize({ animate: false });
      }, 200);
    };

    triggerInvalidate();
    const observer = new ResizeObserver(triggerInvalidate);
    observer.observe(container);
    window.addEventListener('orientationchange', triggerInvalidate);
    window.addEventListener('resize', triggerInvalidate);

    return () => {
      observer.disconnect();
      window.removeEventListener('orientationchange', triggerInvalidate);
      window.removeEventListener('resize', triggerInvalidate);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [map, invalidateNonce]);

  useEffect(() => {
    if (boundsLatLng.length < 3) return;
    if (!hasFittedInitialRef.current || fitTrigger > 0) {
      hasFittedInitialRef.current = true;
      map.invalidateSize({ animate: false });
      map.fitBounds(L.latLngBounds(boundsLatLng), { padding: [38, 38], maxZoom: 20 });
    }
  }, [boundsLatLng, fitTrigger, map]);

  return null;
}

function TankMapClickPlacer({
  enabled,
  satAlignment,
  frame,
  onPlaceTankAt,
}: {
  enabled: boolean;
  satAlignment: SatelliteAlignmentOffset;
  frame: LocalFrame;
  onPlaceTankAt?: (pos: Point2D) => void;
}) {
  useMapEvents({
    click(e) {
      if (!enabled || !onPlaceTankAt) return;
      const trueGps = unshiftGpsByMeters(
        { lat: e.latlng.lat, lng: e.latlng.lng },
        satAlignment,
        frame,
      );
      const localPos = gpsToLocal(trueGps, frame);
      onPlaceTankAt({
        x: Number(localPos.x.toFixed(2)),
        y: Number(localPos.y.toFixed(2)),
      });
    },
  });
  return null;
}

export function SatelliteMap2D({
  plotName,
  vertices,
  metrics,
  frame,
  plantingLayout,
  structure,
  obstacles,
  satAlignment,
  onChangeSatAlignment,
  activeSatelliteId,
  onChangeSatelliteId,
  activeBaseLayerId,
  onChangeBaseLayerId,
  onSwitchToCad,
  onOpenApiKeys,
  apiKeyVersion,
  onEditVertexGps,
  onAppendVertexGps,
  showPlants,
  showCanopies,
  showStructure,
  contourAnalysis,
  flowAnalysis,
  waterLayers,
  onChangeWaterLayers,
  irrigation,
  showIrrigationNetwork = false,
  onToggleIrrigationNetwork,
  isPlacingTank = false,
  onPlaceTankAt,
  unsafeSpanIds,
  invalidateNonce = 0,
}: SatelliteMap2DProps) {
  const [internalBaseLayerId, setInternalBaseLayerId] = useState<MapBaseLayerId>(
    activeBaseLayerId ?? activeSatelliteId,
  );
  const baseLayerId = activeBaseLayerId ?? internalBaseLayerId;
  const setBaseLayerId = (next: MapBaseLayerId) => {
    setInternalBaseLayerId(next);
    onChangeBaseLayerId?.(next);
  };
  const [sentinelUseFallback2024, setSentinelUseFallback2024] = useState(false);
  const [tileErrorNotice, setTileErrorNotice] = useState<{
    layerId: MapBaseLayerId;
    reason: 'offline' | 'maptiler-origin' | 'provider-error';
    message: string;
  } | null>(null);
  const tileErrorStreakRef = useRef(0);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.82);
  const [showAlignPanel, setShowAlignPanel] = useState<boolean>(false);
  const [fitTrigger, setFitTrigger] = useState<number>(0);

  // Bloque 3: Realce de nitidez, Cortina Comparadora, Referencia HD externa y Puntero Rápido HD
  const [sharpenTiles, setSharpenTiles] = useState<boolean>(false);
  const [compareEnabled, setCompareEnabled] = useState<boolean>(false);
  const [compareRightId, setCompareRightId] = useState<SatelliteImageryId>('sentinel2-recent');
  const [compareSentinelFallback, setCompareSentinelFallback] = useState<boolean>(false);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [isDraggingCurtain, setIsDraggingCurtain] = useState<boolean>(false);
  const mapWrapperRef = useRef<HTMLDivElement | null>(null);

  const [showExternalHdMenu, setShowExternalHdMenu] = useState<boolean>(false);
  const [copiedCentroid, setCopiedCentroid] = useState<boolean>(false);
  const [earthKmlNotice, setEarthKmlNotice] = useState<boolean>(false);

  const [quickPointerActive, setQuickPointerActive] = useState<boolean>(false);
  const [pastedTarget, setPastedTarget] = useState<GpsCoord | null>(null);
  const [panNonce, setPanNonce] = useState<number>(0);
  const [targetVertexIdx, setTargetVertexIdx] = useState<number>(0);
  const [pointerFeedback, setPointerFeedback] = useState<string | null>(null);

  const reticleIcon = useMemo(() => createReticleDivIcon(), []);

  // Sincronizar si el usuario cambia la fuente satelital desde 3D o desde el Radar
  useEffect(() => {
    setInternalBaseLayerId((prev) => (IMAGERY_LAYERS[prev].isSatellite ? activeSatelliteId : prev));
  }, [activeSatelliteId]);

  // Reiniciar contador de errores de tiles al cambiar de capa o API key
  useEffect(() => {
    tileErrorStreakRef.current = 0;
    setTileErrorNotice(null);
  }, [baseLayerId, sentinelUseFallback2024, apiKeyVersion]);

  const maptilerAvailable = (() => {
    void apiKeyVersion;
    return isImageryLayerAvailable('maptiler-sat');
  })();

  // Elegir una capa derecha por defecto diferente a la izquierda cuando se activa Comparar satélites
  useEffect(() => {
    if (!compareEnabled) return;
    if (compareRightId === baseLayerId || (compareRightId === 'maptiler-sat' && !maptilerAvailable)) {
      const nextRight: SatelliteImageryId =
        baseLayerId !== 'maptiler-sat' && maptilerAvailable
          ? 'maptiler-sat'
          : baseLayerId !== 'sentinel2-recent'
            ? 'sentinel2-recent'
            : 'esri-hd';
      setCompareRightId(nextRight);
    }
  }, [baseLayerId, compareEnabled, compareRightId, maptilerAvailable]);

  const effectiveLayerId: MapBaseLayerId =
    baseLayerId === 'maptiler-sat' && !maptilerAvailable ? 'esri-hd' : baseLayerId;
  const activeLayer = IMAGERY_LAYERS[effectiveLayerId];
  const activeTileUrl =
    activeLayer.getLeafletUrl(
      effectiveLayerId === 'sentinel2-recent' ? sentinelUseFallback2024 : false,
    ) ?? IMAGERY_LAYERS['esri-hd'].getLeafletUrl()!;

  const effectiveRightId: SatelliteImageryId =
    compareRightId === 'maptiler-sat' && !maptilerAvailable ? 'sentinel2-recent' : compareRightId;
  const rightLayer = IMAGERY_LAYERS[effectiveRightId];
  const rightTileUrl =
    rightLayer.getLeafletUrl(
      effectiveRightId === 'sentinel2-recent' ? compareSentinelFallback : false,
    ) ?? IMAGERY_LAYERS['sentinel2-recent'].getLeafletUrl(true)!;

  const centroidTrueGps = useMemo(
    () => localToGps(metrics.centroid, frame),
    [frame, metrics.centroid],
  );

  // Procesar texto pegado (Ctrl+V o botón Pegar coordenada)
  const applyClipboardText = (rawText: string) => {
    const parsed = parseCoordFromClipboard(rawText);
    if (!parsed) {
      setPointerFeedback(
        'No se detectó una coordenada válida. Copia "lat, lng" o una URL de Google Maps.',
      );
      return;
    }
    setPastedTarget({ lat: parsed.lat, lng: parsed.lng });
    setPanNonce((n) => n + 1);
    setPointerFeedback(null);
  };

  // Escuchar eventos globales de `paste` mientras Puntero Rápido HD está activo en la vista 2D
  useEffect(() => {
    if (!quickPointerActive) return;
    const onPaste = (e: ClipboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.isContentEditable)
      ) {
        return;
      }
      const text = e.clipboardData?.getData('text') ?? '';
      if (!text.trim()) return;
      const parsed = parseCoordFromClipboard(text);
      if (parsed) {
        e.preventDefault();
        setPastedTarget({ lat: parsed.lat, lng: parsed.lng });
        setPanNonce((n) => n + 1);
        setPointerFeedback(null);
      } else {
        setPointerFeedback('El texto pegado no contiene coordenadas válidas (lat, lng).');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [quickPointerActive]);

  const handleReadClipboardButton = async () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        applyClipboardText(text);
        return;
      } catch {
        // Fallback manual si el navegador bloquea permiso de lectura directa del portapapeles
      }
    }
    const manual = window.prompt(
      'Pega aquí las coordenadas (ej. 2.192827, -76.634058) o URL de Google Maps:',
    );
    if (manual) applyClipboardText(manual);
  };

  const handleOpenGoogleMapsMirror = () => {
    const url = buildGoogleMapsHdUrl(centroidTrueGps, 20);
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    if (isMobile) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    const halfW = Math.max(520, Math.round(window.screen.availWidth / 2));
    const fullH = Math.max(640, window.screen.availHeight);
    const left = Math.max(0, window.screen.availWidth - halfW);
    window.open(
      url,
      'agroGoogleMapsMirror',
      `width=${halfW},height=${fullH},left=${left},top=0,noopener,noreferrer`,
    );
  };

  const handleDownloadKmlForGoogleEarth = () => {
    const kml = serializePolygonToKml(
      vertices.map((v) => v.gps),
      {
        name: plotName,
        areaM2: metrics.areaM2,
        vertexIds: vertices.map((v) => v.id),
      },
    );
    void saveOrShareFile(
      'lote-agro-terrain.kml',
      kml,
      'application/vnd.google-earth.kml+xml;charset=utf-8',
    );
    setEarthKmlNotice(true);
    window.setTimeout(() => setEarthKmlNotice(false), 4500);
  };

  const handleCopyCentroid = async () => {
    const text = `${centroidTrueGps.lat.toFixed(6)}, ${centroidTrueGps.lng.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCentroid(true);
      window.setTimeout(() => setCopiedCentroid(false), 2200);
    } catch {
      window.prompt('Coordenadas del centroide (Lat, Lng):', text);
    }
  };

  const updateCurtainFromClientX = (clientX: number) => {
    const el = mapWrapperRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(8, Math.min(92, pct)));
  };

  // Helper para proyectar cualquier punto local (x, y) a coordenadas GPS visuales alineadas al fondo satelital
  const toDisplayLatLng = useMemo(() => {
    return (pt: Point2D): [number, number] => {
      const gps = shiftGpsByMeters(localToGps(pt, frame), satAlignment, frame);
      return [gps.lat, gps.lng];
    };
  }, [frame, satAlignment]);

  const polygonLatLngs = useMemo(
    () => vertices.map((v) => toDisplayLatLng(v.pos)),
    [toDisplayLatLng, vertices],
  );

  const insetLatLngRings = useMemo(
    () => plantingLayout.insetPolygons.map((ring) => ring.map((pt) => toDisplayLatLng(pt))),
    [plantingLayout.insetPolygons, toDisplayLatLng],
  );

  const atRiskPlantSet = useMemo(
    () => new Set(flowAnalysis?.atRiskPlantSlotKeys ?? []),
    [flowAnalysis?.atRiskPlantSlotKeys],
  );
  const unsafeSpanSet = useMemo(() => new Set(unsafeSpanIds ?? []), [unsafeSpanIds]);

  const initialCenter = useMemo<[number, number]>(() => {
    const c = shiftGpsByMeters(localToGps(metrics.centroid, frame), satAlignment, frame);
    return [c.lat, c.lng];
  }, [frame, metrics.centroid, satAlignment]);

  const vertexIcons = useMemo(
    () => vertices.map((v) => createVertexDivIcon(v.id, v.id === 'P4', v.id === 'P1')),
    [vertices],
  );

  const hasShift = Math.abs(satAlignment.eastM) > 0.01 || Math.abs(satAlignment.northM) > 0.01;

  const pastedDisplayLatLng = useMemo<[number, number] | null>(() => {
    if (!pastedTarget) return null;
    const shifted = shiftGpsByMeters(pastedTarget, satAlignment, frame);
    return [shifted.lat, shifted.lng];
  }, [frame, pastedTarget, satAlignment]);

  const handlePrimaryTileLoad = () => {
    tileErrorStreakRef.current = 0;
    setTileErrorNotice((prev) => (prev ? null : prev));
  };

  const handlePrimaryTileError = () => {
    if (effectiveLayerId === 'sentinel2-recent' && !sentinelUseFallback2024) {
      setSentinelUseFallback2024(true);
      return;
    }

    tileErrorStreakRef.current += 1;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setTileErrorNotice({
        layerId: effectiveLayerId,
        reason: 'offline',
        message: 'Sin conexión — usando Plano Técnico offline',
      });
      if (tileErrorStreakRef.current >= 2) {
        onSwitchToCad?.();
      }
      return;
    }

    if (tileErrorStreakRef.current < 3) return;

    if (effectiveLayerId === 'maptiler-sat') {
      setTileErrorNotice({
        layerId: effectiveLayerId,
        reason: 'maptiler-origin',
        message:
          'MapTiler rechazó el origen móvil (agrega https://localhost en Allowed HTTP origins o usa Esri HD).',
      });
      return;
    }

    setTileErrorNotice({
      layerId: effectiveLayerId,
      reason: 'provider-error',
      message: `${activeLayer.shortLabel} no respondió tiles en esta zona. Puedes cambiar a Esri HD o usar el Plano Técnico offline.`,
    });
  };

  const handleSelectBaseChoice = (choice: ActiveMapBaseChoice) => {
    if (choice === 'cad-offline') {
      onSwitchToCad?.();
      return;
    }
    setBaseLayerId(choice);
    if (IMAGERY_LAYERS[choice].isSatellite) {
      onChangeSatelliteId(choice as SatelliteImageryId);
    }
  };

  return (
    <div
      ref={mapWrapperRef}
      className={`relative h-full min-h-0 w-full flex-1 bg-[var(--bg-app)] ${
        sharpenTiles ? 'agro-sat-sharpen' : ''
      }`}
    >
      <MapContainer
        center={initialCenter}
        zoom={18}
        maxZoom={22}
        zoomControl={false}
        attributionControl={true}
        preferCanvas={true}
        className="z-0 h-full w-full"
      >
        <TileLayer
          key={`${activeLayer.id}-${sentinelUseFallback2024 ? '2024' : '2025'}-${apiKeyVersion}`}
          url={activeTileUrl}
          attribution={activeLayer.attribution}
          maxZoom={activeLayer.maxZoom}
          maxNativeZoom={activeLayer.maxNativeZoom}
          referrerPolicy="strict-origin-when-cross-origin"
          eventHandlers={{
            tileload: handlePrimaryTileLoad,
            tileerror: handlePrimaryTileError,
          }}
        />

        {/* Cortina Comparadora (Split View): segunda capa satelital en pane recortado con clip-path */}
        <Pane name="agro-compare-pane" style={{ zIndex: 210 }}>
          {compareEnabled && (
            <TileLayer
              key={`cmp-${rightLayer.id}-${compareSentinelFallback ? '2024' : '2025'}-${apiKeyVersion}`}
              url={rightTileUrl}
              attribution={rightLayer.attribution}
              maxZoom={rightLayer.maxZoom}
              maxNativeZoom={rightLayer.maxNativeZoom}
              referrerPolicy="strict-origin-when-cross-origin"
              eventHandlers={
                effectiveRightId === 'sentinel2-recent' && !compareSentinelFallback
                  ? {
                      tileerror: () => {
                        setCompareSentinelFallback(true);
                      },
                    }
                  : undefined
              }
            />
          )}
        </Pane>
        <CompareCurtainSync enabled={compareEnabled} splitPct={splitPct} />
        <MapPanToTarget target={pastedDisplayLatLng} panNonce={panNonce} />

        <MapViewportSync
          boundsLatLng={polygonLatLngs}
          fitTrigger={fitTrigger}
          invalidateNonce={invalidateNonce}
        />
        <TankMapClickPlacer
          enabled={isPlacingTank}
          satAlignment={satAlignment}
          frame={frame}
          onPlaceTankAt={onPlaceTankAt}
        />

        {/* Polígono del lote en coordenadas GPS reales */}
        <Polygon
          positions={polygonLatLngs}
          pathOptions={{
            color: metrics.isSelfIntersecting ? '#ef4444' : '#10b981',
            weight: 3,
            opacity: Math.max(0.25, overlayOpacity),
            fillColor: metrics.isSelfIntersecting ? '#ef4444' : '#10b981',
            fillOpacity: overlayOpacity * 0.2,
          }}
        />

        {/* Polígono(s) interior(es) de retiro perimetral (turf.buffer negativo) */}
        {insetLatLngRings.map((ring, idx) =>
          ring.length >= 3 ? (
            <Polygon
              key={`sat-inset-${idx}`}
              positions={ring}
              pathOptions={{
                color: '#14b8a6',
                weight: 1.5,
                dashArray: '5 5',
                opacity: overlayOpacity * 0.85,
                fillOpacity: 0,
              }}
            />
          ) : null,
        )}

        {/* CAPAS HIDROLÓGICAS EN LEAFLET (Bloque 6): Encharcamiento, Curvas y Flujo D8 */}
        {waterLayers?.showWaterlogging && flowAnalysis && !flowAnalysis.isFlatTerrain && (
          <>
            {flowAnalysis.waterloggingCells.map((cell) => {
              const color =
                cell.risk === 'high' ? '#ef4444' : cell.risk === 'medium' ? '#2563eb' : '#38bdf8';
              return (
                <Polygon
                  key={`sat-${cell.id}`}
                  positions={cell.cornersLocal.map((pt) => toDisplayLatLng(pt))}
                  pathOptions={{
                    color,
                    weight: cell.risk === 'high' ? 1 : 0,
                    opacity: overlayOpacity * 0.65,
                    fillColor: color,
                    fillOpacity:
                      overlayOpacity *
                      (cell.risk === 'high' ? 0.42 : cell.risk === 'medium' ? 0.34 : 0.2),
                  }}
                />
              );
            })}
            {flowAnalysis.drainageTrenches.map((trench) => (
              <Polyline
                key={`sat-${trench.id}`}
                positions={trench.pointsLocal.map((pt) => toDisplayLatLng(pt))}
                pathOptions={{
                  color: '#38bdf8',
                  weight: 3,
                  dashArray: '7 5',
                  opacity: overlayOpacity,
                }}
              >
                <Tooltip sticky>
                  <span className="font-mono text-[11px] font-bold">
                    Zanja de drenaje sugerida ({trench.lengthM.toFixed(1)} m)
                  </span>
                </Tooltip>
              </Polyline>
            ))}
          </>
        )}

        {waterLayers?.showContours && contourAnalysis && !contourAnalysis.isFlatTerrain && (
          <>
            {contourAnalysis.contours.map((ctr) => (
              <Polyline
                key={`sat-${ctr.id}`}
                positions={ctr.points.map((pt) => toDisplayLatLng({ x: pt.x, y: pt.y }))}
                pathOptions={{
                  color: ctr.isMajor ? '#f59e0b' : '#fcd34d',
                  weight: ctr.isMajor ? 2.1 : 1.2,
                  opacity: overlayOpacity * (ctr.isMajor ? 0.95 : 0.72),
                }}
              >
                <Tooltip sticky>
                  <span className="font-mono text-[10.5px] font-bold">Cota {ctr.label}</span>
                </Tooltip>
              </Polyline>
            ))}
          </>
        )}

        {waterLayers?.showFlowVectors && flowAnalysis && !flowAnalysis.isFlatTerrain && (
          <>
            {flowAnalysis.flowVectors.map((fv) => {
              const lenM = 0.9 + fv.intensity * 1.1;
              const startPt: Point2D = {
                x: fv.x - fv.dx * lenM * 0.35,
                y: fv.y - fv.dy * lenM * 0.35,
              };
              const tipPt: Point2D = {
                x: fv.x + fv.dx * lenM * 0.65,
                y: fv.y + fv.dy * lenM * 0.65,
              };
              const headLen = Math.min(0.45, lenM * 0.35);
              const px = -fv.dy;
              const py = fv.dx;
              const leftWing: Point2D = {
                x: tipPt.x - fv.dx * headLen + px * headLen * 0.55,
                y: tipPt.y - fv.dy * headLen + py * headLen * 0.55,
              };
              const rightWing: Point2D = {
                x: tipPt.x - fv.dx * headLen - px * headLen * 0.55,
                y: tipPt.y - fv.dy * headLen - py * headLen * 0.55,
              };
              const tipLL = toDisplayLatLng(tipPt);
              return (
                <Fragment key={`sat-${fv.id}`}>
                  <Polyline
                    positions={[toDisplayLatLng(startPt), tipLL]}
                    pathOptions={{
                      color: '#38bdf8',
                      weight: 2,
                      opacity: overlayOpacity * 0.95,
                    }}
                  />
                  <Polyline
                    positions={[toDisplayLatLng(leftWing), tipLL, toDisplayLatLng(rightWing)]}
                    pathOptions={{
                      color: '#0ea5e9',
                      weight: 2,
                      opacity: overlayOpacity * 0.95,
                    }}
                  />
                </Fragment>
              );
            })}
          </>
        )}

        {/* Obstáculos reales (árboles, piedras, zonas húmedas) */}
        {obstacles.map((obs) => {
          const color =
            obs.kind === 'tree' ? '#166534' : obs.kind === 'rock' ? '#475569' : '#0284c7';
          return (
            <Circle
              key={obs.id}
              center={toDisplayLatLng(obs.pos)}
              radius={obs.radiusM}
              pathOptions={{
                color,
                weight: 1.8,
                dashArray: '4 3',
                opacity: overlayOpacity,
                fillColor: color,
                fillOpacity: overlayOpacity * 0.3,
              }}
            >
              <Tooltip direction="top">
                <span className="font-mono text-[11px] font-bold">
                  {obs.id} · {obs.label} (r={obs.radiusM.toFixed(1)}m)
                </span>
              </Tooltip>
            </Circle>
          );
        })}

        {/* RED DE RIEGO POR GOTEO EN LEAFLET (Bloque 7) */}
        {showIrrigationNetwork && irrigation && (
          <>
            {irrigation.laterals.map((lat) =>
              lat.pointsLocal.length >= 2 ? (
                <Polyline
                  key={`sat-${lat.id}`}
                  positions={lat.pointsLocal.map((pt) => toDisplayLatLng(pt))}
                  pathOptions={{
                    color: '#38bdf8',
                    weight: 2.2,
                    opacity: overlayOpacity,
                  }}
                />
              ) : null,
            )}
            {irrigation.feederLineLocal.length >= 2 && (
              <Polyline
                positions={irrigation.feederLineLocal.map((pt) => toDisplayLatLng(pt))}
                pathOptions={{
                  color: '#1d4ed8',
                  weight: 3.6,
                  opacity: overlayOpacity,
                }}
              />
            )}
            {irrigation.headerLineLocal.length >= 2 && (
              <Polyline
                positions={irrigation.headerLineLocal.map((pt) => toDisplayLatLng(pt))}
                pathOptions={{
                  color: '#1d4ed8',
                  weight: 3.6,
                  opacity: overlayOpacity,
                }}
              />
            )}
            {irrigation.emitters.map((em) => (
              <CircleMarker
                key={`sat-em-${em.plantSlotKey}`}
                center={toDisplayLatLng(em.pos)}
                radius={2.4}
                pathOptions={{
                  color: '#ffffff',
                  weight: 0.8,
                  fillColor: '#0284c7',
                  fillOpacity: overlayOpacity,
                }}
              />
            ))}
            <CircleMarker
              center={toDisplayLatLng(irrigation.resolvedSourcePos)}
              radius={8.5}
              pathOptions={{
                color: '#ffffff',
                weight: 2.2,
                fillColor: '#1d4ed8',
                fillOpacity: 1,
              }}
            >
              <Tooltip direction="top" permanent={false}>
                <span className="font-mono text-[11px] font-bold">
                  Tanque {irrigation.bom.recommendedTankLiters.toLocaleString('es-CO')} L · Torre +
                  {irrigation.config.tankElevationMeters.toFixed(1)} m ({irrigation.hydraulics.statusLabel})
                </span>
              </Tooltip>
            </CircleMarker>
          </>
        )}

        {/* Capa estructural: tensores, cables calibre 12 y postes */}
        {showStructure && (
          <>
            {structure.anchors.map((anc) => (
              <Polyline
                key={anc.id}
                positions={[toDisplayLatLng(anc.postPos), toDisplayLatLng(anc.anchorPos)]}
                pathOptions={{
                  color: '#e2e8f0',
                  weight: 1.5,
                  dashArray: '3 3',
                  opacity: overlayOpacity * 0.9,
                }}
              />
            ))}

            {structure.primaryWires.map((sp) => {
              const isCrit = sp.status === 'critical' || unsafeSpanSet.has(sp.id);
              const isWarn = !isCrit && sp.status === 'warning';
              return (
                <Polyline
                  key={sp.id}
                  positions={[toDisplayLatLng(sp.from), toDisplayLatLng(sp.to)]}
                  pathOptions={{
                    color: isCrit ? '#ef4444' : isWarn ? '#f59e0b' : '#f8fafc',
                    weight: isCrit ? 3.2 : sp.kind === 'perimeter_cable' ? 2.1 : 1.7,
                    opacity: overlayOpacity * (isCrit ? 1 : 0.85),
                  }}
                />
              );
            })}

            {structure.posts.map((post) => {
              const isHeavy = post.role === 'corner' || post.role === 'header';
              const fill =
                post.status === 'critical'
                  ? '#dc2626'
                  : isHeavy
                    ? '#451a03'
                    : '#78350f';
              return (
                <CircleMarker
                  key={post.id}
                  center={toDisplayLatLng(post.pos)}
                  radius={isHeavy ? 5.5 : 4}
                  pathOptions={{
                    color: '#ffffff',
                    weight: 1.5,
                    opacity: overlayOpacity,
                    fillColor: fill,
                    fillOpacity: overlayOpacity,
                  }}
                >
                  <Tooltip direction="top">
                    <span className="font-mono text-[11px] font-bold">
                      {post.id} · {post.loadKg.toFixed(0)} kg · {post.totalLengthM.toFixed(2)} m
                    </span>
                  </Tooltip>
                </CircleMarker>
              );
            })}
          </>
        )}

        {/* Capa de siembra: copas adultas en metros reales y plántulas numeradas */}
        {showPlants &&
          plantingLayout.plants
            .filter((p) => p.active)
            .map((plant) => {
              const center = toDisplayLatLng(plant.pos);
              const isMaracuya = plant.species === 'maracuya';
              const color =
                plant.overlapSeverity === 'danger'
                  ? '#dc2626'
                  : plant.overlapSeverity === 'warning'
                    ? '#f59e0b'
                    : isMaracuya
                      ? '#22c55e'
                      : '#a855f7';

              return (
                <Fragment key={plant.slotKey}>
                  {waterLayers?.showWaterlogging && atRiskPlantSet.has(plant.slotKey) && (
                    <Circle
                      center={center}
                      radius={Math.max(0.65, plantingLayout.config.canopyRadiusM * 0.6)}
                      pathOptions={{
                        color: '#ef4444',
                        weight: 2,
                        dashArray: '4 3',
                        opacity: overlayOpacity,
                        fillColor: '#ef4444',
                        fillOpacity: overlayOpacity * 0.28,
                      }}
                    />
                  )}
                  {showCanopies && (
                    <Circle
                      center={center}
                      radius={plantingLayout.config.canopyRadiusM}
                      pathOptions={{
                        color,
                        weight: 1.1,
                        opacity: overlayOpacity * 0.85,
                        fillColor: color,
                        fillOpacity: overlayOpacity * 0.24,
                      }}
                    />
                  )}
                  <CircleMarker
                    center={center}
                    radius={3.8}
                    pathOptions={{
                      color: '#ffffff',
                      weight: 1.2,
                      opacity: overlayOpacity,
                      fillColor: color,
                      fillOpacity: overlayOpacity,
                    }}
                  >
                    <Tooltip direction="top">
                      <span className="font-mono text-[11px] font-bold">
                        {plant.code} · {isMaracuya ? 'Maracuyá' : 'Granadilla'} (Surco{' '}
                        {plant.rowIndex + 1})
                      </span>
                    </Tooltip>
                  </CircleMarker>
                </Fragment>
              );
            })}

        {/* Vértices arrastrables directamente sobre el mapa satelital (P1..P4) */}
        {vertices.map((v, idx) => (
          <Marker
            key={v.id}
            position={polygonLatLngs[idx]}
            icon={vertexIcons[idx]}
            draggable={true}
            eventHandlers={{
              drag: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                const trueGps = unshiftGpsByMeters(
                  { lat: ll.lat, lng: ll.lng },
                  satAlignment,
                  frame,
                );
                onEditVertexGps(idx, trueGps);
              },
              dragend: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                const trueGps = unshiftGpsByMeters(
                  { lat: ll.lat, lng: ll.lng },
                  satAlignment,
                  frame,
                );
                onEditVertexGps(idx, trueGps);
              },
            }}
          >
            <Tooltip direction="top" offset={[0, -14]}>
              <span className="font-mono text-[11px] font-bold">
                {v.id} · {v.shortLabel} ({v.photoRef}) — Arrastra para mover
              </span>
            </Tooltip>
          </Marker>
        ))}
        {/* Mira pulsante temporal de Puntero Rápido HD */}
        {pastedDisplayLatLng && (
          <Marker position={pastedDisplayLatLng} icon={reticleIcon} interactive={false} />
        )}
      </MapContainer>

      {/* Aviso interactivo para ubicar el Tanque de Riego sobre el mapa satelital */}
      {isPlacingTank && (
        <div className="absolute top-3 left-1/2 z-[520] -translate-x-1/2 rounded-xl border border-blue-400 bg-blue-700/95 px-3.5 py-2 text-xs font-bold text-white shadow-lg">
          Haz clic sobre el mapa satelital para ubicar el Tanque / Toma de agua
        </div>
      )}

      {/* Deslizador vertical arrastrable de la Cortina Comparadora (Split View) */}
      {compareEnabled && (
        <div
          className="pointer-events-none absolute inset-y-0 z-[450]"
          style={{ left: `${splitPct}%` }}
        >
          <div className="h-full w-0.5 -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(15,23,42,0.85)]" />
          <button
            type="button"
            aria-label="Arrastrar cortina comparadora de satélites"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setIsDraggingCurtain(true);
              updateCurtainFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!isDraggingCurtain) return;
              updateCurtainFromClientX(e.clientX);
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              setIsDraggingCurtain(false);
            }}
            className="pointer-events-auto absolute top-1/2 left-0 flex h-10 w-7 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border-2 border-white bg-slate-900/90 text-white shadow-lg transition hover:bg-emerald-700"
          >
            <Columns2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Selector de Mapas Base y Capas SIEMPRE visible (z-[1000]) + utilidades de escritorio */}
      <div className="pointer-events-none absolute top-3 right-3 z-[1000] flex flex-col items-end gap-2">
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFitTrigger((t) => t + 1)}
            title="Centrar lote en el mapa"
            aria-label="Centrar lote en el mapa"
            className="ui-floating inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] sm:min-h-[34px] sm:min-w-[34px]"
          >
            <Maximize2 size={15} strokeWidth={1.65} />
          </button>

          <MapLayersSheet
            activeBase={effectiveLayerId}
            apiKeyVersion={apiKeyVersion}
            onSelectBase={handleSelectBaseChoice}
            onOpenApiKeys={onOpenApiKeys}
            waterLayers={waterLayers}
            onChangeWaterLayers={onChangeWaterLayers}
            showIrrigationNetwork={showIrrigationNetwork}
            onToggleIrrigationNetwork={onToggleIrrigationNetwork}
            atRiskPlantsCount={flowAnalysis?.atRiskPlantIds.length ?? 0}
            overlayOpacity={overlayOpacity}
            onChangeOverlayOpacity={setOverlayOpacity}
            sharpenTiles={sharpenTiles}
            onToggleSharpenTiles={() => setSharpenTiles((v) => !v)}
            compareEnabled={compareEnabled}
            onToggleCompareEnabled={() => setCompareEnabled((v) => !v)}
          />
        </div>

        {/* Barra de herramientas avanzadas de escritorio (en móvil vive dentro del bottom sheet de Capas) */}
        <div className="ui-floating pointer-events-auto hidden flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] md:flex">
          <label className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
            <span>Opacidad</span>
            <input
              type="range"
              aria-label="Opacidad de la capa superpuesta sobre el satélite"
              min={0.1}
              max={1}
              step={0.05}
              value={overlayOpacity}
              onChange={(e) => setOverlayOpacity(Number(e.target.value))}
              className="w-16"
            />
            <span className="font-data w-7 text-right text-[10.5px] font-semibold text-[var(--text-primary)]">
              {Math.round(overlayOpacity * 100)}%
            </span>
          </label>

          <div className="h-4 w-px bg-[var(--border-hairline)]" />

          <button
            type="button"
            onClick={() => setSharpenTiles((v) => !v)}
            title="Aplicar realce de nitidez sutil únicamente sobre las imágenes satelitales"
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition"
            style={
              sharpenTiles
                ? {
                    borderColor: 'var(--accent-primary)',
                    backgroundColor: 'var(--accent-primary-tint)',
                    color: 'var(--accent-primary)',
                  }
                : {
                    borderColor: 'var(--border-hairline)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Sparkles size={13} strokeWidth={1.65} />
            <span>Nitidez</span>
          </button>

          <button
            type="button"
            onClick={() => setCompareEnabled((v) => !v)}
            title="Comparar dos capas satelitales con cortina deslizante (Split View)"
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition"
            style={
              compareEnabled
                ? {
                    borderColor: 'var(--accent-water)',
                    backgroundColor: 'var(--accent-water-tint)',
                    color: 'var(--accent-water)',
                  }
                : {
                    borderColor: 'var(--border-hairline)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Columns2 size={13} strokeWidth={1.65} />
            <span>Comparar</span>
          </button>

          <button
            type="button"
            onClick={() => setQuickPointerActive((v) => !v)}
            title="Capturar coordenadas desde Google Maps u otra app (Ctrl+V o portapapeles)"
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition"
            style={
              quickPointerActive
                ? {
                    borderColor: 'var(--accent-earth)',
                    backgroundColor: 'var(--accent-earth-tint)',
                    color: 'var(--accent-earth)',
                  }
                : {
                    borderColor: 'var(--border-hairline)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Target size={13} strokeWidth={1.65} />
            <span>Puntero HD</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExternalHdMenu((v) => !v)}
            title="Referencia HD externa legal: Google Maps HD, Google Earth + KML y Copiar centroide"
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition"
            style={
              showExternalHdMenu
                ? {
                    borderColor: 'var(--text-primary)',
                    backgroundColor: 'var(--text-primary)',
                    color: 'var(--bg-surface)',
                  }
                : {
                    borderColor: 'var(--border-hairline)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Globe size={13} strokeWidth={1.65} />
            <span>Ref. HD</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAlignPanel((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition"
            style={
              showAlignPanel || hasShift
                ? {
                    borderColor: 'var(--accent-earth)',
                    backgroundColor: 'var(--accent-earth-tint)',
                    color: 'var(--accent-earth)',
                  }
                : {
                    borderColor: 'var(--border-hairline)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-secondary)',
                  }
            }
          >
            <Move size={13} strokeWidth={1.65} />
            <span>Alinear</span>
          </button>
        </div>

        {/* Barra de selección de capa derecha cuando Comparar satélites está activo */}
        {compareEnabled && (
          <div className="ui-floating pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]">
            <span className="font-bold text-slate-600">Izq: {activeLayer.shortLabel}</span>
            <span className="text-slate-300">|</span>
            <span className="font-bold text-sky-900">Der:</span>
            {SATELLITE_IMAGERY_IDS.map((id) => {
              const def = IMAGERY_LAYERS[id];
              const isRight = effectiveRightId === id;
              const missingKey = id === 'maptiler-sat' && !maptilerAvailable;
              return (
                <button
                  key={`cmp-btn-${id}`}
                  type="button"
                  onClick={() => {
                    if (missingKey) {
                      onOpenApiKeys();
                      return;
                    }
                    setCompareRightId(id);
                  }}
                  className={`rounded-md px-2 py-0.5 text-[10.5px] font-bold transition ${
                    isRight
                      ? 'bg-sky-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {def.shortLabel}
                </button>
              );
            })}
          </div>
        )}

        {/* Toolkit Legal: Referencia HD Externa (Google Maps / Google Earth + KML / Copiar centroide) */}
        {showExternalHdMenu && (
          <div className="ui-modal pointer-events-auto w-80 max-w-[90vw] rounded-lg p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-emerald-700" />
                <span className="font-extrabold text-slate-900">
                  Referencia HD Externa (Google Maps / Earth)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowExternalHdMenu(false)}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-2.5 space-y-1.5">
              <button
                type="button"
                onClick={handleOpenGoogleMapsMirror}
                className="flex w-full items-center justify-between rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-emerald-800"
              >
                <span>Abrir espejo Google Maps HD</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </button>

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={handleDownloadKmlForGoogleEarth}
                  className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-[11px] font-bold text-sky-950 transition hover:bg-sky-100"
                >
                  <span>Google Earth + KML</span>
                </button>
                <a
                  href={buildGoogleEarthWebUrl(centroidTrueGps)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50"
                >
                  <span>Earth Web</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <button
                type="button"
                onClick={handleCopyCentroid}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-slate-100"
              >
                {copiedCentroid ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                    <span className="text-emerald-800">¡Centroide copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>
                      Copiar centroide ({centroidTrueGps.lat.toFixed(5)},{' '}
                      {centroidTrueGps.lng.toFixed(5)})
                    </span>
                  </>
                )}
              </button>

              {earthKmlNotice && (
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[10.5px] font-semibold text-emerald-900">
                  KML descargado con polígono y marcadores P1..P{vertices.length}. Arrástralo en
                  Google Earth Web.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Barra de Puntero Rápido HD (Capturar coordenadas desde Portapapeles / Ctrl+V) */}
        {quickPointerActive && (
          <div className="ui-modal pointer-events-auto w-[340px] max-w-[92vw] rounded-lg p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Target className="h-3.5 w-3.5 text-amber-700" />
                <span className="font-extrabold text-amber-950">Puntero Rápido HD (Portapapeles)</span>
              </div>
              <button
                type="button"
                onClick={handleReadClipboardButton}
                className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-1 text-[10.5px] font-bold text-white hover:bg-amber-700"
              >
                <ClipboardPaste className="h-3 w-3" />
                <span>Pegar coordenada</span>
              </button>
            </div>
            <p className="mt-1 text-[10.5px] leading-snug text-amber-900">
              En Google Maps: clic derecho → copiar coordenadas → vuelve aquí o pega (Ctrl+V).
            </p>
            {pointerFeedback && (
              <p className="mt-1.5 rounded bg-white/90 px-2 py-1 text-[10.5px] font-semibold text-red-700">
                {pointerFeedback}
              </p>
            )}
          </div>
        )}

        {/* Panel desplegable: Alinear fondo (Calibrar desfase satelital ±10 m N/S/E/O) */}
        {showAlignPanel && (
          <div className="ui-modal pointer-events-auto w-72 rounded-lg p-3 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Crosshair className="h-3.5 w-3.5 text-amber-700" />
                <span className="font-bold text-slate-900">Calibrar desfase satelital</span>
              </div>
              <button
                type="button"
                onClick={() => onChangeSatAlignment({ eastM: 0, northM: 0 })}
                title="Reiniciar desfase a 0 m"
                className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-200"
              >
                <RotateCcw className="h-3 w-3" />
                <span>0 m</span>
              </button>
            </div>

            <p className="mt-1 text-[10.5px] leading-snug text-slate-500">
              Corrige el desfase de ortorrectificación en montaña (±10 m) sin alterar las medidas ni
              el área real del lote.
            </p>

            {/* Botonera N/S/E/O ±0.5 m */}
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <div className="font-mono-tabular space-y-0.5 text-[11px]">
                <p className="text-slate-600">
                  N/S:{' '}
                  <strong className="text-amber-900">
                    {satAlignment.northM >= 0 ? `+${satAlignment.northM.toFixed(1)}` : satAlignment.northM.toFixed(1)} m
                  </strong>
                </p>
                <p className="text-slate-600">
                  E/O:{' '}
                  <strong className="text-amber-900">
                    {satAlignment.eastM >= 0 ? `+${satAlignment.eastM.toFixed(1)}` : satAlignment.eastM.toFixed(1)} m
                  </strong>
                </p>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Oeste (-0.5 m)"
                  onClick={() =>
                    onChangeSatAlignment({
                      ...satAlignment,
                      eastM: clampOffset(satAlignment.eastM - 0.5),
                    })
                  }
                  className="rounded border border-slate-200 bg-slate-50 p-1.5 text-slate-700 hover:bg-amber-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    title="Norte (+0.5 m)"
                    onClick={() =>
                      onChangeSatAlignment({
                        ...satAlignment,
                        northM: clampOffset(satAlignment.northM + 0.5),
                      })
                    }
                    className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-700 hover:bg-amber-50"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Sur (-0.5 m)"
                    onClick={() =>
                      onChangeSatAlignment({
                        ...satAlignment,
                        northM: clampOffset(satAlignment.northM - 0.5),
                      })
                    }
                    className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-700 hover:bg-amber-50"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  title="Este (+0.5 m)"
                  onClick={() =>
                    onChangeSatAlignment({
                      ...satAlignment,
                      eastM: clampOffset(satAlignment.eastM + 0.5),
                    })
                  }
                  className="rounded border border-slate-200 bg-slate-50 p-1.5 text-slate-700 hover:bg-amber-50"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Sliders finos N/S y E/O (-10 a +10 m) */}
            <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2">
              <label className="block">
                <div className="flex justify-between text-[10.5px] font-medium text-slate-600">
                  <span>Norte / Sur</span>
                  <span className="font-mono-tabular font-bold">
                    {satAlignment.northM.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Desfase Norte-Sur en metros"
                  min={-10}
                  max={10}
                  step={0.5}
                  value={satAlignment.northM}
                  onChange={(e) =>
                    onChangeSatAlignment({ ...satAlignment, northM: Number(e.target.value) })
                  }
                  className="mt-0.5 h-1.5 w-full cursor-pointer accent-amber-600"
                />
              </label>

              <label className="block">
                <div className="flex justify-between text-[10.5px] font-medium text-slate-600">
                  <span>Este / Oeste</span>
                  <span className="font-mono-tabular font-bold">
                    {satAlignment.eastM.toFixed(1)} m
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Desfase Este-Oeste en metros"
                  min={-10}
                  max={10}
                  step={0.5}
                  value={satAlignment.eastM}
                  onChange={(e) =>
                    onChangeSatAlignment({ ...satAlignment, eastM: Number(e.target.value) })
                  }
                  className="mt-0.5 h-1.5 w-full cursor-pointer accent-amber-600"
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Mini-barra de acción inmediata al capturar una coordenada con Puntero Rápido HD */}
      {pastedTarget && (
        <div className="ui-modal absolute right-3 bottom-12 left-3 z-[520] flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
            <span className="font-mono-tabular font-bold text-slate-900">
              {pastedTarget.lat.toFixed(6)}, {pastedTarget.lng.toFixed(6)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Seleccionar vértice a mover"
              value={Math.min(targetVertexIdx, Math.max(0, vertices.length - 1))}
              onChange={(e) => setTargetVertexIdx(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono-tabular text-[11px] font-bold text-slate-800"
            >
              {vertices.map((v, idx) => (
                <option key={v.id} value={idx}>
                  {v.id}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                const idx = Math.min(targetVertexIdx, Math.max(0, vertices.length - 1));
                onEditVertexGps(idx, pastedTarget);
                setPastedTarget(null);
              }}
              className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800"
            >
              Mover vértice {vertices[Math.min(targetVertexIdx, Math.max(0, vertices.length - 1))]?.id ?? 'P1'} aquí
            </button>

            <button
              type="button"
              onClick={() => {
                onAppendVertexGps(pastedTarget);
                setPastedTarget(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-800"
            >
              <PlusCircle className="h-3 w-3" />
              <span>Agregar como nuevo vértice</span>
            </button>

            <button
              type="button"
              onClick={() => setPanNonce((n) => n + 1)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              Centrar sin editar
            </button>

            <button
              type="button"
              onClick={() => setPastedTarget(null)}
              className="rounded-lg border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {/* Aviso discreto no bloqueante de resiliencia ante errores de tiles en WebView / red */}
      {tileErrorNotice && (
        <div className="ui-modal absolute right-3 bottom-12 left-3 z-[1000] flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs sm:right-auto sm:max-w-lg">
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle
              size={15}
              strokeWidth={1.65}
              className="mt-0.5 shrink-0 text-[var(--accent-earth)]"
            />
            <span className="leading-snug text-[var(--text-primary)]">
              {tileErrorNotice.message}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {tileErrorNotice.layerId !== 'esri-hd' && tileErrorNotice.reason !== 'offline' && (
              <button
                type="button"
                onClick={() => {
                  setBaseLayerId('esri-hd');
                  onChangeSatelliteId('esri-hd');
                  setTileErrorNotice(null);
                }}
                className="min-h-[34px] rounded-md border border-[var(--accent-primary)] bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--accent-primary-hover)]"
              >
                Cambiar a Esri HD
              </button>
            )}
            {onSwitchToCad && (
              <button
                type="button"
                onClick={() => {
                  setTileErrorNotice(null);
                  onSwitchToCad();
                }}
                className="min-h-[34px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                Plano Técnico
              </button>
            )}
            <button
              type="button"
              onClick={() => setTileErrorNotice(null)}
              aria-label="Ocultar aviso de mapa"
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
            >
              <X size={14} strokeWidth={1.65} />
            </button>
          </div>
        </div>
      )}

      {/* Resumen compacto inferior izquierdo */}
      <div className="ui-floating pointer-events-none absolute bottom-3 left-3 z-[500] hidden items-center gap-2 rounded-md px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] sm:flex">
        <span className="font-mono-tabular font-bold text-emerald-900">
          {metrics.areaM2.toFixed(1)} m²
        </span>
        <span className="text-slate-300">|</span>
        <span>Arrastra P1–P{vertices.length} sobre el satélite para recalcular</span>
      </div>
    </div>
  );
}

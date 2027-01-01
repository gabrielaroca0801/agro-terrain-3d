import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crosshair,
  Layers,
  Maximize2,
  Move,
  RotateCcw,
} from 'lucide-react';
import {
  IMAGERY_LAYERS,
  MAP_2D_LAYER_IDS,
  isImageryLayerAvailable,
  localToGps,
  shiftGpsByMeters,
  unshiftGpsByMeters,
  type GpsCoord,
  type LocalFrame,
  type MapBaseLayerId,
  type PlotVertex,
  type Point2D,
  type PolygonMetrics,
  type SatelliteAlignmentOffset,
  type SatelliteImageryId,
  type TerrainObstacle,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';
import type { TrellisStructureSummary } from '../structure';

interface SatelliteMap2DProps {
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
  onOpenApiKeys: () => void;
  apiKeyVersion: number;
  onEditVertexGps: (idx: number, nextGps: GpsCoord) => void;
  showPlants: boolean;
  showCanopies: boolean;
  showStructure: boolean;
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

/**
 * Mantiene el mapa Leaflet ajustado cuando cambia el tamaño del contenedor (ej. 2D vs 2D+3D)
 * y permite centrar el lote con un clic.
 */
function MapViewportSync({
  boundsLatLng,
  fitTrigger,
}: {
  boundsLatLng: [number, number][];
  fitTrigger: number;
}) {
  const map = useMap();
  const hasFittedInitialRef = useRef(false);

  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    if (boundsLatLng.length < 3) return;
    if (!hasFittedInitialRef.current || fitTrigger > 0) {
      hasFittedInitialRef.current = true;
      map.fitBounds(L.latLngBounds(boundsLatLng), { padding: [46, 46], maxZoom: 20 });
    }
  }, [boundsLatLng, fitTrigger, map]);

  return null;
}

export function SatelliteMap2D({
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
  onOpenApiKeys,
  apiKeyVersion,
  onEditVertexGps,
  showPlants,
  showCanopies,
  showStructure,
}: SatelliteMap2DProps) {
  const [baseLayerId, setBaseLayerId] = useState<MapBaseLayerId>(activeSatelliteId);
  const [sentinelUseFallback2024, setSentinelUseFallback2024] = useState(false);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(0.82);
  const [showAlignPanel, setShowAlignPanel] = useState<boolean>(false);
  const [fitTrigger, setFitTrigger] = useState<number>(0);

  // Sincronizar si el usuario cambia la fuente satelital desde 3D o desde el Radar
  useEffect(() => {
    setBaseLayerId((prev) => (IMAGERY_LAYERS[prev].isSatellite ? activeSatelliteId : prev));
  }, [activeSatelliteId]);

  const maptilerAvailable = (() => {
    void apiKeyVersion;
    return isImageryLayerAvailable('maptiler-sat');
  })();

  const effectiveLayerId: MapBaseLayerId =
    baseLayerId === 'maptiler-sat' && !maptilerAvailable ? 'esri-hd' : baseLayerId;
  const activeLayer = IMAGERY_LAYERS[effectiveLayerId];
  const activeTileUrl =
    activeLayer.getLeafletUrl(
      effectiveLayerId === 'sentinel2-recent' ? sentinelUseFallback2024 : false,
    ) ?? IMAGERY_LAYERS['esri-hd'].getLeafletUrl()!;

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

  const initialCenter = useMemo<[number, number]>(() => {
    const c = shiftGpsByMeters(localToGps(metrics.centroid, frame), satAlignment, frame);
    return [c.lat, c.lng];
  }, [frame, metrics.centroid, satAlignment]);

  const vertexIcons = useMemo(
    () => vertices.map((v) => createVertexDivIcon(v.id, v.id === 'P4', v.id === 'P1')),
    [vertices],
  );

  const hasShift = Math.abs(satAlignment.eastM) > 0.01 || Math.abs(satAlignment.northM) > 0.01;

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-900">
      <MapContainer
        center={initialCenter}
        zoom={18}
        maxZoom={22}
        zoomControl={false}
        attributionControl={true}
        preferCanvas={true}
        className="h-full w-full"
      >
        <TileLayer
          key={`${activeLayer.id}-${sentinelUseFallback2024 ? '2024' : '2025'}-${apiKeyVersion}`}
          url={activeTileUrl}
          attribution={activeLayer.attribution}
          maxZoom={activeLayer.maxZoom}
          maxNativeZoom={activeLayer.maxNativeZoom}
          eventHandlers={
            effectiveLayerId === 'sentinel2-recent' && !sentinelUseFallback2024
              ? {
                  tileerror: () => {
                    setSentinelUseFallback2024(true);
                  },
                }
              : undefined
          }
        />

        <MapViewportSync boundsLatLng={polygonLatLngs} fitTrigger={fitTrigger} />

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
              const isCrit = sp.status === 'critical';
              const isWarn = sp.status === 'warning';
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
      </MapContainer>

      {/* Selector de capa base + opacidad (esquina superior derecha) */}
      <div className="absolute top-3 right-3 z-[500] flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center justify-end gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur-xs">
          <Layers className="ml-1.5 h-3.5 w-3.5 text-slate-500" />
          {MAP_2D_LAYER_IDS.map((id) => {
            const layerDef = IMAGERY_LAYERS[id];
            const active = effectiveLayerId === id;
            const missingKey = id === 'maptiler-sat' && !maptilerAvailable;
            return (
              <button
                key={id}
                type="button"
                title={
                  missingKey
                    ? 'Requiere API Key gratuita ($0) — clic para configurar'
                    : layerDef.name
                }
                onClick={() => {
                  if (missingKey) {
                    onOpenApiKeys();
                    return;
                  }
                  setBaseLayerId(id);
                  if (layerDef.isSatellite) {
                    onChangeSatelliteId(id as SatelliteImageryId);
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                  active
                    ? 'bg-emerald-700 text-white shadow-2xs'
                    : missingKey
                      ? 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{layerDef.shortLabel}</span>
                {missingKey && (
                  <span className="rounded bg-amber-200/90 px-1 text-[9px] font-extrabold text-amber-950">
                    Requiere API Key $0
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Control de opacidad + botón de calibración de desfase satelital */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-md backdrop-blur-xs">
          <label className="flex items-center gap-1.5 font-semibold text-slate-700">
            <span>Opacidad</span>
            <input
              type="range"
              aria-label="Opacidad de la capa superpuesta sobre el satélite"
              min={0.1}
              max={1}
              step={0.05}
              value={overlayOpacity}
              onChange={(e) => setOverlayOpacity(Number(e.target.value))}
              className="h-1.5 w-16 cursor-pointer accent-emerald-700"
            />
            <span className="font-mono-tabular w-7 text-right text-[10.5px] font-bold text-slate-800">
              {Math.round(overlayOpacity * 100)}%
            </span>
          </label>

          <div className="h-4 w-px bg-slate-200" />

          <button
            type="button"
            onClick={() => setShowAlignPanel((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
              showAlignPanel || hasShift
                ? 'bg-amber-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Move className="h-3 w-3" />
            <span>Alinear fondo</span>
          </button>

          <button
            type="button"
            onClick={() => setFitTrigger((t) => t + 1)}
            title="Centrar lote en el mapa"
            className="rounded-lg bg-slate-100 p-1 text-slate-700 hover:bg-slate-200"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Panel desplegable: Alinear fondo (Calibrar desfase satelital ±10 m N/S/E/O) */}
        {showAlignPanel && (
          <div className="w-72 rounded-xl border border-amber-200 bg-white/97 p-3 text-xs shadow-lg backdrop-blur-xs">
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

      {/* Resumen compacto inferior izquierdo */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-[500] flex items-center gap-2 rounded-lg border border-slate-200/90 bg-white/94 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-xs backdrop-blur-xs">
        <span className="font-mono-tabular font-bold text-emerald-900">
          {metrics.areaM2.toFixed(1)} m²
        </span>
        <span className="text-slate-300">|</span>
        <span>Arrastra P1–P4 sobre el satélite para recalcular</span>
      </div>
    </div>
  );
}

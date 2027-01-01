import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  GripVertical,
  List,
  Navigation,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  L_SHAPE_DEMO_VERTICES,
  SOTARA_DEFAULT_VERTICES,
  computeTurfAreaM2,
  createLocalFrame,
  detectPolygonKinks,
  gpsToLocal,
  parseCoordinateText,
  parseGeoJsonPolygon,
  parseKmlPolygon,
  serializePolygonToGeoJson,
  serializePolygonToKml,
  toVertexSeeds,
  type GpsCoord,
  type GpsVertexSeed,
  type ParsedVertexDraft,
  type PlotVertex,
} from '../geo';

type ModalTab = 'individual' | 'paste' | 'gps' | 'files';

interface DefineTerrainModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentVertices: PlotVertex[];
  currentPlotName: string;
  currentAreaM2: number;
  activePlantsCount: number;
  totalPostsCount: number;
  onApplyTerrain: (seeds: GpsVertexSeed[], plotName: string) => void;
  onLoadSotaraExample: () => void;
}

interface GpsReading {
  lat: number;
  lng: number;
  accuracy: number;
}

/**
 * Vista previa SVG compacta para visualizar cualquier polígono de N vértices y sus cruces (kinks)
 * antes de aplicarlo al proyecto.
 */
function MiniPolygonPreview({
  drafts,
  hasKinks,
}: {
  drafts: ParsedVertexDraft[];
  hasKinks: boolean;
}) {
  const projected = useMemo(() => {
    if (drafts.length < 3) return null;
    const frame = createLocalFrame(drafts[0].gps, drafts[1].gps);
    const pts = drafts.map((d) => gpsToLocal(d.gps, frame));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    const pad = 16;
    const scale = Math.min((220 - pad * 2) / w, (130 - pad * 2) / h);
    const ox = pad + (220 - pad * 2 - w * scale) * 0.5 - minX * scale;
    const oy = pad + (130 - pad * 2 - h * scale) * 0.5 - minY * scale;
    return pts.map((p) => ({ x: ox + p.x * scale, y: oy + p.y * scale }));
  }, [drafts]);

  if (!projected) {
    return (
      <div className="flex h-[130px] w-full items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-[11px] text-slate-400">
        Se necesitan al menos 3 vértices
      </div>
    );
  }

  const polyStr = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <svg viewBox="0 0 220 130" className="h-[130px] w-full rounded-lg border border-slate-200 bg-slate-50">
      <polygon
        points={polyStr}
        fill={hasKinks ? 'rgba(239,68,68,0.18)' : 'rgba(16,185,129,0.16)'}
        stroke={hasKinks ? '#dc2626' : '#047857'}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {projected.map((p, idx) => (
        <g key={idx}>
          <circle cx={p.x} cy={p.y} r="3.2" fill={idx === 0 ? '#0f766e' : '#047857'} />
          {projected.length <= 16 && (
            <text
              x={p.x + 5}
              y={p.y - 4}
              fontFamily="ui-monospace, monospace"
              fontSize="8"
              fontWeight="700"
              fill="#334155"
            >
              P{idx + 1}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

export function DefineTerrainModal({
  isOpen,
  onClose,
  currentVertices,
  currentPlotName,
  currentAreaM2,
  activePlantsCount,
  totalPostsCount,
  onApplyTerrain,
  onLoadSotaraExample,
}: DefineTerrainModalProps) {
  const [tab, setTab] = useState<ModalTab>('individual');
  const [plotName, setPlotName] = useState(currentPlotName);
  const [drafts, setDrafts] = useState<ParsedVertexDraft[]>([]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  // Tab 2: Pegar texto en bloque
  const [pasteText, setPasteText] = useState('');

  // Tab 3: Captura GPS en campo (8-10 lecturas durante 5 s)
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'sampling' | 'done' | 'error'>('idle');
  const [gpsReadings, setGpsReadings] = useState<GpsReading[]>([]);
  const [gpsSecondsLeft, setGpsSecondsLeft] = useState(5.0);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsPointLabel, setGpsPointLabel] = useState('');
  const watchIdRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  // Tab 4: Importar/Exportar GeoJSON & KML
  const [fileFeedback, setFileFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPlotName(currentPlotName);
    setDrafts(
      currentVertices.map((v, idx) => ({
        id: `P${idx + 1}`,
        label: v.shortLabel || `Vértice ${idx + 1}`,
        gps: { lat: v.gps.lat, lng: v.gps.lng },
      })),
    );
    setFileFeedback(null);
  }, [currentPlotName, currentVertices, isOpen]);

  // Limpiar watchPosition si se cierra el modal
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  const parsedPaste = useMemo(() => parseCoordinateText(pasteText), [pasteText]);

  const activePreviewDrafts = tab === 'paste' && parsedPaste.vertices.length >= 3 ? parsedPaste.vertices : drafts;

  const turfAnalysis = useMemo(() => {
    const gpsList = activePreviewDrafts.map((d) => d.gps);
    if (gpsList.length < 3) {
      return { areaM2: 0, hasKinks: false, kinkCount: 0 };
    }
    const kinks = detectPolygonKinks(gpsList);
    const areaM2 = computeTurfAreaM2(gpsList);
    return {
      areaM2,
      hasKinks: kinks.hasKinks,
      kinkCount: kinks.kinkPoints.length,
    };
  }, [activePreviewDrafts]);

  // Promedio ponderado por precisión (1 / accuracy²) de las lecturas GPS capturadas
  const averagedGps = useMemo(() => {
    if (gpsReadings.length === 0) return null;
    let wSum = 0;
    let latSum = 0;
    let lngSum = 0;
    let accSum = 0;
    for (const r of gpsReadings) {
      const safeAcc = Math.max(1, r.accuracy);
      const w = 1 / (safeAcc * safeAcc);
      wSum += w;
      latSum += r.lat * w;
      lngSum += r.lng * w;
      accSum += safeAcc;
    }
    return {
      lat: latSum / wSum,
      lng: lngSum / wSum,
      avgAccuracyM: accSum / gpsReadings.length,
      bestAccuracyM: Math.min(...gpsReadings.map((r) => r.accuracy)),
    };
  }, [gpsReadings]);

  if (!isOpen) return null;

  const reindex = (list: ParsedVertexDraft[]): ParsedVertexDraft[] =>
    list.map((item, idx) => ({ ...item, id: `P${idx + 1}` }));

  const handleAddVertex = () => {
    setDrafts((prev) => {
      if (prev.length === 0) {
        return [{ id: 'P1', label: 'Vértice 1', gps: { lat: 2.1929, lng: -76.6342 } }];
      }
      const last = prev[prev.length - 1];
      const first = prev[0];
      const midGps: GpsCoord = {
        lat: Number(((last.gps.lat + first.gps.lat) * 0.5).toFixed(7)),
        lng: Number(((last.gps.lng + first.gps.lng) * 0.5).toFixed(7)),
      };
      return reindex([
        ...prev,
        { id: `P${prev.length + 1}`, label: `Vértice ${prev.length + 1}`, gps: midGps },
      ]);
    });
  };

  const handleRemoveVertex = (idx: number) => {
    if (drafts.length <= 3) return;
    setDrafts((prev) => reindex(prev.filter((_, i) => i !== idx)));
  };

  const handleMoveVertex = (from: number, to: number) => {
    if (to < 0 || to >= drafts.length || from === to) return;
    setDrafts((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return reindex(next);
    });
  };

  const stopGpsSampling = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleStartGpsCapture = () => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      setGpsError('Tu navegador no soporta geolocalización (navigator.geolocation).');
      return;
    }
    stopGpsSampling();
    setGpsReadings([]);
    setGpsError(null);
    setGpsSecondsLeft(5.0);
    setGpsStatus('sampling');

    const startTime = Date.now();
    const durationMs = 5000;
    const maxSamples = 10;

    timerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startTime;
      const rem = Math.max(0, (durationMs - elapsed) / 1000);
      setGpsSecondsLeft(rem);
      if (elapsed >= durationMs) {
        stopGpsSampling();
        setGpsStatus('done');
      }
    }, 100);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const reading: GpsReading = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? 15,
        };
        setGpsReadings((prev) => {
          const next = [...prev, reading];
          if (next.length >= maxSamples) {
            stopGpsSampling();
            setGpsStatus('done');
            setGpsSecondsLeft(0);
          }
          return next;
        });
      },
      (err) => {
        stopGpsSampling();
        setGpsStatus('error');
        setGpsError(
          err.code === 1
            ? 'Permiso de ubicación denegado. Activa el GPS en el navegador.'
            : 'No se pudo obtener señal GPS. Intenta al aire libre.',
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  };

  const handleAddCapturedGpsVertex = () => {
    if (!averagedGps) return;
    setDrafts((prev) =>
      reindex([
        ...prev,
        {
          id: `P${prev.length + 1}`,
          label: gpsPointLabel.trim() || `GPS ${prev.length + 1}`,
          gps: {
            lat: Number(averagedGps.lat.toFixed(7)),
            lng: Number(averagedGps.lng.toFixed(7)),
          },
        },
      ]),
    );
    setGpsPointLabel('');
    setGpsReadings([]);
    setGpsStatus('idle');
  };

  const handleImportGeoFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      const lower = file.name.toLowerCase();
      const parsed = lower.endsWith('.kml')
        ? parseKmlPolygon(content)
        : parseGeoJsonPolygon(content);

      if (!parsed.ok) {
        setFileFeedback({ kind: 'err', text: parsed.error });
        return;
      }
      setDrafts(parsed.vertices);
      if (parsed.name) setPlotName(parsed.name);
      setFileFeedback({
        kind: 'ok',
        text: `Archivo "${file.name}" cargado (${parsed.vertices.length} vértices). Revisa la vista previa y pulsa "Aplicar terreno".`,
      });
    };
    reader.onerror = () => setFileFeedback({ kind: 'err', text: 'Error leyendo el archivo.' });
    reader.readAsText(file);
  };

  const handleDownloadGeoJson = () => {
    const text = serializePolygonToGeoJson(
      currentVertices.map((v) => v.gps),
      {
        name: plotName || currentPlotName,
        areaM2: currentAreaM2,
        activePlants: activePlantsCount,
        totalPosts: totalPostsCount,
      },
    );
    const blob = new Blob([text], { type: 'application/geo+json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'terreno-agro-3d.geojson';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadKml = () => {
    const text = serializePolygonToKml(
      currentVertices.map((v) => v.gps),
      { name: plotName || currentPlotName, areaM2: currentAreaM2 },
    );
    const blob = new Blob([text], { type: 'application/vnd.google-earth.kml+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'terreno-agro-3d.kml';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyCurrentDrafts = () => {
    const source = tab === 'paste' && parsedPaste.vertices.length >= 3 ? parsedPaste.vertices : drafts;
    if (source.length < 3) return;
    onApplyTerrain(toVertexSeeds(source), plotName.trim() || `Lote (${source.length} vértices)`);
    onClose();
  };

  const accuracyTrafficLight = averagedGps
    ? averagedGps.avgAccuracyM <= 5
      ? { color: 'bg-emerald-500', text: 'Excelente (≤ 5 m)', badge: 'bg-emerald-100 text-emerald-900' }
      : averagedGps.avgAccuracyM <= 12
        ? { color: 'bg-amber-500', text: 'Moderada (5–12 m)', badge: 'bg-amber-100 text-amber-900' }
        : { color: 'bg-red-500', text: 'Baja (> 12 m)', badge: 'bg-red-100 text-red-900' }
    : null;

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/45 p-3">
      <div className="ui-modal flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg">
        {/* Encabezado del modal */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)] sm:text-[15px]">
              Definir Terreno Universal (3 a 100+ vértices · Turf.js)
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Soporta lotes irregulares, en forma de &quot;L&quot; o &quot;U&quot; con área geodésica y
              margen negativo real.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onLoadSotaraExample();
                onClose();
              }}
              className="ui-btn-touch inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
            >
              <Sparkles size={14} strokeWidth={1.65} className="text-[var(--accent-primary)]" />
              <span>Cargar proyecto de ejemplo</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar modal Definir Terreno"
              className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X size={16} strokeWidth={1.65} />
            </button>
          </div>
        </div>

        {/* Pestañas de los 4 métodos de entrada */}
        <div className="border-b border-slate-200 bg-white px-5 pt-3">
          <div className="grid grid-cols-2 gap-1.5 pb-3 sm:grid-cols-4">
            {(
              [
                { id: 'individual', label: '1. Individual', icon: List },
                { id: 'paste', label: '2. Pegar texto', icon: FileText },
                { id: 'gps', label: '3. Captura GPS', icon: Navigation },
                { id: 'files', label: '4. GeoJSON / KML', icon: FileCode2 },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                  tab === id
                    ? 'border-emerald-600 bg-emerald-700 text-white shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Cuerpo principal + columna de vista previa Turf */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            {/* Nombre del lote */}
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                <span className="font-bold text-slate-500">Nombre:</span>
                <input
                  type="text"
                  value={plotName}
                  onChange={(e) => setPlotName(e.target.value)}
                  className="w-full bg-transparent font-semibold text-slate-900 focus:outline-none"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  setPlotName('Lote en "L" (6 vértices · Demo Turf)');
                  setDrafts(
                    L_SHAPE_DEMO_VERTICES.map((v) => ({
                      id: v.id,
                      label: v.shortLabel,
                      gps: { ...v.gps },
                    })),
                  );
                  setTab('individual');
                }}
                className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-bold text-teal-900 hover:bg-teal-100"
              >
                Probar forma en &quot;L&quot; (6 pts)
              </button>
            </div>

            {/* TAB 1: Individual */}
            {tab === 'individual' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    Lista de vértices ({drafts.length}) — arrastra o usa ↑↓ para reordenar
                  </span>
                  <button
                    type="button"
                    onClick={handleAddVertex}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Agregar vértice</span>
                  </button>
                </div>

                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {drafts.map((v, idx) => (
                    <div
                      key={`${v.id}-${idx}`}
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx !== null) handleMoveVertex(dragIdx, idx);
                        setDragIdx(null);
                      }}
                      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-xs"
                    >
                      <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-slate-400" />
                      <span className="w-8 rounded bg-emerald-700 px-1.5 py-0.5 text-center font-mono-tabular text-[10.5px] font-bold text-white">
                        P{idx + 1}
                      </span>
                      <input
                        type="text"
                        value={v.label}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, label: e.target.value } : item,
                            ),
                          )
                        }
                        className="w-28 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                        placeholder="Etiqueta"
                      />
                      <input
                        type="number"
                        step="0.00001"
                        aria-label={`Latitud P${idx + 1}`}
                        value={v.gps.lat}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isFinite(val)) {
                            setDrafts((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, gps: { ...item.gps, lat: val } } : item,
                              ),
                            );
                          }
                        }}
                        className="font-mono-tabular w-28 rounded border border-slate-200 bg-white px-2 py-1 text-right text-xs"
                      />
                      <input
                        type="number"
                        step="0.00001"
                        aria-label={`Longitud P${idx + 1}`}
                        value={v.gps.lng}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (Number.isFinite(val)) {
                            setDrafts((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, gps: { ...item.gps, lng: val } } : item,
                              ),
                            );
                          }
                        }}
                        className="font-mono-tabular w-28 rounded border border-slate-200 bg-white px-2 py-1 text-right text-xs"
                      />
                      <div className="ml-auto flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveVertex(idx, idx - 1)}
                          title="Subir"
                          className="rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === drafts.length - 1}
                          onClick={() => handleMoveVertex(idx, idx + 1)}
                          title="Bajar"
                          className="rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={drafts.length <= 3}
                          onClick={() => handleRemoveVertex(idx)}
                          title="Eliminar vértice"
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 2: Pegar texto en bloque */}
            {tab === 'paste' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-700">
                    Pega coordenadas desde WhatsApp, Excel o Google Maps
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setPasteText(
                        L_SHAPE_DEMO_VERTICES.map(
                          (v) => `${v.id} (${v.shortLabel}): ${v.gps.lat}, ${v.gps.lng}`,
                        ).join('\n'),
                      )
                    }
                    className="text-[11px] font-bold text-emerald-700 hover:underline"
                  >
                    Pegar ejemplo en &quot;L&quot;
                  </button>
                </div>

                <textarea
                  rows={7}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`Ejemplos soportados:\nP1: 2.1929216, -76.6342497\nP2; 2,1928272; -76,6340586\nP3\t2.1926864\t-76.6340995\n2.1927625, -76.6342142`}
                  className="font-mono-tabular w-full rounded-xl border border-slate-300 bg-slate-50 p-3 text-xs text-slate-800 focus:border-emerald-600 focus:bg-white focus:outline-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-emerald-800">
                    Detectados: {parsedPaste.vertices.length} vértices válidos
                  </span>
                  {parsedPaste.vertices.length >= 3 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrafts(parsedPaste.vertices);
                        setTab('individual');
                      }}
                      className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-900 hover:bg-emerald-100"
                    >
                      Pasar a editor individual
                    </button>
                  )}
                </div>

                {parsedPaste.errors.length > 0 && (
                  <div className="max-h-20 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                    {parsedPaste.errors.map((err, i) => (
                      <p key={i}>{err}</p>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: Captura GPS en campo (promedio de 8-10 lecturas en 5 segundos) */}
            {tab === 'gps' && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Captura promediada de punto GPS en campo
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Párate en una esquina del terreno y toma entre 8 y 10 lecturas durante 5 segundos
                    para promediar el error de satélites.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={gpsPointLabel}
                    onChange={(e) => setGpsPointLabel(e.target.value)}
                    placeholder={`Etiqueta (ej. Esquina ${drafts.length + 1})`}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    disabled={gpsStatus === 'sampling'}
                    onClick={handleStartGpsCapture}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    <span>
                      {gpsStatus === 'sampling'
                        ? `Midiendo (${gpsReadings.length}/10 · ${gpsSecondsLeft.toFixed(1)}s)`
                        : 'Capturar punto GPS (5s)'}
                    </span>
                  </button>
                </div>

                {gpsStatus === 'sampling' && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-emerald-600 transition-all"
                      style={{ width: `${Math.min(100, ((5 - gpsSecondsLeft) / 5) * 100)}%` }}
                    />
                  </div>
                )}

                {gpsError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs font-medium text-red-800">
                    {gpsError}
                  </div>
                )}

                {averagedGps && accuracyTrafficLight && (
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`h-3 w-3 rounded-full ${accuracyTrafficLight.color}`} />
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${accuracyTrafficLight.badge}`}
                        >
                          Precisión: ±{averagedGps.avgAccuracyM.toFixed(1)} m ·{' '}
                          {accuracyTrafficLight.text}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {gpsReadings.length} lecturas (mejor ±{averagedGps.bestAccuracyM.toFixed(1)}m)
                      </span>
                    </div>

                    <p className="font-mono-tabular mt-2 text-xs font-bold text-slate-900">
                      Promedio: {averagedGps.lat.toFixed(7)}, {averagedGps.lng.toFixed(7)}
                    </p>

                    <button
                      type="button"
                      onClick={handleAddCapturedGpsVertex}
                      className="mt-2.5 w-full rounded-lg bg-teal-700 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
                    >
                      Agregar este punto como P{drafts.length + 1}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: Importar / Exportar GeoJSON y KML */}
            {tab === 'files' && (
              <div className="space-y-3">
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
                  <Upload className="mx-auto h-7 w-7 text-emerald-700" />
                  <p className="mt-2 text-xs font-bold text-slate-800">
                    Importar polígono desde GeoJSON (.geojson) o Google Earth (.kml)
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Soporta polígonos de 3 a 100+ vértices creados en QGIS, Google Earth o My Maps.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Seleccionar archivo .geojson o .kml</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".geojson,.json,.kml,application/geo+json,application/vnd.google-earth.kml+xml"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        handleImportGeoFile(f);
                        e.target.value = '';
                      }
                    }}
                  />
                </div>

                {fileFeedback && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                      fileFeedback.kind === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    {fileFeedback.text}
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-xs font-bold text-slate-800">Exportar terreno actual</p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadGeoJson}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-700" />
                      <span>Descargar .GeoJSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadKml}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-100"
                    >
                      <Download className="h-3.5 w-3.5 text-sky-700" />
                      <span>Descargar .KML (Earth)</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Columna derecha: Vista previa en vivo + validación Turf.js */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <h3 className="text-xs font-bold tracking-wider text-slate-600 uppercase">
              Vista Previa (Turf.js)
            </h3>

            <MiniPolygonPreview drafts={activePreviewDrafts} hasKinks={turfAnalysis.hasKinks} />

            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-lg bg-white p-2 ring-1 ring-slate-200">
                <p className="text-[10px] text-slate-500">Vértices</p>
                <p className="font-mono-tabular text-base font-extrabold text-slate-900">
                  {activePreviewDrafts.length}
                </p>
              </div>
              <div className="rounded-lg bg-white p-2 ring-1 ring-slate-200">
                <p className="text-[10px] text-slate-500">Área geodésica</p>
                <p className="font-mono-tabular text-base font-extrabold text-emerald-900">
                  {turfAnalysis.areaM2.toFixed(1)} m²
                </p>
              </div>
            </div>

            {turfAnalysis.hasKinks ? (
              <div className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-2.5 text-[11px] font-semibold text-red-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>
                  ¡Alerta `turf.kinks`! Se detectaron {turfAnalysis.kinkCount} cruce(s) de bordes.
                  Reordena los vértices para cerrar el perímetro sin cruces.
                </span>
              </div>
            ) : activePreviewDrafts.length >= 3 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] font-semibold text-emerald-900">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>Polígono simple válido sin cruces de bordes.</span>
              </div>
            ) : null}

            <div className="rounded-lg bg-white p-2.5 text-[10.5px] text-slate-500 ring-1 ring-slate-200/80">
              <p className="font-bold text-slate-700">Lote piloto Sotará (4 vértices)</p>
              <p className="mt-0.5">
                Puedes volver en 1 clic al proyecto de ejemplo ({SOTARA_DEFAULT_VERTICES.length}{' '}
                vértices originales) desde el botón superior.
              </p>
            </div>
          </div>
        </div>

        {/* Pie del modal */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <span className="text-[11px] text-slate-500">
            El borde P1 → P2 define la línea base de replanteo (+X).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={activePreviewDrafts.length < 3}
              onClick={handleApplyCurrentDrafts}
              className="rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-45"
            >
              Aplicar terreno ({activePreviewDrafts.length} vértices)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

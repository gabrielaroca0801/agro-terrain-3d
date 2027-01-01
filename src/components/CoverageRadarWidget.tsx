import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe2,
  Layers,
  Loader2,
  Radar,
  RefreshCw,
  Satellite,
  Sparkles,
  X,
} from 'lucide-react';
import {
  IMAGERY_LAYERS,
  buildRadarRecommendation,
  isImageryLayerAvailable,
  type RadarScanReport,
  type SatelliteImageryId,
} from '../geo';

interface CoverageRadarWidgetProps {
  report: RadarScanReport | null;
  isScanning: boolean;
  isSmallPlot: boolean;
  centroidGps: { lat: number; lng: number };
  activeSatelliteId: SatelliteImageryId;
  apiKeyVersion: number;
  onSelectSatelliteLayer: (id: SatelliteImageryId) => void;
  onOpenApiKeys: () => void;
  onRescan: () => void;
}

export function CoverageRadarWidget({
  report,
  isScanning,
  isSmallPlot,
  centroidGps,
  activeSatelliteId,
  apiKeyVersion,
  onSelectSatelliteLayer,
  onOpenApiKeys,
  onRescan,
}: CoverageRadarWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Cerrar el panel flotante al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const maptilerAvailable = (() => {
    void apiKeyVersion;
    return isImageryLayerAvailable('maptiler-sat');
  })();

  const handleCopyCoords = async () => {
    const text = `${centroidGps.lat.toFixed(6)}, ${centroidGps.lng.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCoords(true);
      window.setTimeout(() => setCopiedCoords(false), 2200);
    } catch {
      // Fallback silencioso
      window.prompt('Coordenadas del lote (Lat, Lng):', text);
    }
  };

  // Construcción de la etiqueta compacta de la barra superior
  const buildCompactLabel = (): string => {
    if (isScanning && !report) return 'Radar · Escaneando...';
    if (!report) return 'Radar · Cobertura';

    const parts: string[] = ['Radar'];
    if (report.esri.status === 'ok') {
      const resShort =
        report.esri.resolutionM !== undefined ? ` (${report.esri.resolutionM.toFixed(1)}m)` : '';
      const dateShort =
        report.esri.captureDateLabel && report.esri.captureDateLabel !== 'Fecha no disp.'
          ? report.esri.captureDateLabel
          : 'Esri';
      parts.push(`Foto ${dateShort}${resShort}`);
    }

    if (report.usgs3dep.status !== 'out-of-coverage') {
      parts.push(
        report.usgs3dep.status === 'ok' && report.usgs3dep.totalProducts > 0
          ? 'USGS 3DEP'
          : 'USGS 0',
      );
    } else if (report.igac.status !== 'out-of-coverage') {
      if (report.igac.status === 'ok' && report.igac.products.length > 0) {
        parts.push('IGAC OK');
      } else if (report.igac.status === 'cors-blocked') {
        parts.push('IGAC');
      } else {
        parts.push('IGAC 0');
      }
      parts.push(`LiDAR ${report.opentopo.lidarCount}`);
    } else {
      parts.push(`LiDAR ${report.opentopo.lidarCount}`);
    }

    return parts.join(' · ');
  };

  const hasOutdatedAlert = Boolean(report?.esri.isOutdated);
  const recommendation = buildRadarRecommendation(report, isSmallPlot);

  return (
    <div ref={containerRef} className="relative">
      {/* Control compacto de Radar en barra superior */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        title={`${buildCompactLabel()} — Abrir Radar de Cobertura y Precisión`}
        className="ui-btn-touch inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition"
        style={
          isOpen
            ? {
                borderColor: 'var(--accent-primary)',
                backgroundColor: 'var(--accent-primary-tint)',
                color: 'var(--accent-primary)',
              }
            : {
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
              }
        }
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor: hasOutdatedAlert
              ? 'var(--accent-earth)'
              : report
                ? 'var(--accent-primary)'
                : 'var(--text-muted)',
          }}
        />
        {isScanning ? (
          <Loader2 size={14} strokeWidth={1.65} className="shrink-0 animate-spin text-[var(--text-secondary)]" />
        ) : (
          <Radar size={15} strokeWidth={1.65} className="shrink-0 text-[var(--text-secondary)]" />
        )}
        <span className="hidden xl:inline">Radar</span>
      </button>

      {/* Panel flotante "Radar de Cobertura y Precisión" */}
      {isOpen && (
        <div className="ui-modal absolute right-0 z-[1200] mt-2 flex max-h-[82vh] w-[360px] max-w-[94vw] flex-col overflow-hidden rounded-lg sm:w-[440px]">
          {/* Encabezado */}
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Radar size={16} strokeWidth={1.65} className="text-[var(--accent-water)]" />
              <div>
                <h3 className="text-xs font-semibold text-[var(--text-primary)] sm:text-[13px]">
                  Radar de Cobertura y Precisión
                </h3>
                <p className="font-data text-[10.5px] text-[var(--text-secondary)]">
                  Zona {centroidGps.lat.toFixed(4)}, {centroidGps.lng.toFixed(4)}
                  {report?.fromCache ? ' · caché' : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Cerrar panel de radar"
              className="rounded-md p-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              <X size={15} strokeWidth={1.65} />
            </button>
          </div>

          {/* 4 tarjetas limpias */}
          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 text-xs">
            {/* Tarjeta 1: Imagen Satelital Activa */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Satellite className="h-3.5 w-3.5 text-sky-700" />
                  <span className="font-extrabold text-slate-900">1. Imagen Satelital Activa</span>
                </div>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 ring-1 ring-slate-200">
                  {IMAGERY_LAYERS[activeSatelliteId].shortLabel}
                </span>
              </div>

              {!report ? (
                <p className="mt-1.5 text-[11px] text-slate-500">Auditando metadatos de Esri...</p>
              ) : report.esri.status === 'ok' ? (
                <div className="mt-1.5 space-y-1.5">
                  <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-[10.5px]">
                    <div className="rounded-md bg-white px-2 py-1 ring-1 ring-slate-200/80">
                      <span className="block text-[9px] text-slate-400">Captura Esri</span>
                      <strong className="text-slate-900">{report.esri.captureDateLabel}</strong>
                    </div>
                    <div className="rounded-md bg-white px-2 py-1 ring-1 ring-slate-200/80">
                      <span className="block text-[9px] text-slate-400">Resolución</span>
                      <strong className="text-slate-900">{report.esri.resolutionLabel}</strong>
                    </div>
                    <div className="rounded-md bg-white px-2 py-1 ring-1 ring-slate-200/80">
                      <span className="block text-[9px] text-slate-400">Antigüedad</span>
                      <strong
                        className={
                          report.esri.isOutdated ? 'text-amber-700' : 'text-emerald-800'
                        }
                      >
                        {report.esri.ageYears !== undefined
                          ? `${report.esri.ageYears.toFixed(1)} años`
                          : '—'}
                      </strong>
                    </div>
                  </div>
                  <p className="text-[10.5px] text-slate-600">
                    Proveedor: <strong>{report.esri.provider}</strong>
                  </p>

                  {report.esri.isOutdated && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[10.5px] text-amber-950">
                      <div className="flex items-start gap-1.5">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>
                          La foto base de Esri supera los 3 años. Puedes contrastar con imágenes
                          más recientes en 2D y 3D:
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            if (!maptilerAvailable) {
                              onOpenApiKeys();
                            } else {
                              onSelectSatelliteLayer('maptiler-sat');
                            }
                          }}
                          className="rounded-md bg-sky-700 px-2 py-1 text-[10.5px] font-bold text-white hover:bg-sky-800"
                        >
                          {maptilerAvailable
                            ? 'Usar MapTiler Satélite HD'
                            : 'MapTiler HD (API Key $0)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectSatelliteLayer('sentinel2-recent')}
                          className="rounded-md border border-emerald-300 bg-white px-2 py-1 text-[10.5px] font-bold text-emerald-900 hover:bg-emerald-50"
                        >
                          Usar Sentinel-2 2025
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {report.esri.message ?? 'Metadatos de fecha no disponibles para esta zona.'}
                </p>
              )}
            </div>

            {/* Tarjeta 2: IGAC Colombia (Oficial) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-emerald-700" />
                  <span className="font-extrabold text-slate-900">2. IGAC Colombia (Oficial)</span>
                </div>
                {report && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      report.igac.status === 'ok'
                        ? 'bg-emerald-100 text-emerald-900'
                        : report.igac.status === 'out-of-coverage'
                          ? 'bg-slate-200 text-slate-600'
                          : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {report.igac.status === 'ok'
                      ? `${report.igac.products.length} vigentes`
                      : report.igac.status === 'out-of-coverage'
                        ? 'Fuera de CO'
                        : report.igac.status === 'cors-blocked'
                          ? 'Consulta portal'
                          : 'Sin registros'}
                  </span>
                )}
              </div>

              {!report ? (
                <p className="mt-1.5 text-[11px] text-slate-500">Verificando productos IGAC...</p>
              ) : report.igac.status === 'out-of-coverage' ? (
                <p className="mt-1.5 text-[11px] text-slate-500">{report.igac.message}</p>
              ) : (
                <div className="mt-1.5 space-y-1.5">
                  {report.igac.status === 'ok' && report.igac.products.length > 0 ? (
                    <ul className="space-y-1">
                      {report.igac.products.slice(0, 4).map((p, idx) => (
                        <li
                          key={`${p.name}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1 text-[10.5px] ring-1 ring-slate-200/80"
                        >
                          <span className="truncate font-semibold text-slate-800">
                            {p.type === p.name ? p.name : `${p.type}: ${p.name}`}
                          </span>
                          <span className="shrink-0 font-mono-tabular text-[10px] text-slate-500">
                            {[p.scale, p.year].filter(Boolean).join(' · ') || 'Vigente'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] leading-snug text-slate-600">
                      {report.igac.message ??
                        'Sin respuesta directa desde el servicio REST del IGAC.'}
                    </p>
                  )}

                  {/* Acciones útiles para consultar/descargar MDE u ortoimagen oficial (.tif) */}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <a
                      href="https://www.colombiaenmapas.gov.co/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[10.5px] font-bold text-white transition hover:bg-emerald-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Abrir Colombia en Mapas</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyCoords}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[10.5px] font-bold text-slate-700 transition hover:bg-slate-100"
                    >
                      {copiedCoords ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-700" />
                          <span className="text-emerald-800">¡Coordenadas copiadas!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copiar coordenadas del lote</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Tarjeta 3: OpenTopography (LiDAR / DEM Global) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Globe2 className="h-3.5 w-3.5 text-teal-700" />
                  <span className="font-extrabold text-slate-900">
                    3. OpenTopography (LiDAR / DEM)
                  </span>
                </div>
                {report && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      report.opentopo.status === 'ok'
                        ? 'bg-teal-100 text-teal-900'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {report.opentopo.status === 'ok'
                      ? `${report.opentopo.lidarCount} LiDAR · ${report.opentopo.rasterCount} DEM`
                      : 'Sin vuelos'}
                  </span>
                )}
              </div>

              {!report ? (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Consultando catálogo global OpenTopography...
                </p>
              ) : report.opentopo.status === 'ok' && report.opentopo.datasets.length > 0 ? (
                <ul className="mt-1.5 space-y-1">
                  {report.opentopo.datasets.slice(0, 4).map((ds, idx) => (
                    <li
                      key={`${ds.name}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1 text-[10.5px] ring-1 ring-slate-200/80"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="mr-1.5 rounded bg-teal-100 px-1 py-0.2 text-[9px] font-bold text-teal-900">
                          {ds.kind}
                        </span>
                        <span className="truncate font-semibold text-slate-800">{ds.name}</span>
                      </div>
                      {ds.url && (
                        <a
                          href={ds.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-bold text-teal-700 hover:underline"
                        >
                          <span>Ver</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {report.opentopo.message ??
                    'Sin cobertura LiDAR abierta en OpenTopography para esta zona.'}
                </p>
              )}
            </div>

            {/* Tarjeta 4: USGS 3DEP (< 1m AWS Open Data) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-indigo-700" />
                  <span className="font-extrabold text-slate-900">
                    4. USGS 3DEP (&lt; 1m AWS Open Data)
                  </span>
                </div>
                {report && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      report.usgs3dep.status === 'ok'
                        ? 'bg-indigo-100 text-indigo-900'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {report.usgs3dep.status === 'ok'
                      ? `${report.usgs3dep.totalProducts} disp.`
                      : report.usgs3dep.status === 'out-of-coverage'
                        ? 'Solo EE. UU.'
                        : '0 prod.'}
                  </span>
                )}
              </div>

              {!report ? (
                <p className="mt-1.5 text-[11px] text-slate-500">Verificando cobertura 3DEP...</p>
              ) : report.usgs3dep.status === 'out-of-coverage' ? (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Solo cobertura EE. UU. (CONUS, Alaska, Hawái y Puerto Rico).
                </p>
              ) : report.usgs3dep.status === 'ok' ? (
                <div className="mt-1.5 space-y-1">
                  <p className="text-[11px] font-semibold text-indigo-950">
                    {report.usgs3dep.totalProducts} productos 3DEP disponibles ({report.usgs3dep.lidarCount}{' '}
                    LiDAR · {report.usgs3dep.dem1mCount} DEM 1m) listos para Bloque 3.
                  </p>
                  {report.usgs3dep.products.slice(0, 3).map((p, idx) => (
                    <div
                      key={`${p.title}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1 text-[10.5px] ring-1 ring-slate-200/80"
                    >
                      <span className="truncate text-slate-800">{p.title}</span>
                      {p.url && (
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 text-[10px] font-bold text-indigo-700 hover:underline"
                        >
                          TNM ↗
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  {report.usgs3dep.message ?? 'Sin productos 3DEP encontrados en este cuadrante.'}
                </p>
              )}
            </div>
          </div>

          {/* Pie del panel: Recomendación inteligente + Re-escanear zona */}
          <div className="space-y-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
            <div className="flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-2 text-[11px] leading-snug text-emerald-950">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
              <span>
                <strong>Recomendación:</strong> {recommendation}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-slate-400">
                {report
                  ? `Último escaneo: ${new Date(report.scannedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : 'Radar no bloqueante (timeout 6.5 s)'}
              </span>
              <button
                type="button"
                disabled={isScanning}
                onClick={onRescan}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isScanning ? 'animate-spin' : ''}`} />
                <span>Re-escanear zona</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

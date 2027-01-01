import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Construction,
  Crosshair,
  Eye,
  FlipHorizontal2,
  Footprints,
  LogOut,
  MapPin,
  Mountain,
  Navigation,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Sun,
} from 'lucide-react';
import {
  ArStakingEngine,
  computeAnchorFromTwoPoints,
  flipAnchorMirrorSide,
  formatArDistance,
  reanchorAtKnownTarget,
  summarizeFieldProgress,
  toStatusLookup,
  type ArAnchorTransform,
  type ArEngineMode,
  type ArFrameTelemetry,
  type ArPerimeterVertex,
  type ArTargetFilter,
  type ArTargetPoint,
  type ArWireSegment,
  type FieldProgressMap,
  type FieldWorkStatus,
  type Vec3,
} from '../ar';
import {
  getRoofElevation,
  getTerrainElevation,
  type LocalFrame,
  type PlotVertex,
  type PolygonMetrics,
  type TerrainSlopeConfig,
} from '../geo';
import type { PlantingLayoutResult } from '../layout';
import type { TrellisStructureSummary } from '../structure';

interface ArFieldViewProps {
  plotName: string;
  vertices: PlotVertex[];
  metrics: PolygonMetrics;
  frame: LocalFrame;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  slopeConfig: TerrainSlopeConfig;
  fieldProgress: FieldProgressMap;
  onSetFieldWorkStatus: (id: string, status: FieldWorkStatus) => void;
  onExitArView: () => void;
}

type CalibrationStep = 'p1' | 'p2' | 'active';

export function ArFieldView({
  plotName,
  vertices,
  metrics,
  frame,
  plantingLayout,
  structure,
  slopeConfig,
  fieldProgress,
  onSetFieldWorkStatus,
  onExitArView,
}: ArFieldViewProps) {
  const [xrSupport, setXrSupport] = useState<'checking' | 'supported' | 'unsupported'>('checking');
  const [activeMode, setActiveMode] = useState<ArEngineMode | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  // Flujo de calibración rígida en 2 pasos (P1 -> P2)
  const [step, setStep] = useState<CalibrationStep>('p1');
  const [pendingP1, setPendingP1] = useState<Vec3 | null>(null);
  const [mirrorSide, setMirrorSide] = useState(false);
  const [anchor, setAnchor] = useState<ArAnchorTransform | null>(null);
  const [calError, setCalError] = useState<string | null>(null);

  // Controles de trabajo en campo
  const [filter, setFilter] = useState<ArTargetFilter>('all');
  const [hideDone, setHideDone] = useState(false);
  const [showGhostStructure, setShowGhostStructure] = useState(true);
  const [followTerrainElevation, setFollowTerrainElevation] = useState(false);
  const [highSunMode, setHighSunMode] = useState(false);
  const [showReanchorPicker, setShowReanchorPicker] = useState(false);
  const [reanchorTargetId, setReanchorTargetId] = useState<string>('');
  const [actionToast, setActionToast] = useState<string | null>(null);

  // Telemetría viva a ~10 Hz
  const [telemetry, setTelemetry] = useState<ArFrameTelemetry>({
    reticleValid: false,
    reticlePos: { x: 0, y: 0, z: 0 },
    cameraPos: { x: 0, y: 1.6, z: 0 },
    nearestGuide: null,
  });

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const domOverlayRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ArStakingEngine | null>(null);

  // Detectar soporte WebXR immersive-ar al entrar
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.xr?.isSessionSupported) {
          const ok = await navigator.xr.isSessionSupported('immersive-ar');
          if (!cancelled) setXrSupport(ok ? 'supported' : 'unsupported');
        } else {
          if (!cancelled) setXrSupport('unsupported');
        }
      } catch {
        if (!cancelled) setXrSupport('unsupported');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Construir puntos objetivo (plantas activas + postes) relativos a P1 (0,0) en metros reales
  const p1BaseTerrainY = useMemo(
    () =>
      vertices[0]
        ? getTerrainElevation(vertices[0].pos, metrics.centroid, frame, slopeConfig)
        : 0,
    [frame, metrics.centroid, slopeConfig, vertices],
  );

  const plannedBaselineM = useMemo(
    () => metrics.edges[0]?.length ?? undefined,
    [metrics.edges],
  );

  const targets = useMemo<ArTargetPoint[]>(() => {
    const list: ArTargetPoint[] = [];

    for (const post of structure.posts) {
      const groundY = getTerrainElevation(post.pos, metrics.centroid, frame, slopeConfig);
      list.push({
        id: post.id,
        kind: 'post',
        localX: post.pos.x,
        localZ: post.pos.y,
        terrainY: groundY - p1BaseTerrainY,
        height: post.heightM,
        label: `${post.id} · Poste`,
        subLabel:
          post.role === 'corner'
            ? 'Esquinero'
            : post.role === 'header'
              ? 'Cabecera'
              : post.role === 'perimeter'
                ? 'Perimetral'
                : 'Interno',
      });
    }

    for (const pl of plantingLayout.plants) {
      if (!pl.active) continue;
      const groundY = getTerrainElevation(pl.pos, metrics.centroid, frame, slopeConfig);
      list.push({
        id: pl.code,
        kind: 'plant',
        localX: pl.pos.x,
        localZ: pl.pos.y,
        terrainY: groundY - p1BaseTerrainY,
        height: 0,
        label: `${pl.code} · Planta`,
        subLabel: `Surco ${pl.rowIndex + 1}`,
      });
    }

    return list;
  }, [frame, metrics.centroid, p1BaseTerrainY, plantingLayout.plants, slopeConfig, structure.posts]);

  const perimeter = useMemo<ArPerimeterVertex[]>(
    () =>
      vertices.map((v) => ({
        id: v.id,
        localX: v.pos.x,
        localZ: v.pos.y,
        terrainY: getTerrainElevation(v.pos, metrics.centroid, frame, slopeConfig) - p1BaseTerrainY,
      })),
    [frame, metrics.centroid, p1BaseTerrainY, slopeConfig, vertices],
  );

  const wires = useMemo<ArWireSegment[]>(() => {
    const polygonPts = vertices.map((v) => v.pos);
    let maxGroundY = -Infinity;
    for (const pt of polygonPts) {
      const y = getTerrainElevation(pt, metrics.centroid, frame, slopeConfig);
      if (y > maxGroundY) maxGroundY = y;
    }
    if (!Number.isFinite(maxGroundY)) maxGroundY = 0;

    const toSeg = (
      from: { x: number; y: number },
      to: { x: number; y: number },
      isPrimary: boolean,
    ): ArWireSegment => {
      const gFrom = getTerrainElevation(from, metrics.centroid, frame, slopeConfig);
      const gTo = getTerrainElevation(to, metrics.centroid, frame, slopeConfig);
      const rFrom = getRoofElevation(
        from,
        metrics.centroid,
        maxGroundY,
        frame,
        slopeConfig,
        structure.config.canopyHeightM,
      );
      const rTo = getRoofElevation(
        to,
        metrics.centroid,
        maxGroundY,
        frame,
        slopeConfig,
        structure.config.canopyHeightM,
      );
      return {
        fromX: from.x,
        fromZ: from.y,
        fromTerrainY: gFrom - p1BaseTerrainY,
        fromRoofH: Math.max(1.8, rFrom - gFrom),
        toX: to.x,
        toZ: to.y,
        toTerrainY: gTo - p1BaseTerrainY,
        toRoofH: Math.max(1.8, rTo - gTo),
        isPrimary,
      };
    };

    const list: ArWireSegment[] = [];
    for (const sp of structure.primaryWires) {
      list.push(toSeg(sp.from, sp.to, true));
    }
    // Malla secundaria muestreada para mantener la escena AR liviana
    const secStep = structure.secondaryWires.length > 160 ? 2 : 1;
    for (let i = 0; i < structure.secondaryWires.length; i += secStep) {
      const sp = structure.secondaryWires[i];
      list.push(toSeg(sp.from, sp.to, false));
    }
    return list;
  }, [
    frame,
    metrics.centroid,
    p1BaseTerrainY,
    slopeConfig,
    structure.config.canopyHeightM,
    structure.primaryWires,
    structure.secondaryWires,
    vertices,
  ]);

  const statusLookup = useMemo(() => toStatusLookup(fieldProgress), [fieldProgress]);
  const progressSummary = useMemo(
    () => summarizeFieldProgress(targets.map((t) => t.id), fieldProgress),
    [fieldProgress, targets],
  );

  // Mantener sincronizada la escena del motor AR cuando cambia calibración, filtros o avance
  useEffect(() => {
    engineRef.current?.updateSceneData({
      targets,
      perimeter,
      wires,
      statuses: statusLookup,
      filter,
      hideDone,
      showGhostStructure,
      followTerrainElevation,
      anchor,
      pendingP1Pos: pendingP1,
    });
  }, [
    anchor,
    filter,
    followTerrainElevation,
    hideDone,
    pendingP1,
    perimeter,
    showGhostStructure,
    statusLookup,
    targets,
    wires,
  ]);

  // Limpieza total de WebGL y XRSession al desmontar la vista AR
  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const flashToast = useCallback((msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const ensureEngine = useCallback((): ArStakingEngine | null => {
    const host = canvasHostRef.current;
    if (!host) return null;
    if (!engineRef.current) {
      engineRef.current = new ArStakingEngine(host, (t) => setTelemetry(t));
    }
    return engineRef.current;
  }, []);

  const handleLaunchSimulator = () => {
    setStartError(null);
    setCalError(null);
    setActiveMode('simulator');
    // Iniciar motor en el siguiente tick cuando el contenedor canvas ya está visible
    window.requestAnimationFrame(() => {
      const engine = ensureEngine();
      if (!engine) return;
      engine.updateSceneData({
        targets,
        perimeter,
        wires,
        statuses: statusLookup,
        filter,
        hideDone,
        showGhostStructure,
        followTerrainElevation,
        anchor,
        pendingP1Pos: pendingP1,
      });
      engine.startSimulatorMode();
    });
  };

  const handleLaunchWebXr = async () => {
    setStartError(null);
    setCalError(null);
    setActiveMode('webxr');

    // Esperar un frame para asegurar que domOverlayRef y canvasHostRef estén montados
    await new Promise<void>((r) => window.requestAnimationFrame(() => r()));
    const engine = ensureEngine();
    const overlayRoot = domOverlayRef.current;
    if (!engine || !overlayRoot) {
      setActiveMode(null);
      setStartError('No se pudo inicializar el contenedor WebXR.');
      return;
    }

    engine.updateSceneData({
      targets,
      perimeter,
      wires,
      statuses: statusLookup,
      filter,
      hideDone,
      showGhostStructure,
      followTerrainElevation,
      anchor,
      pendingP1Pos: pendingP1,
    });

    try {
      await engine.startWebXrSession(overlayRoot, () => {
        setActiveMode(null);
      });
    } catch (err) {
      setActiveMode(null);
      setStartError(
        err instanceof Error
          ? err.message
          : 'No se pudo iniciar la sesión WebXR AR. Usa Android Chrome sobre HTTPS o prueba el Modo Simulador.',
      );
    }
  };

  const handleExitSession = async () => {
    if (engineRef.current) {
      await engineRef.current.stopSession();
      engineRef.current.dispose();
      engineRef.current = null;
    }
    setActiveMode(null);
    onExitArView();
  };

  // Paso 1: Fijar P1 (Origen 0,0)
  const handleFixP1 = () => {
    const ret = engineRef.current?.getCurrentReticle();
    if (!ret?.valid) {
      setCalError('Apunta hacia el suelo hasta que la retícula se ponga verde brillante.');
      return;
    }
    setCalError(null);
    setPendingP1(ret.pos);
    setStep('p2');
    navigator.vibrate?.(35);
    flashToast('Origen P1 fijado. Ahora camina 3–5 m hacia P2 y toca "Fijar Dirección P2".');
  };

  // Paso 2: Fijar Dirección P2
  const handleFixP2 = () => {
    const ret = engineRef.current?.getCurrentReticle();
    if (!ret?.valid || !pendingP1) {
      setCalError('Apunta la retícula al suelo en dirección a P2.');
      return;
    }
    try {
      const nextAnchor = computeAnchorFromTwoPoints(
        pendingP1,
        ret.pos,
        mirrorSide,
        plannedBaselineM,
      );
      setAnchor(nextAnchor);
      setStep('active');
      setCalError(null);
      navigator.vibrate?.([35, 40, 35]);
      flashToast(nextAnchor.baselineNote);
    } catch (err) {
      setCalError(err instanceof Error ? err.message : 'No se pudo fijar el eje P1→P2.');
    }
  };

  const handleToggleMirror = () => {
    setMirrorSide((prev) => !prev);
    if (anchor) {
      setAnchor((prev) => (prev ? flipAnchorMirrorSide(prev) : null));
    }
  };

  const handleRecalibrate = () => {
    setAnchor(null);
    setPendingP1(null);
    setStep('p1');
    setShowReanchorPicker(false);
    setCalError(null);
  };

  const handleMarkActiveTarget = (status: FieldWorkStatus) => {
    const target = telemetry.nearestGuide?.target;
    if (!target) return;
    onSetFieldWorkStatus(target.id, status);
    navigator.vibrate?.(40);
    flashToast(
      status === 'done'
        ? `${target.id} marcado como Cavado / Listo ✓`
        : `${target.id} marcado como Trazado / Estaca`,
    );
  };

  const handleApplyReanchor = () => {
    const ret = engineRef.current?.getCurrentReticle();
    if (!anchor || !ret?.valid) {
      setCalError('Apunta la retícula al punto conocido en el suelo.');
      return;
    }
    const chosenId = reanchorTargetId || telemetry.nearestGuide?.target.id || targets[0]?.id;
    const target = targets.find((t) => t.id === chosenId);
    if (!target) return;

    const corrected = reanchorAtKnownTarget(
      { localX: target.localX, localZ: target.localZ, terrainY: target.terrainY },
      ret.pos,
      anchor,
      followTerrainElevation,
    );
    setAnchor(corrected);
    setShowReanchorPicker(false);
    navigator.vibrate?.(50);
    flashToast(`Re-anclado sobre ${target.id} (deriva SLAM corregida a 0 cm).`);
  };

  const isHttps = typeof window === 'undefined' ? true : window.isSecureContext;
  const cardSurface = highSunMode
    ? 'border-2 border-black bg-white text-black shadow-lg'
    : 'border border-white/25 bg-slate-950/82 text-white shadow-xl backdrop-blur-md';
  const subText = highSunMode ? 'text-black font-semibold' : 'text-slate-300';

  // Pantalla de inicio de Cámara AR / Modo Simulador
  if (activeMode === null) {
    return (
      <div className="flex h-full w-full items-center justify-center overflow-y-auto bg-gradient-to-br from-slate-950 via-emerald-950 to-slate-900 p-4 text-white">
        <div className="w-full max-w-2xl space-y-4 rounded-3xl border border-white/15 bg-white/8 p-5 shadow-2xl backdrop-blur-md sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 shadow-lg">
                <Camera className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">
                  Cámara AR — Replanteo en Campo (1:1)
                </h2>
                <p className="text-xs text-emerald-200/90">
                  {plotName} · {targets.length} puntos ({structure.stats.totalPosts} postes ·{' '}
                  {plantingLayout.stats.activeCount} plantas)
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-white/10 px-3 py-1.5 text-right font-mono-tabular text-xs">
              <p className="text-[10px] text-emerald-200 uppercase">Avance de obra</p>
              <p className="font-extrabold">
                {progressSummary.done} / {progressSummary.total} listos ({progressSummary.completedPct}
                %)
              </p>
            </div>
          </div>

          {/* Alerta clara cuando no hay soporte WebXR (PC, iOS Safari o HTTP sin HTTPS) */}
          {xrSupport === 'unsupported' && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-amber-500/15 p-3.5 text-xs text-amber-100">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div className="space-y-1">
                <p className="font-bold text-amber-200">
                  WebXR AR no disponible en este navegador/equipo
                  {!isHttps ? ' (conexión sin HTTPS)' : ''}.
                </p>
                <p className="leading-snug text-amber-100/90">
                  La cámara AR real requiere <strong>Android Chrome + ARCore sobre HTTPS</strong>{' '}
                  (por ejemplo, desplegado en Vercel o mediante túnel HTTPS). Mientras tanto, usa el{' '}
                  <strong>Modo Simulador AR</strong> aquí abajo para probar en PC exactamente el
                  mismo flujo de calibración P1 → P2, aros de huecos y avance de obra.
                </p>
              </div>
            </div>
          )}

          {startError && (
            <p className="rounded-xl border border-red-400/50 bg-red-500/20 px-3.5 py-2.5 text-xs font-semibold text-red-100">
              {startError}
            </p>
          )}

          {/* Tarjetas de los 2 modos */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Modo A: Cámara AR Real WebXR */}
            <button
              type="button"
              disabled={xrSupport === 'checking'}
              onClick={() => void handleLaunchWebXr()}
              className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                xrSupport === 'supported'
                  ? 'border-emerald-400 bg-emerald-600/90 text-white shadow-lg hover:bg-emerald-500'
                  : 'border-white/15 bg-white/6 text-slate-300 hover:bg-white/10'
              }`}
            >
              <div className="flex items-center justify-between">
                <Smartphone className="h-6 w-6" />
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                    xrSupport === 'supported'
                      ? 'bg-emerald-950/60 text-emerald-200'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {xrSupport === 'checking'
                    ? 'Verificando...'
                    : xrSupport === 'supported'
                      ? 'WebXR Listo ✓'
                      : 'Requiere Android + HTTPS'}
                </span>
              </div>
              <div>
                <p className="text-sm font-extrabold">Iniciar Cámara AR (Android / ARCore)</p>
                <p className="mt-1 text-[11px] leading-snug opacity-90">
                  WebXR nativo con hit-test en el suelo, aros de excavación 1:1 y HUD en
                  dom-overlay encima de la cámara real.
                </p>
              </div>
            </button>

            {/* Modo B: Simulador AR en PC / Vista Previa */}
            <button
              type="button"
              onClick={handleLaunchSimulator}
              className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                xrSupport !== 'supported'
                  ? 'border-emerald-400 bg-emerald-600 text-white shadow-xl ring-2 ring-emerald-300/60 hover:bg-emerald-500'
                  : 'border-sky-400/50 bg-sky-700/75 text-white hover:bg-sky-600'
              }`}
            >
              <div className="flex items-center justify-between">
                <Footprints className="h-6 w-6" />
                <span className="rounded-full bg-slate-950/45 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200 uppercase">
                  Funciona en PC y Móvil
                </span>
              </div>
              <div>
                <p className="text-sm font-extrabold">
                  Modo Simulador AR (Prueba en PC / Vista Previa)
                </p>
                <p className="mt-1 text-[11px] leading-snug opacity-90">
                  Cámara humana 1.60 m sobre terreno en cuadrícula (WASD / Flechas / arrastrar).
                  Prueba calibración P1 → P2, re-anclaje y marcado en tiempo real.
                </p>
              </div>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3 text-[11px] text-slate-300">
            <span>Calibración rígida 1:1 (nunca deforma escala) · Persistencia offline</span>
            <button
              type="button"
              onClick={onExitArView}
              className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 font-bold text-white hover:bg-white/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Volver al diseño</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const nearest = telemetry.nearestGuide;

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-900 select-none">
      {/* Canvas WebGL / WebXR nativo de Three.js */}
      <div ref={canvasHostRef} className="absolute inset-0 h-full w-full" />

      {/* Contenedor HUD en dom-overlay (funciona encima de la cámara real WebXR y en el Simulador) */}
      <div
        ref={domOverlayRef}
        className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-3 sm:p-4"
      >
        {/* ZONA SUPERIOR: Guía activa o instrucciones de calibración + filtros */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            {/* Tarjeta principal de estado / guía */}
            <div className={`pointer-events-auto max-w-md flex-1 rounded-2xl p-3 ${cardSurface}`}>
              {step === 'p1' && (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-teal-600 text-xs font-extrabold text-white">
                      1
                    </span>
                    <h3 className="text-xs font-extrabold sm:text-sm">
                      Paso 1 — Fijar Origen (Estaca P1)
                    </h3>
                  </div>
                  <p className={`mt-1 text-xs leading-snug ${subText}`}>
                    Apunta la retícula al pie de tu estaca <strong>P1</strong> y toca{' '}
                    <strong>Fijar P1</strong>.
                  </p>
                  <p className="mt-1.5 font-mono-tabular text-[11px] font-bold">
                    Retícula:{' '}
                    <span className={telemetry.reticleValid ? 'text-emerald-500' : 'text-red-500'}>
                      {telemetry.reticleValid
                        ? `Superficie estable ✓ (${telemetry.reticlePos.x.toFixed(2)}, ${telemetry.reticlePos.z.toFixed(2)} m)`
                        : 'Buscando piso...'}
                    </span>
                  </p>
                </div>
              )}

              {step === 'p2' && (
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-xs font-extrabold text-white">
                      2
                    </span>
                    <h3 className="text-xs font-extrabold sm:text-sm">
                      Paso 2 — Fijar Dirección (Línea P1 → P2)
                    </h3>
                  </div>
                  <p className={`mt-1 text-xs leading-snug ${subText}`}>
                    Camina al menos <strong>3–5 m</strong> sobre la línea P1 → P2 (o apunta hacia la
                    estaca P2) y toca <strong>Fijar Eje</strong>.
                  </p>
                  {pendingP1 && telemetry.reticleValid && (
                    <p className="mt-1.5 font-mono-tabular text-[11px] font-bold text-emerald-500">
                      Distancia actual desde P1:{' '}
                      {Math.hypot(
                        telemetry.reticlePos.x - pendingP1.x,
                        telemetry.reticlePos.z - pendingP1.z,
                      ).toFixed(2)}{' '}
                      m (escala real 1:1)
                    </p>
                  )}
                </div>
              )}

              {step === 'active' && (
                <div className="space-y-2">
                  {/* Banner verde neón cuando está a < 15 cm del hueco */}
                  {nearest?.isAtHole && (
                    <div className="animate-pulse rounded-xl bg-[#22c55e] px-3 py-1.5 text-center text-xs font-black tracking-wide text-slate-950 uppercase shadow-md">
                      ¡AQUÍ VA EL HUECO! ({formatArDistance(nearest.distMeters)})
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`text-[10px] font-bold uppercase ${subText}`}>
                        Objetivo más cercano
                      </p>
                      <p className="truncate text-sm font-black sm:text-base">
                        {nearest ? nearest.target.label : 'Todos los puntos completados ✓'}
                      </p>
                      {nearest?.target.subLabel && (
                        <p className={`text-[11px] ${subText}`}>
                          {nearest.target.subLabel} · {nearest.directionLabel}
                        </p>
                      )}
                    </div>

                    {nearest && (
                      <div className="flex items-center gap-2.5">
                        <div
                          className={`flex h-11 w-11 items-center justify-center rounded-full border-2 ${
                            nearest.isAtHole
                              ? 'border-[#39ff14] bg-emerald-600 text-white'
                              : highSunMode
                                ? 'border-black bg-amber-300 text-black'
                                : 'border-cyan-400 bg-cyan-500/20 text-cyan-300'
                          }`}
                          title={`Girar ${nearest.turnAngleDeg.toFixed(0)}° (${nearest.directionLabel})`}
                        >
                          <Navigation
                            className="h-5 w-5 transition-transform duration-100"
                            style={{ transform: `rotate(${nearest.turnAngleDeg}deg)` }}
                          />
                        </div>
                        <div className="text-right font-mono-tabular">
                          <p
                            className={`text-lg font-black leading-none ${
                              nearest.isAtHole ? 'text-emerald-500' : ''
                            }`}
                          >
                            {formatArDistance(nearest.distMeters)}
                          </p>
                          <p className={`mt-0.5 text-[10px] font-bold ${subText}`}>
                            {nearest.directionLabel}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Barra de progreso global */}
                  <div>
                    <div className="flex items-center justify-between font-mono-tabular text-[10.5px] font-bold">
                      <span>
                        Avance: {progressSummary.done} / {progressSummary.total} puntos (
                        {progressSummary.marked} traz.)
                      </span>
                      <span>{progressSummary.completedPct}%</span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-600/40">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${progressSummary.completedPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Controles rápidos superiores derechos: Modo Sol Fuerte + Salir AR */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setHighSunMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                  highSunMode
                    ? 'border-2 border-black bg-amber-300 text-black shadow-md'
                    : 'border border-white/25 bg-slate-950/80 text-amber-200 backdrop-blur-md hover:bg-slate-900'
                }`}
              >
                <Sun className="h-4 w-4" />
                <span>Modo Sol Fuerte</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExitSession()}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                  highSunMode
                    ? 'border-2 border-black bg-white text-black'
                    : 'border border-red-400/50 bg-red-600/90 text-white hover:bg-red-500'
                }`}
              >
                <LogOut className="h-4 w-4" />
                <span>Salir AR</span>
              </button>
            </div>
          </div>

          {/* Barra de filtros + estructura fantasma + modo piso AR (cuando está calibrado) */}
          {step === 'active' && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              <div className={`inline-flex items-center gap-1 rounded-xl p-1 text-[11px] font-extrabold ${cardSurface}`}>
                {(
                  [
                    { id: 'all', label: 'Todo' },
                    { id: 'posts', label: 'Solo Postes' },
                    { id: 'plants', label: 'Solo Plantas' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1 transition ${
                      filter === tab.id
                        ? 'bg-emerald-600 text-white'
                        : highSunMode
                          ? 'text-black hover:bg-slate-200'
                          : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setHideDone((v) => !v)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    hideDone
                      ? 'bg-amber-500 text-slate-950'
                      : highSunMode
                        ? 'text-black hover:bg-slate-200'
                        : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  Ocultar listos
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowGhostStructure((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                  showGhostStructure
                    ? 'bg-amber-600 text-white shadow-sm'
                    : cardSurface
                }`}
              >
                <Construction className="h-3.5 w-3.5" />
                <span>Ver postes y techo</span>
              </button>

              <button
                type="button"
                onClick={() => setFollowTerrainElevation((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                  followTerrainElevation ? 'bg-sky-600 text-white shadow-sm' : cardSurface
                }`}
              >
                <Mountain className="h-3.5 w-3.5" />
                <span>{followTerrainElevation ? 'Relieve 3D' : 'Piso AR plano'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMirror}
                className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                  mirrorSide ? 'bg-purple-600 text-white' : cardSurface
                }`}
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
                <span>Espejo</span>
              </button>
            </div>
          )}

          {/* Avisos / toasts / errores de calibración */}
          {calError && (
            <div className="pointer-events-auto max-w-md rounded-xl border border-red-400 bg-red-600/95 px-3 py-2 text-xs font-bold text-white shadow-lg">
              {calError}
            </div>
          )}
          {actionToast && (
            <div className="pointer-events-auto max-w-md rounded-xl border border-emerald-400 bg-emerald-700/95 px-3 py-2 text-xs font-bold text-white shadow-lg">
              {actionToast}
            </div>
          )}
        </div>

        {/* ZONA INFERIOR: Selector de Re-anclaje + Botonera ergonómica de una mano + D-Pad Simulador */}
        <div className="flex flex-col gap-2">
          {/* Selector desplegable de Re-anclaje sobre un punto conocido */}
          {showReanchorPicker && step === 'active' && (
            <div className={`pointer-events-auto max-w-md rounded-2xl p-3 ${cardSurface}`}>
              <p className="text-xs font-extrabold">
                Re-anclar deriva SLAM sobre punto conocido
              </p>
              <p className={`mt-0.5 text-[11px] ${subText}`}>
                Apunta la retícula exactamente al pie del poste o planta elegido y confirma:
              </p>
              <div className="mt-2 flex items-center gap-2">
                <select
                  aria-label="Seleccionar punto conocido para re-anclar"
                  value={reanchorTargetId || nearest?.target.id || targets[0]?.id || ''}
                  onChange={(e) => setReanchorTargetId(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-400 bg-white px-2.5 py-2 font-mono-tabular text-xs font-bold text-slate-900"
                >
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.localX.toFixed(1)}, {t.localZ.toFixed(1)} m)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleApplyReanchor}
                  className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-emerald-500"
                >
                  Confirmar
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-2">
            {/* Controles ergonómicos de Simulador AR (D-pad táctil + pista WASD) */}
            {activeMode === 'simulator' && (
              <div className={`pointer-events-auto flex items-center gap-2 rounded-2xl p-2 ${cardSurface}`}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Mover izquierda"
                    onPointerDown={() => engineRef.current?.setSimulatorPadInput(0, -1)}
                    onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                    onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                    className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      aria-label="Caminar adelante"
                      onPointerDown={() => engineRef.current?.setSimulatorPadInput(1, 0)}
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Caminar atrás"
                      onPointerDown={() => engineRef.current?.setSimulatorPadInput(-1, 0)}
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
                    >
                      <ArrowDown className="h-4 w-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label="Mover derecha"
                    onPointerDown={() => engineRef.current?.setSimulatorPadInput(0, 1)}
                    onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                    onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                    className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="hidden pr-1 text-[10.5px] leading-tight sm:block">
                  <p className="font-extrabold">Simulador AR (1.60 m)</p>
                  <p className={subText}>WASD / Flechas · Arrastra para mirar</p>
                </div>
              </div>
            )}

            {/* Botones grandes inferiores usables con una mano */}
            <div className="pointer-events-auto flex flex-1 flex-wrap items-center justify-end gap-2">
              {step === 'p1' && (
                <button
                  type="button"
                  onClick={handleFixP1}
                  className="inline-flex items-center gap-2 rounded-2xl bg-teal-600 px-6 py-3.5 text-sm font-black text-white shadow-xl transition hover:bg-teal-500 active:scale-95"
                >
                  <MapPin className="h-5 w-5" />
                  <span>Fijar P1 (Origen)</span>
                </button>
              )}

              {step === 'p2' && (
                <>
                  {activeMode === 'simulator' && (
                    <button
                      type="button"
                      onClick={() => engineRef.current?.simulatorStepForward(4.5)}
                      className={`inline-flex items-center gap-1.5 rounded-2xl px-4 py-3 text-xs font-extrabold transition ${cardSurface}`}
                    >
                      <Footprints className="h-4 w-4" />
                      <span>Avanzar 4.5 m</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleMirror}
                    className={`inline-flex items-center gap-1.5 rounded-2xl px-4 py-3 text-xs font-extrabold transition ${
                      mirrorSide ? 'bg-purple-600 text-white' : cardSurface
                    }`}
                  >
                    <FlipHorizontal2 className="h-4 w-4" />
                    <span>Invertir lado (Espejo)</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleFixP2}
                    className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3.5 text-sm font-black text-white shadow-xl transition hover:bg-emerald-500 active:scale-95"
                  >
                    <Compass className="h-5 w-5" />
                    <span>Fijar Dirección P2</span>
                  </button>
                </>
              )}

              {step === 'active' && (
                <>
                  <button
                    type="button"
                    disabled={!nearest}
                    onClick={() => handleMarkActiveTarget('marked')}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-amber-400 px-4 py-3 text-xs font-black text-slate-950 shadow-lg transition hover:bg-amber-300 active:scale-95 disabled:opacity-45 sm:text-sm"
                  >
                    <Check className="h-4 w-4" />
                    <span>Marcar Trazado</span>
                  </button>

                  <button
                    type="button"
                    disabled={!nearest}
                    onClick={() => handleMarkActiveTarget('done')}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-500 px-4 py-3 text-xs font-black text-slate-950 shadow-lg transition hover:bg-emerald-400 active:scale-95 disabled:opacity-45 sm:text-sm"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Marcar Cavado / Listo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setReanchorTargetId(nearest?.target.id ?? targets[0]?.id ?? '');
                      setShowReanchorPicker((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-3 text-xs font-extrabold transition ${
                      showReanchorPicker ? 'bg-sky-600 text-white' : cardSurface
                    }`}
                  >
                    <Crosshair className="h-4 w-4" />
                    <span>Re-anclar aquí</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRecalibrate}
                    className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-3 text-xs font-extrabold transition ${cardSurface}`}
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Recalibrar P1→P2</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Sutil retícula central en CSS para guiar el ojo */}
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-35">
          <Eye className="h-4 w-4 text-white drop-shadow" />
        </div>
      </div>
    </div>
  );
}

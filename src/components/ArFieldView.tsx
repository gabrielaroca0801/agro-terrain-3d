import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Construction,
  Copy,
  Crosshair,
  FlipHorizontal2,
  Footprints,
  LocateFixed,
  LogOut,
  MapPin,
  Mountain,
  Navigation,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Sun,
  Terminal,
  Video,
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
  gpsToLocal,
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

interface CapabilityDiagnostics {
  https: boolean;
  navigatorXr: boolean;
  immersiveAr: 'checking' | 'yes' | 'no';
  getUserMedia: boolean;
}

function formatErrorExact(err: unknown): string {
  if (err instanceof Error) {
    return `${err.name || 'Error'}: ${err.message}`;
  }
  return `Error: ${String(err)}`;
}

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
  const [caps, setCaps] = useState<CapabilityDiagnostics>(() => ({
    https: typeof window !== 'undefined' ? window.isSecureContext : false,
    navigatorXr: typeof navigator !== 'undefined' && 'xr' in navigator && Boolean(navigator.xr),
    immersiveAr: 'checking',
    getUserMedia:
      typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia),
  }));

  const [activeMode, setActiveMode] = useState<ArEngineMode | null>(null);
  const [diagSteps, setDiagSteps] = useState<string[]>(['Listo para iniciar']);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [isLogOpen, setIsLogOpen] = useState<boolean>(true);
  const [copiedDiag, setCopiedDiag] = useState<boolean>(false);

  // Calibración rígida 2 pasos (WebXR / Simulador)
  const [step, setStep] = useState<CalibrationStep>('p1');
  const [pendingP1, setPendingP1] = useState<Vec3 | null>(null);
  const [mirrorSide, setMirrorSide] = useState(false);
  const [anchor, setAnchor] = useState<ArAnchorTransform | null>(null);
  const [calError, setCalError] = useState<string | null>(null);

  // Controles específicos Modo 2: Cámara Live + Sensores (Estilo Constelaciones)
  const [standPointId, setStandPointId] = useState<string>('P1');
  const [sensorHeadingDeg, setSensorHeadingDeg] = useState<number>(0);

  // Controles comunes de campo
  const [filter, setFilter] = useState<ArTargetFilter>('all');
  const [hideDone, setHideDone] = useState(false);
  const [showGhostStructure, setShowGhostStructure] = useState(true);
  const [followTerrainElevation, setFollowTerrainElevation] = useState(false);
  const [highSunMode, setHighSunMode] = useState(false);
  const [showReanchorPicker, setShowReanchorPicker] = useState(false);
  const [reanchorTargetId, setReanchorTargetId] = useState<string>('');
  const [actionToast, setActionToast] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<ArFrameTelemetry>({
    reticleValid: false,
    reticleMode: 'none',
    reticlePos: { x: 0, y: 0, z: 0 },
    cameraPos: { x: 0, y: 1.6, z: 0 },
    nearestGuide: null,
    fps: 0,
    sensorActive: false,
  });

  // Refs estables para evitar recrear WebGLRenderer o MediaStream en re-renders de React
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const domOverlayRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<ArStakingEngine | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const pushLogStep = useCallback((msg: string) => {
    setDiagSteps((prev) => {
      if (prev[prev.length - 1] === msg) return prev;
      return [...prev.slice(-11), msg];
    });
  }, []);

  // Detectar soporte WebXR immersive-ar una sola vez al montar
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.xr?.isSessionSupported) {
          const ok = await navigator.xr.isSessionSupported('immersive-ar');
          if (!cancelled) {
            setCaps((prev) => ({ ...prev, immersiveAr: ok ? 'yes' : 'no' }));
          }
        } else {
          if (!cancelled) {
            setCaps((prev) => ({ ...prev, immersiveAr: 'no' }));
          }
        }
      } catch {
        if (!cancelled) {
          setCaps((prev) => ({ ...prev, immersiveAr: 'no' }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Asegurar transparencia total de html/body mientras WebXR o Cámara Live están activos
  useEffect(() => {
    if (activeMode !== 'webxr' && activeMode !== 'camera-sensors') return;
    const prevBodyBg = document.body.style.backgroundColor;
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    document.body.style.backgroundColor = 'transparent';
    document.documentElement.style.backgroundColor = 'transparent';
    return () => {
      document.body.style.backgroundColor = prevBodyBg;
      document.documentElement.style.backgroundColor = prevHtmlBg;
    };
  }, [activeMode]);

  // Limpieza estricta al desmontar (sin dependencias mutables)
  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
      if (engineRef.current) {
        engineRef.current.dispose();
        engineRef.current = null;
      }
    };
  }, []);

  const stopAllHardware = useCallback(async () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (engineRef.current) {
      await engineRef.current.stopSession();
      engineRef.current.dispose();
      engineRef.current = null;
    }
  }, []);

  // Construir puntos objetivo (plantas activas + postes) relativos a P1 (0,0)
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
    const secStep = structure.secondaryWires.length > 160 ? 2 : 1;
    for (let i = 0; i < structure.secondaryWires.length; i += secStep) {
      list.push(toSeg(structure.secondaryWires[i].from, structure.secondaryWires[i].to, false));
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

  // Sincronizar datos del lote hacia el motor existente (NUNCA recrea WebGLRenderer)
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
      engineRef.current = new ArStakingEngine(host, {
        onTelemetry: (t) => setTelemetry(t),
        onLog: (stepMsg) => pushLogStep(stepMsg),
      });
    }
    return engineRef.current;
  }, [pushLogStep]);

  const pushCurrentSceneData = useCallback(
    (engine: ArStakingEngine, overrideAnchor?: ArAnchorTransform | null) => {
      engine.updateSceneData({
        targets,
        perimeter,
        wires,
        statuses: statusLookup,
        filter,
        hideDone,
        showGhostStructure,
        followTerrainElevation,
        anchor: overrideAnchor !== undefined ? overrideAnchor : anchor,
        pendingP1Pos: pendingP1,
      });
    },
    [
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
    ],
  );

  /**
   * MODO 1: WebXR nativo (`immersive-ar`) en Android Chrome.
   * Sin setTimeout previo: canvasHostRef y domOverlayRef ya están montados en el DOM,
   * preservando intacta la activación de gesto de usuario requerida por requestSession().
   */
  const handleLaunchWebXr = async () => {
    setDiagError(null);
    setCalError(null);
    setIsLogOpen(true);
    setDiagSteps(['Iniciando Modo WebXR AR...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    const overlayRoot = domOverlayRef.current;
    const engine = ensureEngine();
    if (!engine || !overlayRoot) {
      setDiagError('Error: No se pudo montar el contenedor WebGL o dom-overlay.');
      setActiveMode(null);
      return;
    }

    setActiveMode('webxr');
    setStep('p1');
    setAnchor(null);
    setPendingP1(null);
    pushCurrentSceneData(engine, null);

    try {
      await engine.startWebXrSession(overlayRoot, () => {
        setActiveMode(null);
      });
    } catch (err) {
      const exact = formatErrorExact(err);
      setDiagError(exact);
      pushLogStep(`ERROR: ${exact}`);
      await stopAllHardware();
      setActiveMode(null);
    }
  };

  /**
   * MODO 2: Cámara Live + Sensores (Estilo Constelaciones — Android y iPhone sin ARCore).
   */
  const handleLaunchCameraSensors = async () => {
    setDiagError(null);
    setCalError(null);
    setIsLogOpen(true);
    setDiagSteps(['Solicitando cámara trasera y sensores...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    // 1. En iOS 13+ solicitar permiso de giroscopio dentro del gesto táctil del usuario
    try {
      const DevOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (DevOrient && typeof DevOrient.requestPermission === 'function') {
        pushLogStep('Permiso DeviceOrientation (iOS)...');
        await DevOrient.requestPermission();
      }
    } catch (permErr) {
      pushLogStep(`Aviso giroscopio iOS: ${formatErrorExact(permErr)}`);
    }

    // 2. Abrir cámara trasera nativa con getUserMedia
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'NotSupportedError: getUserMedia no está disponible (requiere HTTPS).';
      setDiagError(msg);
      pushLogStep(`ERROR: ${msg}`);
      return;
    }

    let stream: MediaStream;
    try {
      pushLogStep('getUserMedia(environment 1280×720)...');
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch (camErr) {
      const exact = formatErrorExact(camErr);
      setDiagError(exact);
      pushLogStep(`ERROR: ${exact}`);
      return;
    }

    mediaStreamRef.current = stream;

    // Ancla rígida 1:1 inmediata con P1 en (0, 0, 0) y P1 -> P2 sobre +X
    const sensorAnchor = computeAnchorFromTwoPoints(
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      false,
      plannedBaselineM,
    );
    setAnchor(sensorAnchor);
    setStep('active');
    setStandPointId('P1');
    setSensorHeadingDeg(0);
    setActiveMode('camera-sensors');

    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      try {
        await videoRef.current.play();
        pushLogStep('Video cámara trasera activo ✓');
      } catch (playErr) {
        pushLogStep(`Aviso video.play: ${formatErrorExact(playErr)}`);
      }
    }

    const engine = ensureEngine();
    if (!engine) {
      setDiagError('Error: No se pudo montar el canvas Three.js sobre el video.');
      await stopAllHardware();
      setActiveMode(null);
      return;
    }

    pushCurrentSceneData(engine, sensorAnchor);
    engine.startCameraSensorsMode({ x: 0, y: 1.55, z: 0 });
  };

  /**
   * MODO 3: Simulador AR fluido en PC y celular (sin pointerLock).
   */
  const handleLaunchSimulator = async () => {
    setDiagError(null);
    setCalError(null);
    setIsLogOpen(false);
    setDiagSteps(['Iniciando Modo Simulador AR...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    const engine = ensureEngine();
    if (!engine) return;

    setActiveMode('simulator');
    setStep('p1');
    setAnchor(null);
    setPendingP1(null);
    pushCurrentSceneData(engine, null);
    engine.startSimulatorMode();
  };

  /**
   * Botón de emergencia siempre visible: detiene XRSession, cámara, animación y limpia todo.
   */
  const handleEmergencyResetOrExit = async (leaveArTab = false) => {
    pushLogStep('Salir / Reset AR');
    await stopAllHardware();
    setActiveMode(null);
    setAnchor(null);
    setPendingP1(null);
    setStep('p1');
    setShowReanchorPicker(false);
    setCalError(null);
    if (leaveArTab) {
      onExitArView();
    }
  };

  const handleCopyDiagnostics = async () => {
    const payload = [
      `Agro Terrain 3D — Diagnóstico AR`,
      `Fecha: ${new Date().toISOString()}`,
      `HTTPS: ${caps.https ? 'sí' : 'no'}`,
      `navigator.xr: ${caps.navigatorXr ? 'sí' : 'no'}`,
      `immersive-ar: ${caps.immersiveAr}`,
      `getUserMedia: ${caps.getUserMedia ? 'sí' : 'no'}`,
      `Modo activo: ${activeMode ?? 'inicio'}`,
      `FPS: ${telemetry.fps}`,
      `Retícula: ${telemetry.reticleMode} (${telemetry.reticleValid ? 'ok' : 'no'})`,
      `Pasos: ${diagSteps.join(' -> ')}`,
      `Error: ${diagError ?? 'ninguno'}`,
      `UA: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'N/A'}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(payload);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2200);
    } catch {
      window.prompt('Diagnóstico AR (copia este texto):', payload);
    }
  };

  // Paso 1: Fijar P1 (Origen 0,0)
  const handleFixP1 = () => {
    const ret = engineRef.current?.getCurrentReticle();
    if (!ret?.valid) {
      setCalError('Apunta hacia el suelo hasta que la retícula sea visible.');
      return;
    }
    setCalError(null);
    setPendingP1(ret.pos);
    setStep('p2');
    navigator.vibrate?.(35);
    flashToast(
      ret.mode === 'fallback-2m'
        ? 'Origen P1 fijado (respaldo 2 m). Ahora camina 3–5 m hacia P2 y toca Fijar Dirección P2.'
        : 'Origen P1 fijado. Ahora camina 3–5 m hacia P2 y toca Fijar Dirección P2.',
    );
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

  // Posicionar cámara en Modo 2 ("Estoy parado en P1 / P2 / Centro / GPS")
  const handleSelectStandPoint = (id: string) => {
    setStandPointId(id);
    if (id === 'CENTRO') {
      const ty =
        getTerrainElevation(metrics.centroid, metrics.centroid, frame, slopeConfig) - p1BaseTerrainY;
      engineRef.current?.setCameraSensorPosition(
        metrics.centroid.x,
        metrics.centroid.y,
        followTerrainElevation ? ty : 0,
      );
      flashToast('Posición fijada en el centro del lote.');
      return;
    }
    const v = vertices.find((vx) => vx.id === id);
    if (v) {
      const ty = getTerrainElevation(v.pos, metrics.centroid, frame, slopeConfig) - p1BaseTerrainY;
      engineRef.current?.setCameraSensorPosition(
        v.pos.x,
        v.pos.y,
        followTerrainElevation ? ty : 0,
      );
      flashToast(`Posición fijada en vértice ${v.id}.`);
      return;
    }
    const t = targets.find((tg) => tg.id === id);
    if (t) {
      engineRef.current?.setCameraSensorPosition(
        t.localX,
        t.localZ,
        followTerrainElevation ? t.terrainY : 0,
      );
      flashToast(`Posición fijada en ${t.id}.`);
    }
  };

  const handleSnapSensorToGps = () => {
    if (!navigator.geolocation) {
      flashToast('GPS no disponible en este navegador.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const local = gpsToLocal(
          { lat: pos.coords.latitude, lng: pos.coords.longitude },
          frame,
        );
        engineRef.current?.setCameraSensorPosition(local.x, local.y, 0);
        setStandPointId('GPS');
        flashToast(
          `GPS aplicado (±${Math.round(pos.coords.accuracy)} m) -> (${local.x.toFixed(1)}, ${local.y.toFixed(1)} m).`,
        );
      },
      (err) => {
        flashToast(`Error GPS: ${err.message}`);
      },
      { enableHighAccuracy: true, timeout: 6000 },
    );
  };

  const cardSurface = highSunMode
    ? 'border-2 border-black bg-white text-black shadow-lg'
    : 'border border-white/25 bg-slate-950/82 text-white shadow-xl backdrop-blur-md';
  const subText = highSunMode ? 'text-black font-semibold' : 'text-slate-300';

  // Panel colapsable "Log AR en vivo" reutilizable tanto en pantalla de inicio como durante la sesión
  const renderDiagnosticPanel = () => (
    <div className="pointer-events-auto w-[310px] max-w-[92vw] rounded-xl border border-slate-300/40 bg-slate-950/88 text-[10.5px] text-slate-100 shadow-lg backdrop-blur-md">
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
        <button
          type="button"
          onClick={() => setIsLogOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 font-mono-tabular font-extrabold text-emerald-300"
        >
          <Terminal className="h-3.5 w-3.5" />
          <span>Log AR en vivo</span>
          {activeMode && (
            <span className="rounded bg-emerald-900/80 px-1.5 py-0.2 text-[9.5px] text-emerald-200">
              {telemetry.fps} FPS
            </span>
          )}
          {isLogOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>

        <button
          type="button"
          onClick={handleCopyDiagnostics}
          className="inline-flex items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-200 hover:bg-white/20"
        >
          {copiedDiag ? (
            <>
              <Check className="h-2.5 w-2.5 text-emerald-400" />
              <span>Copiado</span>
            </>
          ) : (
            <>
              <Copy className="h-2.5 w-2.5" />
              <span>Copiar diagnóstico</span>
            </>
          )}
        </button>
      </div>

      {isLogOpen && (
        <div className="space-y-1.5 border-t border-white/10 px-2.5 py-2 font-mono-tabular">
          <div className="grid grid-cols-2 gap-1 text-[10px]">
            <span>
              HTTPS:{' '}
              <strong className={caps.https ? 'text-emerald-400' : 'text-red-400'}>
                {caps.https ? 'sí' : 'no'}
              </strong>
            </span>
            <span>
              navigator.xr:{' '}
              <strong className={caps.navigatorXr ? 'text-emerald-400' : 'text-amber-300'}>
                {caps.navigatorXr ? 'sí' : 'no'}
              </strong>
            </span>
            <span>
              immersive-ar:{' '}
              <strong
                className={
                  caps.immersiveAr === 'yes'
                    ? 'text-emerald-400'
                    : caps.immersiveAr === 'no'
                      ? 'text-amber-300'
                      : 'text-slate-300'
                }
              >
                {caps.immersiveAr === 'yes'
                  ? 'sí'
                  : caps.immersiveAr === 'no'
                    ? 'no'
                    : '...'}
              </strong>
            </span>
            <span>
              getUserMedia:{' '}
              <strong className={caps.getUserMedia ? 'text-emerald-400' : 'text-red-400'}>
                {caps.getUserMedia ? 'sí' : 'no'}
              </strong>
            </span>
          </div>

          <div className="rounded bg-black/45 px-2 py-1 text-[9.5px] leading-snug text-sky-200">
            {diagSteps.join(' → ')}
            {activeMode ? ` (${telemetry.fps} fps)` : ''}
          </div>

          {diagError && (
            <div className="rounded border border-red-400/70 bg-red-950/90 px-2 py-1.5 text-[10px] font-bold text-red-200">
              {diagError}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const nearest = telemetry.nearestGuide;
  const isTransparentCameraMode = activeMode === 'webxr' || activeMode === 'camera-sensors';

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none"
      style={{
        background:
          activeMode === 'simulator' ? '#d9e8dc' : isTransparentCameraMode ? 'transparent' : 'transparent',
      }}
    >
      {/* Capa z-0: Video nativo de cámara trasera (siempre montado; visible en Modo 2) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`absolute inset-0 z-0 h-full w-full object-cover ${
          activeMode === 'camera-sensors' ? 'block' : 'hidden'
        }`}
      />

      {/* Capa z-10: Host del WebGLRenderer / WebXR nativo (siempre montado; renderer se crea solo al iniciar un modo) */}
      <div
        ref={canvasHostRef}
        className="absolute inset-0 z-10 h-full w-full"
        style={{ background: 'transparent' }}
      />

      {/* Pantalla de inicio de Cámara AR (3 modos + Log AR en vivo) sobre el host cuando activeMode === null */}
      {activeMode === null && (
        <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto bg-gradient-to-br from-slate-950 via-emerald-950 to-slate-900 p-4 text-white">
          <div className="w-full max-w-3xl space-y-4 rounded-3xl border border-white/15 bg-white/8 p-5 shadow-2xl backdrop-blur-md sm:p-7">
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

            {/* Diagnóstico móvil en pantalla desde el arranque */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              {renderDiagnosticPanel()}

              {caps.immersiveAr === 'no' && (
                <div className="flex min-w-[240px] flex-1 items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 p-3 text-[11px] text-amber-100">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <div>
                    <p className="font-bold text-amber-200">
                      WebXR ARCore no detectado{!caps.https ? ' (sin HTTPS)' : ''}.
                    </p>
                    <p className="mt-0.5 leading-snug">
                      Usa <strong>Cámara Live + Sensores</strong> en cualquier Android/iPhone, o el{' '}
                      <strong>Simulador AR</strong> en PC.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* 3 Modos independientes */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {/* MODO 1: WebXR ARCore */}
              <button
                type="button"
                disabled={caps.immersiveAr === 'checking'}
                onClick={() => void handleLaunchWebXr()}
                className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                  caps.immersiveAr === 'yes'
                    ? 'border-emerald-400 bg-emerald-600/90 text-white shadow-lg hover:bg-emerald-500'
                    : 'border-white/15 bg-white/6 text-slate-200 hover:bg-white/12'
                }`}
              >
                <div className="flex items-center justify-between">
                  <Smartphone className="h-5 w-5" />
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold uppercase ${
                      caps.immersiveAr === 'yes'
                        ? 'bg-emerald-950/60 text-emerald-200'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {caps.immersiveAr === 'yes' ? 'WebXR Listo ✓' : 'Android ARCore'}
                  </span>
                </div>
                <div>
                  <p className="text-sm font-extrabold">1. Cámara WebXR (ARCore)</p>
                  <p className="mt-1 text-[11px] leading-snug opacity-90">
                    Mide desplazamiento real al caminar (hit-test + respaldo 2 m). Ideal para clavar
                    estacas al centímetro.
                  </p>
                </div>
              </button>

              {/* MODO 2: Cámara Live + Sensores (Android / iPhone sin ARCore) */}
              <button
                type="button"
                onClick={() => void handleLaunchCameraSensors()}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-sky-400/70 bg-sky-700/85 p-4 text-left text-white shadow-lg transition hover:bg-sky-600"
              >
                <div className="flex items-center justify-between">
                  <Video className="h-5 w-5" />
                  <span className="rounded-full bg-slate-950/50 px-2 py-0.5 text-[9.5px] font-extrabold text-sky-200 uppercase">
                    Android + iPhone
                  </span>
                </div>
                <div>
                  <p className="text-sm font-extrabold">
                    2. Cámara Live + Sensores (Estilo Constelaciones)
                  </p>
                  <p className="mt-1 text-[11px] leading-snug opacity-90">
                    Video real de cámara trasera + giroscopio sin ARCore. Fija tu punto (P1..P4) y
                    visualiza el techo/surcos en vivo.
                  </p>
                </div>
              </button>

              {/* MODO 3: Simulador AR */}
              <button
                type="button"
                onClick={() => void handleLaunchSimulator()}
                className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition ${
                  caps.immersiveAr !== 'yes'
                    ? 'border-emerald-400 bg-emerald-600 text-white shadow-xl ring-2 ring-emerald-300/60 hover:bg-emerald-500'
                    : 'border-white/20 bg-white/10 text-white hover:bg-white/15'
                }`}
              >
                <div className="flex items-center justify-between">
                  <Footprints className="h-5 w-5" />
                  <span className="rounded-full bg-slate-950/45 px-2 py-0.5 text-[9.5px] font-extrabold text-emerald-200 uppercase">
                    PC / Vista Previa
                  </span>
                </div>
                <div>
                  <p className="text-sm font-extrabold">3. Modo Simulador AR</p>
                  <p className="mt-1 text-[11px] leading-snug opacity-90">
                    1ª persona a 1.60 m (WASD / D-pad + arrastre táctil sin bloqueo de puntero).
                    Prueba calibración P1 → P2 en PC.
                  </p>
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3 text-[11px] text-slate-300">
              <span>Contexto WebGL único (visor 3D principal desmontado al entrar aquí)</span>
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
      )}

      {/* Capa z-20: Contenedor dom-overlay estrictamente transparente + pointer-events: none en raíz */}
      <div
        ref={domOverlayRef}
        className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-3 sm:p-4"
        style={{ background: 'transparent' }}
      >
        {activeMode !== null && (
          <>
        {/* ZONA SUPERIOR */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            {/* Tarjeta principal de estado / guía */}
            <div className={`pointer-events-auto max-w-md flex-1 rounded-2xl p-3 ${cardSurface}`}>
              {activeMode === 'camera-sensors' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold">
                      <Video className="h-4 w-4 text-sky-400" />
                      <span>Cámara Live + Sensores</span>
                    </span>
                    <span className="rounded-full bg-sky-600/80 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-white">
                      {telemetry.sensorActive ? 'Giroscopio ✓' : 'Arrastre táctil'}
                    </span>
                  </div>
                  <p className={`text-[10.5px] leading-snug ${subText}`}>
                    Usa sensores de rotación (ideal para visualizar el techo y alinear surcos en
                    cualquier celular); WebXR ARCore mide desplazamiento en metros al caminar.
                  </p>

                  {/* Posición actual + GPS opcional */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="text-[10.5px] font-bold">Estoy parado en:</label>
                    <select
                      aria-label="Seleccionar punto donde estás parado"
                      value={standPointId}
                      onChange={(e) => handleSelectStandPoint(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-400 bg-white px-2 py-1 font-mono-tabular text-[11px] font-bold text-slate-900"
                    >
                      {vertices.map((v) => (
                        <option key={v.id} value={v.id}>
                          Vértice {v.id} ({v.shortLabel})
                        </option>
                      ))}
                      <option value="CENTRO">Centro del lote</option>
                      {targets.slice(0, 40).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleSnapSensorToGps}
                      title="Ubicar posición con GPS del celular"
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2 py-1 text-[10.5px] font-bold text-white hover:bg-sky-500"
                    >
                      <LocateFixed className="h-3.5 w-3.5" />
                      <span>GPS</span>
                    </button>
                  </div>

                  {/* Slider fino de orientación Norte / P1 -> P2 */}
                  <div>
                    <div className="flex items-center justify-between font-mono-tabular text-[10.5px] font-bold">
                      <span>Ajuste orientación Norte / P1→P2</span>
                      <span>
                        {sensorHeadingDeg >= 0 ? `+${sensorHeadingDeg}°` : `${sensorHeadingDeg}°`}
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label="Ajuste fino de orientación Norte / P1 a P2"
                      min={-180}
                      max={180}
                      step={1}
                      value={sensorHeadingDeg}
                      onChange={(e) => {
                        const deg = Number(e.target.value);
                        setSensorHeadingDeg(deg);
                        engineRef.current?.setCameraSensorHeadingOffset(deg);
                      }}
                      className="mt-1 h-2 w-full cursor-pointer accent-sky-500"
                    />
                  </div>
                </div>
              ) : step === 'p1' ? (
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
                    <span
                      className={
                        telemetry.reticleMode === 'hit-test' || telemetry.reticleMode === 'simulator'
                          ? 'text-emerald-400'
                          : telemetry.reticleMode === 'fallback-2m'
                            ? 'text-amber-300'
                            : 'text-red-400'
                      }
                    >
                      {telemetry.reticleMode === 'hit-test' || telemetry.reticleMode === 'simulator'
                        ? `Superficie estable ✓ (${telemetry.reticlePos.x.toFixed(2)}, ${telemetry.reticlePos.z.toFixed(2)} m)`
                        : telemetry.reticleMode === 'fallback-2m'
                          ? 'Respaldo 2 m frente a cámara (listo para fijar)'
                          : 'Buscando piso...'}
                    </span>
                  </p>
                </div>
              ) : step === 'p2' ? (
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
                    <p className="mt-1.5 font-mono-tabular text-[11px] font-bold text-emerald-400">
                      Distancia actual desde P1:{' '}
                      {Math.hypot(
                        telemetry.reticlePos.x - pendingP1.x,
                        telemetry.reticlePos.z - pendingP1.z,
                      ).toFixed(2)}{' '}
                      m (escala real 1:1)
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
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

            {/* Esquina superior derecha: Log AR en vivo + FPS + Modo Sol Fuerte + Botón de emergencia */}
            <div className="pointer-events-auto flex flex-col items-end gap-1.5">
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-xl border border-white/20 bg-slate-950/80 px-2.5 py-2 font-mono-tabular text-[11px] font-bold text-emerald-300 backdrop-blur-md">
                  <Activity className="h-3.5 w-3.5" />
                  <span>{telemetry.fps} FPS</span>
                </span>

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
                  onClick={() => void handleEmergencyResetOrExit(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-red-600 px-3 py-2 text-xs font-black text-white shadow-lg transition hover:bg-red-500"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Salir / Reset AR</span>
                </button>
              </div>

              {renderDiagnosticPanel()}
            </div>
          </div>

          {/* Barra de filtros + estructura fantasma + modo piso AR */}
          {step === 'active' && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
              <div
                className={`inline-flex items-center gap-1 rounded-xl p-1 text-[11px] font-extrabold ${cardSurface}`}
              >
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
                  showGhostStructure ? 'bg-amber-600 text-white shadow-sm' : cardSurface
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

              {activeMode !== 'camera-sensors' && (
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
              )}
            </div>
          )}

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

        {/* ZONA INFERIOR */}
        <div className="flex flex-col gap-2">
          {showReanchorPicker && step === 'active' && activeMode !== 'camera-sensors' && (
            <div className={`pointer-events-auto max-w-md rounded-2xl p-3 ${cardSurface}`}>
              <p className="text-xs font-extrabold">Re-anclar deriva SLAM sobre punto conocido</p>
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
            {/* D-pad táctil para Simulador AR o pasos de 1 m en Cámara Live + Sensores */}
            {(activeMode === 'simulator' || activeMode === 'camera-sensors') && (
              <div className={`pointer-events-auto flex items-center gap-2 rounded-2xl p-2 ${cardSurface}`}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Mover izquierda"
                    onClick={() =>
                      activeMode === 'camera-sensors' &&
                      engineRef.current?.stepCameraSensorPosition(-1, 0)
                    }
                    onPointerDown={() =>
                      activeMode === 'simulator' && engineRef.current?.setSimulatorPadInput(0, -1)
                    }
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
                      onClick={() =>
                        activeMode === 'camera-sensors' &&
                        engineRef.current?.stepCameraSensorPosition(0, 1)
                      }
                      onPointerDown={() =>
                        activeMode === 'simulator' && engineRef.current?.setSimulatorPadInput(1, 0)
                      }
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
                    >
                      <ArrowUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Caminar atrás"
                      onClick={() =>
                        activeMode === 'camera-sensors' &&
                        engineRef.current?.stepCameraSensorPosition(0, -1)
                      }
                      onPointerDown={() =>
                        activeMode === 'simulator' && engineRef.current?.setSimulatorPadInput(-1, 0)
                      }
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
                    onClick={() =>
                      activeMode === 'camera-sensors' &&
                      engineRef.current?.stepCameraSensorPosition(1, 0)
                    }
                    onPointerDown={() =>
                      activeMode === 'simulator' && engineRef.current?.setSimulatorPadInput(0, 1)
                    }
                    onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                    onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                    className="rounded-lg bg-white/15 p-2 hover:bg-white/25"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="hidden pr-1 text-[10.5px] leading-tight sm:block">
                  <p className="font-extrabold">
                    {activeMode === 'simulator' ? 'Simulador AR (1.60 m)' : 'Paso táctil (±1 m)'}
                  </p>
                  <p className={subText}>
                    {activeMode === 'simulator'
                      ? 'WASD / Flechas · Arrastra para mirar'
                      : 'Desplaza tu punto sobre el lote'}
                  </p>
                </div>
              </div>
            )}

            {/* Botones grandes inferiores usables con una mano */}
            <div className="pointer-events-auto flex flex-1 flex-wrap items-center justify-end gap-2">
              {activeMode !== 'camera-sensors' && step === 'p1' && (
                <button
                  type="button"
                  onClick={handleFixP1}
                  className="inline-flex items-center gap-2 rounded-2xl bg-teal-600 px-6 py-3.5 text-sm font-black text-white shadow-xl transition hover:bg-teal-500 active:scale-95"
                >
                  <MapPin className="h-5 w-5" />
                  <span>Fijar P1 (Origen)</span>
                </button>
              )}

              {activeMode !== 'camera-sensors' && step === 'p2' && (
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

                  {activeMode !== 'camera-sensors' && (
                    <>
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
                </>
              )}
            </div>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  );
}

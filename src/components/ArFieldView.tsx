import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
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
  Download,
  FlipHorizontal2,
  Footprints,
  Layers,
  LocateFixed,
  Lock,
  LogOut,
  MapPin,
  Minus,
  Mountain,
  Navigation,
  Plus,
  QrCode,
  RefreshCw,
  Ruler,
  Smartphone,
  Sun,
  Terminal,
  Undo2,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import {
  ArStakingEngine,
  ArucoOpticalTracker,
  GpsDriftFilter,
  PdrTracker,
  buildPolygonFromCapturedCorners,
  checkNativeArCoreAvailability,
  clampArucoMarkerSizeCm,
  clampCameraHeightMeters,
  clampStepLengthMeters,
  computeAnchorFromTwoPoints,
  computeCornerDeltaYFromPitch,
  computeGpsAutoAnchor,
  computeSlopePercentFromPitch,
  estimateGroundDistanceFromPitch,
  exportArucoSheetsPdf,
  flipAnchorMirrorSide,
  formatArDistance,
  getTrackingBackendStatusLabel,
  launchNativeArCoreSession,
  loadArucoMarkerSizeCm,
  loadCameraHeightMeters,
  loadStepLengthMeters,
  localToArWorld,
  projectCornerFromBearingAndDistance,
  reanchorAtKnownTarget,
  requestMotionSensorPermission,
  saveArucoMarkerSizeCm,
  saveCameraHeightMeters,
  saveStepLengthMeters,
  summarizeFieldProgress,
  toStatusLookup,
  type ArAnchorTransform,
  type ArEngineMode,
  type ArFrameTelemetry,
  type ArPerimeterVertex,
  type ArTargetFilter,
  type ArTargetPoint,
  type ArWireSegment,
  type ArucoDetectedMarkerOverlay,
  type ArucoKnownMarkerAnchor,
  type ArucoOpticalState,
  type CapturedCorner,
  type FieldProgressMap,
  type FieldWorkStatus,
  type GpsAutoAnchorResult,
  type QuaternionLike,
  type Vec3,
} from '../ar';
import {
  getMaxTerrainElevation,
  getRoofElevation,
  getTerrainElevation,
  gpsToLocal,
  type GpsVertexSeed,
  type LocalFrame,
  type PlotVertex,
  type PolygonMetrics,
  type TerrainSlopeConfig,
} from '../geo';
import { getNativeCurrentPosition, startNativePositionWatch } from '../mobile';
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
  onApplyCapturedPolygon?: (
    seeds: GpsVertexSeed[],
    vertexElevationsM: Record<string, number>,
    nextName: string,
  ) => void;
  onApplyMeasuredSlope?: (slopeDeg: number, fallAzimuthDeg: number) => void;
  onExitArView: () => void;
}

type ArUiMode = 'setup' | 'walk';
type SetupTab = 'gps' | 'manual';
type ManualSubMode = 'align-current' | 'capture-corners';
type CornerCaptureMethod = 'gps-clinometer' | 'tape-clinometer';
type CalibrationStep = 'p1' | 'p2' | 'active';
type CornerCountOption = 3 | 4 | 5 | 6 | 7 | 8 | 'free';

interface CapabilityDiagnostics {
  https: boolean;
  navigatorXr: boolean;
  immersiveAr: 'checking' | 'yes' | 'no';
  getUserMedia: boolean;
  nativeArCore: 'checking' | 'yes' | 'no';
  nativeArCoreStatus: string;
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
  onApplyCapturedPolygon,
  onApplyMeasuredSlope,
  onExitArView,
}: ArFieldViewProps) {
  const [caps, setCaps] = useState<CapabilityDiagnostics>(() => ({
    https: typeof window !== 'undefined' ? window.isSecureContext : false,
    navigatorXr: typeof navigator !== 'undefined' && 'xr' in navigator && Boolean(navigator.xr),
    immersiveAr: 'checking',
    getUserMedia:
      typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia),
    nativeArCore: 'checking',
    nativeArCoreStatus: 'checking',
  }));
  const [nativeArBusy, setNativeArBusy] = useState(false);
  const [nativeArSummary, setNativeArSummary] = useState<string | null>(null);

  // Motor activo (null = pantalla de inicio) + separación estricta 2 modos ('setup' vs 'walk')
  const [activeMode, setActiveMode] = useState<ArEngineMode | null>(null);
  const [arUiMode, setArUiMode] = useState<ArUiMode>('setup');
  const [setupTab, setSetupTab] = useState<SetupTab>('gps');
  const [manualSubMode, setManualSubMode] = useState<ManualSubMode>('align-current');
  const [setupDrawerCollapsed, setSetupDrawerCollapsed] = useState(false);

  // Confirmación de doble toque para desbloquear Modo Caminar
  const [unlockArmed, setUnlockArmed] = useState(false);
  const unlockTimerRef = useRef<number | null>(null);

  // Diagnóstico técnico (solo visible en pantalla de inicio)
  const [diagSteps, setDiagSteps] = useState<string[]>(['Listo para iniciar']);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [isLogOpen, setIsLogOpen] = useState<boolean>(false);
  const [copiedDiag, setCopiedDiag] = useState<boolean>(false);

  // Altura de cámara (defecto 1.60 m) y largo de paso PDR (defecto 0.70 m) persistidos
  const [cameraHeightMeters, setCameraHeightMeters] = useState<number>(() =>
    loadCameraHeightMeters(),
  );
  const [stepLengthMeters, setStepLengthMeters] = useState<number>(() =>
    loadStepLengthMeters(),
  );
  const [pdrStepsCount, setPdrStepsCount] = useState<number>(0);
  const [pdrDistanceM, setPdrDistanceM] = useState<number>(0);
  const [pdrPos, setPdrPos] = useState<{ x: number; z: number }>({ x: 0, z: 0 });
  const [pdrAnchorOrigin, setPdrAnchorOrigin] = useState<{ x: number; z: number }>({ x: 0, z: 0 });

  // Modo Óptico 6DoF ArUco (Hojas impresas P1 / P2 / P3 / P4)
  const [arucoMarkerSizeCm, setArucoMarkerSizeCm] = useState<number>(() =>
    loadArucoMarkerSizeCm(),
  );
  const [arucoIncludeP3P4, setArucoIncludeP3P4] = useState<boolean>(false);
  const [arucoPdfBusy, setArucoPdfBusy] = useState<boolean>(false);
  const [arucoOpticalState, setArucoOpticalState] = useState<ArucoOpticalState>('searching');
  const [arucoActiveAnchorCode, setArucoActiveAnchorCode] = useState<string | null>(null);
  const [arucoBaselineAligned, setArucoBaselineAligned] = useState<boolean>(false);
  const [arucoMeasuredP1P2M, setArucoMeasuredP1P2M] = useState<number | null>(null);
  const [arucoVisibleCount, setArucoVisibleCount] = useState<number>(0);

  // GPS congelado por defecto (gpsAutoFollow = false) para eliminar saltos de ±5 m
  const [gpsAutoFollow, setGpsAutoFollow] = useState<boolean>(false);
  // Selector rápido 1 toque para "Estoy aquí (Re-anclar)" en Modo Caminar
  const [reanchorSheetOpen, setReanchorSheetOpen] = useState<boolean>(false);

  // Calibración rígida 2 pasos (WebXR / Simulador)
  const [step, setStep] = useState<CalibrationStep>('p1');
  const [pendingP1, setPendingP1] = useState<Vec3 | null>(null);
  const [mirrorSide, setMirrorSide] = useState(false);
  const [anchor, setAnchor] = useState<ArAnchorTransform | null>(null);
  const [calError, setCalError] = useState<string | null>(null);

  // Estado GPS auto-anclaje (5 lecturas promediadas) + orientación fina
  const [standPointId, setStandPointId] = useState<string>('P1');
  const [sensorHeadingDeg, setSensorHeadingDeg] = useState<number>(0);
  const [gpsSamplingProgress, setGpsSamplingProgress] = useState<number | null>(null);
  const [lastGpsAnchor, setLastGpsAnchor] = useState<GpsAutoAnchorResult | null>(null);
  const [liveGpsAccuracyM, setLiveGpsAccuracyM] = useState<number | null>(null);

  // Constructor de polígono por N esquinas
  const [targetCornerCount, setTargetCornerCount] = useState<CornerCountOption>(4);
  const [cornerCaptureMethod, setCornerCaptureMethod] =
    useState<CornerCaptureMethod>('gps-clinometer');
  const [tapeDistanceM, setTapeDistanceM] = useState<string>('12.0');
  const [capturedCorners, setCapturedCorners] = useState<CapturedCorner[]>([]);
  const [isCapturingCorner, setIsCapturingCorner] = useState(false);

  // Filtros y visualización de campo (followTerrainElevation = true por defecto para montaña)
  const [filter, setFilter] = useState<ArTargetFilter>('all');
  const [hideDone] = useState(false);
  const [showGhostStructure, setShowGhostStructure] = useState(true);
  const [followTerrainElevation, setFollowTerrainElevation] = useState(true);
  const [highSunMode, setHighSunMode] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<ArFrameTelemetry>({
    reticleValid: false,
    reticleMode: 'none',
    reticlePos: { x: 0, y: 0, z: 0 },
    cameraPos: { x: 0, y: cameraHeightMeters, z: 0 },
    pitchDeg: -9,
    headingDeg: 0,
    trackingBackend: 'sensors-gps',
    trackingQuality: 'limited',
    nearestGuide: null,
    fps: 0,
    sensorActive: false,
  });

  // Refs estables (evita recrear WebGLRenderer / MediaStream en re-renders)
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const domOverlayRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const arucoOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const arucoCaptureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ArStakingEngine | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const pdrTrackerRef = useRef<PdrTracker>(
    new PdrTracker({ stepLengthMeters: loadStepLengthMeters() }),
  );
  const arucoTrackerRef = useRef<ArucoOpticalTracker>(
    new ArucoOpticalTracker({ markerSizeCm: loadArucoMarkerSizeCm() }),
  );
  const arucoLastUiSyncMsRef = useRef<number>(0);
  const arucoLastUiStateRef = useRef<ArucoOpticalState>('searching');
  const arucoLastUiAnchorRef = useRef<string | null>(null);
  const pdrPosRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const pdrAnchorOriginRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const lastValidHorizontalForwardRef = useRef<{ dirX: number; dirZ: number }>({
    dirX: 0,
    dirZ: -1,
  });
  const activeModeRef = useRef<ArEngineMode | null>(activeMode);
  activeModeRef.current = activeMode;
  const stepLengthRef = useRef<number>(stepLengthMeters);
  stepLengthRef.current = stepLengthMeters;
  const gpsDriftFilterRef = useRef(new GpsDriftFilter(1.5, 12, 0.45));
  const stopBgGpsRef = useRef<(() => void) | null>(null);

  const flashToast = useCallback((msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

  const pushLogStep = useCallback((msg: string) => {
    setDiagSteps((prev) => {
      if (prev[prev.length - 1] === msg) return prev;
      return [...prev.slice(-11), msg];
    });
  }, []);

  // Detectar soporte WebXR immersive-ar y ARCore Nativo 6DoF una sola vez al montar
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [xrOk, nativeRes] = await Promise.all([
          typeof navigator !== 'undefined' && navigator.xr?.isSessionSupported
            ? navigator.xr.isSessionSupported('immersive-ar').catch(() => false)
            : Promise.resolve(false),
          checkNativeArCoreAvailability(),
        ]);
        if (!cancelled) {
          setCaps((prev) => ({
            ...prev,
            immersiveAr: xrOk ? 'yes' : 'no',
            nativeArCore: nativeRes.available ? 'yes' : 'no',
            nativeArCoreStatus: nativeRes.status,
          }));
        }
      } catch {
        if (!cancelled) {
          setCaps((prev) => ({
            ...prev,
            immersiveAr: 'no',
            nativeArCore: 'no',
            nativeArCoreStatus: 'error',
          }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Garantizar transparencia estricta en html/body cuando la cámara AR está activa
  useEffect(() => {
    if (activeMode !== 'webxr' && activeMode !== 'camera-sensors' && activeMode !== 'aruco-optical') {
      return;
    }
    const prevBodyBg = document.body.style.backgroundColor;
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    document.body.style.backgroundColor = 'transparent';
    document.documentElement.style.backgroundColor = 'transparent';
    return () => {
      document.body.style.backgroundColor = prevBodyBg;
      document.documentElement.style.backgroundColor = prevHtmlBg;
    };
  }, [activeMode]);

  // Limpieza estricta al desmontar
  useEffect(() => {
    return () => {
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
        unlockTimerRef.current = null;
      }
      if (stopBgGpsRef.current) {
        stopBgGpsRef.current();
        stopBgGpsRef.current = null;
      }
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
    if (stopBgGpsRef.current) {
      stopBgGpsRef.current();
      stopBgGpsRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (arucoOverlayCanvasRef.current) {
      const ctx = arucoOverlayCanvasRef.current.getContext('2d');
      ctx?.clearRect(
        0,
        0,
        arucoOverlayCanvasRef.current.width,
        arucoOverlayCanvasRef.current.height,
      );
    }
    if (engineRef.current) {
      await engineRef.current.stopSession();
      engineRef.current.dispose();
      engineRef.current = null;
    }
  }, []);

  // Altura base de referencia en P1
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

  // Objetivos (postes + plantas) con elevación real de montaña (terrainY relativo a P1)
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
        terrainY:
          getTerrainElevation(v.pos, metrics.centroid, frame, slopeConfig) - p1BaseTerrainY,
      })),
    [frame, metrics.centroid, p1BaseTerrainY, slopeConfig, vertices],
  );

  const wires = useMemo<ArWireSegment[]>(() => {
    const segs: ArWireSegment[] = [];
    const maxGroundY = getMaxTerrainElevation(
      vertices.map((v) => v.pos),
      metrics.centroid,
      frame,
      slopeConfig,
    );
    for (const sp of structure.primaryWires) {
      const gA = getTerrainElevation(sp.from, metrics.centroid, frame, slopeConfig);
      const gB = getTerrainElevation(sp.to, metrics.centroid, frame, slopeConfig);
      const rA = getRoofElevation(
        sp.from,
        metrics.centroid,
        maxGroundY,
        frame,
        slopeConfig,
        structure.config.canopyHeightM,
      );
      const rB = getRoofElevation(
        sp.to,
        metrics.centroid,
        maxGroundY,
        frame,
        slopeConfig,
        structure.config.canopyHeightM,
      );
      segs.push({
        fromX: sp.from.x,
        fromZ: sp.from.y,
        fromTerrainY: gA - p1BaseTerrainY,
        fromRoofH: Math.max(1.4, rA - gA),
        toX: sp.to.x,
        toZ: sp.to.y,
        toTerrainY: gB - p1BaseTerrainY,
        toRoofH: Math.max(1.4, rB - gB),
        isPrimary: true,
      });
    }
    return segs;
  }, [
    frame,
    metrics.centroid,
    p1BaseTerrainY,
    slopeConfig,
    structure.config.canopyHeightM,
    structure.primaryWires,
    vertices,
  ]);

  const statusLookup = useMemo(() => toStatusLookup(fieldProgress), [fieldProgress]);
  const progressSummary = useMemo(
    () => summarizeFieldProgress(targets.map((t) => t.id), fieldProgress),
    [fieldProgress, targets],
  );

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

  useEffect(() => {
    if (!engineRef.current || !activeMode) return;
    pushCurrentSceneData(engineRef.current);
  }, [activeMode, pushCurrentSceneData]);

  // Sincronizar altura de cámara con el motor Three.js + localStorage
  const handleChangeCameraHeight = useCallback((nextH: number) => {
    const saved = saveCameraHeightMeters(nextH);
    setCameraHeightMeters(saved);
    engineRef.current?.setCameraHeightMeters(saved);
  }, []);

  // Sincronizar largo de paso PDR con el tracker + localStorage
  const handleChangeStepLength = useCallback((nextLen: number) => {
    const saved = saveStepLengthMeters(nextLen);
    setStepLengthMeters(saved);
    pdrTrackerRef.current.setStepLengthMeters(saved);
  }, []);

  // Sincronizar tamaño físico del marcador ArUco impreso (cm) + localStorage
  const handleChangeArucoMarkerSizeCm = useCallback((nextCm: number) => {
    const saved = saveArucoMarkerSizeCm(nextCm);
    setArucoMarkerSizeCm(saved);
    arucoTrackerRef.current.setMarkerSizeCm(saved);
  }, []);

  // Descargar/compartir PDF imprimible de Hojas ArUco (P1/P2 o P1–P4)
  const handleDownloadArucoPdf = useCallback(async () => {
    if (arucoPdfBusy) return;
    setArucoPdfBusy(true);
    try {
      const res = await exportArucoSheetsPdf({
        includeP3P4: arucoIncludeP3P4,
        markerSizeCm: arucoMarkerSizeCm,
        plotName,
      });
      pushLogStep(`PDF ArUco exportado: ${res.filename} (${res.mode})`);
      flashToast(
        res.mode === 'native-share'
          ? `Hojas ArUco listas para compartir/imprimir (${res.filename}).`
          : `Descargando ${res.filename} (imprimir al 100%, sin ajustar).`,
      );
    } catch (err) {
      const exact = formatErrorExact(err);
      setDiagError(exact);
      flashToast(`Error generando PDF ArUco: ${exact}`);
    } finally {
      setArucoPdfBusy(false);
    }
  }, [arucoIncludeP3P4, arucoMarkerSizeCm, arucoPdfBusy, flashToast, plotName, pushLogStep]);

  // Sincronizar anclas ArUco conocidas (ID 0 = P1, ID 1 = P2, ID 2 = P3, ID 3 = P4)
  const arucoKnownAnchors = useMemo<ArucoKnownMarkerAnchor[]>(() => {
    return perimeter.slice(0, 4).map((v, idx) => ({
      id: idx,
      code: v.id || `P${idx + 1}`,
      localX: v.localX,
      localZ: v.localZ,
      terrainY: v.terrainY,
    }));
  }, [perimeter]);

  useEffect(() => {
    arucoTrackerRef.current.setKnownAnchors(arucoKnownAnchors, {
      mirrorSide,
      followTerrainElevation,
    });
  }, [arucoKnownAnchors, followTerrainElevation, mirrorSide]);

  // Dibujar overlay 2D ligero con borde verde y distancia real sobre cada marcador detectado
  const drawArucoOverlayMarkers = useCallback(
    (markers: ArucoDetectedMarkerOverlay[], videoW: number, videoH: number) => {
      const canvas = arucoOverlayCanvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const targetH = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, targetW, targetH);
      if (markers.length === 0 || videoW <= 0 || videoH <= 0) return;

      // Mapeo exacto para `<video className="object-cover">`
      const scale = Math.max(targetW / videoW, targetH / videoH);
      const drawW = videoW * scale;
      const drawH = videoH * scale;
      const offsetX = (targetW - drawW) * 0.5;
      const offsetY = (targetH - drawH) * 0.5;

      const mapPt = (nx: number, ny: number) => ({
        x: offsetX + nx * drawW,
        y: offsetY + ny * drawH,
      });

      for (const m of markers) {
        const pts = m.cornersNorm.map((c) => mapPt(c.x, c.y));
        const strokeColor = m.isKnownAnchor ? '#22c55e' : '#facc15';

        ctx.save();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(2.5, 3 * dpr);
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        ctx.closePath();
        ctx.stroke();

        // Puntos de esquina (esquina 0 en cian indica orientación superior izquierda)
        for (let i = 0; i < pts.length; i++) {
          ctx.fillStyle = i === 0 ? '#38bdf8' : strokeColor;
          ctx.beginPath();
          ctx.arc(pts[i].x, pts[i].y, 3.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }

        // Etiqueta legible (ej. "P1 · 2.4 m") encima del centro superior del marcador
        const topMidX = (pts[0].x + pts[1].x) * 0.5;
        const topMidY = Math.min(pts[0].y, pts[1].y) - 10 * dpr;
        const label = `${m.code} · ${m.distanceMeters.toFixed(1)} m`;
        ctx.font = `700 ${Math.round(12 * dpr)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        const textW = ctx.measureText(label).width;
        const padX = 7 * dpr;
        const boxH = 20 * dpr;
        const boxX = topMidX - textW * 0.5 - padX;
        const boxY = Math.max(6 * dpr, topMidY - boxH);

        ctx.fillStyle = 'rgba(17, 19, 18, 0.88)';
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, textW + padX * 2, boxH, 5 * dpr);
        ctx.fill();
        ctx.lineWidth = Math.max(1, 1.4 * dpr);
        ctx.strokeStyle = strokeColor;
        ctx.stroke();

        ctx.fillStyle = '#ecfdf5';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, topMidX, boxY + boxH * 0.5);
        ctx.restore();
      }
    },
    [],
  );

  // Proveedor estable 6DoF óptico (captura 480×360 a ~18 Hz sin bloquear los 60 FPS de Three.js)
  const readArucoOpticalPose = useCallback(
    (nowMs: number, gyroQuat: QuaternionLike | null) => {
      const video = videoRef.current;
      const tracker = arucoTrackerRef.current;

      if (!video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        const fallback = tracker.updateGyroHold(gyroQuat);
        return {
          locked: fallback.state !== 'searching',
          state: fallback.state,
          position: fallback.cameraPosition,
          quaternion: fallback.cameraQuaternion,
        };
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const targetW = Math.min(480, vw);
      const targetH = Math.max(180, Math.round((targetW * vh) / vw));

      if (!arucoCaptureCanvasRef.current) {
        arucoCaptureCanvasRef.current = document.createElement('canvas');
      }
      const capCanvas = arucoCaptureCanvasRef.current;
      if (capCanvas.width !== targetW || capCanvas.height !== targetH) {
        capCanvas.width = targetW;
        capCanvas.height = targetH;
      }

      const capCtx = capCanvas.getContext('2d', { willReadFrequently: true });
      if (!capCtx) {
        const fallback = tracker.updateGyroHold(gyroQuat);
        return {
          locked: fallback.state !== 'searching',
          state: fallback.state,
          position: fallback.cameraPosition,
          quaternion: fallback.cameraQuaternion,
        };
      }

      capCtx.drawImage(video, 0, 0, targetW, targetH);
      const imageData = capCtx.getImageData(0, 0, targetW, targetH);
      const out = tracker.processImageFrame(imageData, nowMs, { gyroQuat });

      drawArucoOverlayMarkers(out.overlayMarkers, vw, vh);

      const stateChanged =
        out.state !== arucoLastUiStateRef.current ||
        out.activeAnchorCode !== arucoLastUiAnchorRef.current;
      if (stateChanged || nowMs - arucoLastUiSyncMsRef.current >= 180) {
        arucoLastUiSyncMsRef.current = nowMs;
        arucoLastUiStateRef.current = out.state;
        arucoLastUiAnchorRef.current = out.activeAnchorCode;
        setArucoOpticalState(out.state);
        setArucoActiveAnchorCode(out.activeAnchorCode);
        setArucoBaselineAligned(out.baselineAlignedWithP2);
        setArucoMeasuredP1P2M(out.measuredP1P2Meters);
        setArucoVisibleCount(out.visibleMarkerIds.length);
      }

      return {
        locked: out.state !== 'searching',
        state: out.state,
        position: out.cameraPosition,
        quaternion: out.cameraQuaternion,
      };
    },
    [drawArucoOverlayMarkers],
  );

  // Opciones de re-anclaje / punto inicial: vértices (P1, P2...) + postes estructurales (P-01...)
  const reanchorOptions = useMemo(() => {
    const list: Array<{
      id: string;
      label: string;
      kind: 'vertex' | 'post';
      localX: number;
      localZ: number;
      terrainY: number;
    }> = [];
    for (const v of perimeter) {
      list.push({
        id: v.id,
        label: `${v.id} · Esquina`,
        kind: 'vertex',
        localX: v.localX,
        localZ: v.localZ,
        terrainY: v.terrainY,
      });
    }
    for (const t of targets) {
      if (t.kind === 'post') {
        list.push({
          id: t.id,
          label: `${t.id} · Poste`,
          kind: 'post',
          localX: t.localX,
          localZ: t.localZ,
          terrainY: t.terrainY,
        });
      }
    }
    return list;
  }, [perimeter, targets]);

  const getWorldPosForLocalPoint = useCallback(
    (localX: number, localZ: number, terrainY: number): Vec3 => {
      if (anchor) {
        return localToArWorld(localX, localZ, 0, anchor, followTerrainElevation, terrainY);
      }
      return { x: localX, y: followTerrainElevation ? terrainY : 0, z: localZ };
    },
    [anchor, followTerrainElevation],
  );

  // Contexto de terreno estable en useRef para evitar closures obsoletos dentro del loop 60 FPS
  const terrainCtxRef = useRef({
    followTerrainElevation,
    mirrorSide,
    frame,
    centroid: metrics.centroid,
    p1BaseTerrainY,
    slopeConfig,
  });
  terrainCtxRef.current = {
    followTerrainElevation,
    mirrorSide,
    frame,
    centroid: metrics.centroid,
    p1BaseTerrainY,
    slopeConfig,
  };

  // Proveedor estable (sin closures de estado React) que lee el estado fresco de pdrTracker en cada frame
  const readPdrSensorPosition = useCallback((nowMs: number) => {
    const st = pdrTrackerRef.current.getState(nowMs);
    pdrPosRef.current = { x: st.x, z: st.z };
    const ctx = terrainCtxRef.current;
    const localZ = ctx.mirrorSide ? -st.z : st.z;
    const groundY = ctx.followTerrainElevation
      ? getTerrainElevation({ x: st.x, y: localZ }, ctx.centroid, ctx.frame, ctx.slopeConfig) -
        ctx.p1BaseTerrainY
      : 0;
    return {
      x: st.x,
      z: st.z,
      terrainY: Number.isFinite(groundY) ? groundY : 0,
    };
  }, []);

  // Garantizar conexión del proveedor PDR / Óptico a 60 FPS (respaldo ante cambios de UI)
  useEffect(() => {
    if (!engineRef.current) return;
    if (activeMode === 'camera-sensors') {
      engineRef.current.setSensorPositionProvider(readPdrSensorPosition);
    } else if (activeMode === 'aruco-optical') {
      engineRef.current.setOpticalPoseProvider(readArucoOpticalPose);
    }
  }, [activeMode, arUiMode, readArucoOpticalPose, readPdrSensorPosition]);

  // Activar podómetro PDR (`DeviceMotionEvent`) SOLO en Modo Caminar 🔒
  useEffect(() => {
    if (activeMode !== 'camera-sensors' || arUiMode !== 'walk') return;
    const detach = pdrTrackerRef.current.attachWindowListener(
      () => {
        const dir =
          engineRef.current?.getCameraForwardXZ() ?? lastValidHorizontalForwardRef.current;
        if (
          Number.isFinite(dir.dirX) &&
          Number.isFinite(dir.dirZ) &&
          Math.hypot(dir.dirX, dir.dirZ) > 1e-4
        ) {
          lastValidHorizontalForwardRef.current = dir;
        }
        return lastValidHorizontalForwardRef.current;
      },
      (st) => {
        pdrPosRef.current = { x: st.x, z: st.z };
        setPdrStepsCount(st.stepsCount);
        setPdrDistanceM(st.distanceWalkedMeters);
        setPdrPos({ x: st.x, z: st.z });
        engineRef.current?.syncSensorPositionNow();
        navigator.vibrate?.(12);
      },
    );
    return detach;
  }, [activeMode, arUiMode]);

  // GPS en vivo: APAGADO por defecto (`gpsAutoFollow = false`) para congelar saltos de ±5 m
  useEffect(() => {
    if (activeMode !== 'camera-sensors' || !gpsAutoFollow) {
      if (stopBgGpsRef.current) {
        stopBgGpsRef.current();
        stopBgGpsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    void startNativePositionWatch(
      (pos) => {
        if (cancelled) return;
        setLiveGpsAccuracyM(Number(pos.accuracy.toFixed(1)));
        const local = gpsToLocal({ lat: pos.lat, lng: pos.lng }, frame);
        const res = gpsDriftFilterRef.current.considerSample(local.x, local.y, pos.accuracy);
        if (res.accepted && engineRef.current) {
          const worldZ = mirrorSide ? -res.z : res.z;
          pdrTrackerRef.current.resetToPoint(res.x, worldZ);
          pdrPosRef.current = { x: res.x, z: worldZ };
          setPdrPos({ x: res.x, z: worldZ });
          const groundY =
            getTerrainElevation({ x: res.x, y: res.z }, metrics.centroid, frame, slopeConfig) -
            p1BaseTerrainY;
          engineRef.current.setCameraSensorPosition(
            res.x,
            worldZ,
            followTerrainElevation ? groundY : 0,
          );
        }
      },
      () => {
        // Sin señal continua: mantener posición estable
      },
      { enableHighAccuracy: true, timeout: 10000 },
    ).then((stopper) => {
      if (cancelled) {
        stopper();
      } else {
        stopBgGpsRef.current = stopper;
      }
    });

    return () => {
      cancelled = true;
      if (stopBgGpsRef.current) {
        stopBgGpsRef.current();
        stopBgGpsRef.current = null;
      }
    };
  }, [
    activeMode,
    followTerrainElevation,
    frame,
    gpsAutoFollow,
    metrics.centroid,
    mirrorSide,
    p1BaseTerrainY,
    slopeConfig,
  ]);

  const ensureEngine = useCallback((): ArStakingEngine | null => {
    if (!canvasHostRef.current) return null;
    if (!engineRef.current) {
      engineRef.current = new ArStakingEngine(canvasHostRef.current, {
        onTelemetry: (t) => {
          setTelemetry(t);
          if (activeModeRef.current === 'camera-sensors') {
            const st = pdrTrackerRef.current.getState(performance.now());
            pdrPosRef.current = { x: st.x, z: st.z };
            setPdrPos((prev) =>
              Math.abs(prev.x - st.x) > 0.005 || Math.abs(prev.z - st.z) > 0.005
                ? { x: st.x, z: st.z }
                : prev,
            );
          }
        },
        onLog: (s) => pushLogStep(s),
      });
      engineRef.current.setCameraHeightMeters(cameraHeightMeters);
    }
    return engineRef.current;
  }, [cameraHeightMeters, pushLogStep]);

  // MODO NATIVO (ANDROID CAPACITOR): Google ARCore 6DoF Anclado al Suelo
  const handleLaunchNativeArCore = async (initialTab: 'align' | 'corners' = 'align') => {
    setDiagError(null);
    setCalError(null);
    setNativeArSummary(null);
    setNativeArBusy(true);
    setDiagSteps(['Iniciando Google ARCore 6DoF nativo...']);

    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
      setActiveMode(null);
    }

    try {
      const payload = {
        plotName,
        cameraHeightMeters,
        initialTab,
        targets: targets.map((t) => ({
          id: t.id,
          kind: t.kind,
          localX: t.localX,
          localZ: t.localZ,
          terrainY: t.terrainY,
          height: t.height,
          label: t.label,
          status: statusLookup[t.id] ?? 'pending',
        })),
        polygon: perimeter.map((p) => ({
          id: p.id,
          localX: p.localX,
          localZ: p.localZ,
          terrainY: p.terrainY,
        })),
        wires: wires.map((w) => ({
          fromX: w.fromX,
          fromZ: w.fromZ,
          fromTerrainY: w.fromTerrainY,
          fromRoofH: w.fromRoofH,
          toX: w.toX,
          toZ: w.toZ,
          toTerrainY: w.toTerrainY,
          toRoofH: w.toRoofH,
          isPrimary: w.isPrimary,
        })),
      };

      const result = await launchNativeArCoreSession(payload);
      if (typeof result.cameraHeightMeters === 'number' && Number.isFinite(result.cameraHeightMeters)) {
        const savedH = saveCameraHeightMeters(result.cameraHeightMeters);
        setCameraHeightMeters(savedH);
      }

      const summaryParts: string[] = [];

      // 1. Sincronizar todos los puntos marcados como done/marked en fieldProgressStore
      const updatedMap = result.updatedStatuses ?? {};
      const updatedEntries = Object.entries(updatedMap);
      if (updatedEntries.length > 0) {
        for (const [id, st] of updatedEntries) {
          if (st === 'done' || st === 'marked' || st === 'pending') {
            onSetFieldWorkStatus(id, st);
          }
        }
        summaryParts.push(`${updatedEntries.length} puntos sincronizados en replanteo`);
      }

      // 2. Si el usuario escaneó N esquinas 3D en montaña, georreferenciar con GPS P1 + aplicar IDW
      const rawCorners = result.capturedCorners ?? [];
      if (rawCorners.length >= 3 && onApplyCapturedPolygon) {
        let p1Gps = vertices[0]?.gps ?? { lat: 2.1929, lng: -76.6342 };
        try {
          const livePos = await getNativeCurrentPosition({ enableHighAccuracy: true, timeout: 6000 });
          p1Gps = { lat: livePos.lat, lng: livePos.lng };
        } catch {
          // Mantener GPS del P1 actual del lote si no hay señal GPS
        }

        const mappedCorners: CapturedCorner[] = rawCorners.map((c, idx) => ({
          id: `P${idx + 1}`,
          index: typeof c.index === 'number' ? c.index : idx,
          localXZ: { x: c.localX, z: c.localZ },
          deltaY: c.deltaY,
          source: 'arcore',
        }));

        const built = buildPolygonFromCapturedCorners(mappedCorners, {
          fallbackP1Gps: p1Gps,
          compassHeadingDeg: telemetry.headingDeg || frame.baselineAzimuthDeg || 90,
        });

        if (built.ok) {
          onApplyCapturedPolygon(
            built.vertexSeeds,
            built.vertexElevationsM,
            `${plotName} (ARCore ${built.vertexSeeds.length} esq.)`,
          );
          summaryParts.push(
            `Lote 3D actualizado: ${built.vertexSeeds.length} esquinas · ${built.areaM2.toFixed(1)} m² · desnivel ${built.reliefM.toFixed(2)} m`,
          );
        } else {
          setDiagError(built.error);
        }
      }

      if (summaryParts.length > 0) {
        const msg = summaryParts.join(' · ');
        setNativeArSummary(msg);
        pushLogStep(`ARCore 6DoF OK: ${msg}`);
      } else if (!result.cancelled) {
        pushLogStep('Sesión ARCore 6DoF finalizada sin cambios pendientes.');
      }
    } catch (err) {
      const exact = formatErrorExact(err);
      setDiagError(exact);
      pushLogStep(`ERROR ARCore Nativo: ${exact}`);
    } finally {
      setNativeArBusy(false);
    }
  };

  // MODO 1: WebXR ARCore
  const handleLaunchWebXr = async () => {
    setDiagError(null);
    setCalError(null);
    setDiagSteps(['Iniciando Modo WebXR (ARCore)...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    const host = canvasHostRef.current;
    const overlay = domOverlayRef.current;
    if (!host || !overlay) {
      const msg = 'Error interno: contenedor WebGL u overlay DOM no montado.';
      setDiagError(msg);
      pushLogStep(msg);
      return;
    }

    try {
      const engine = ensureEngine();
      if (!engine) throw new Error('No se pudo crear WebGLRenderer.');

      setActiveMode('webxr');
      setArUiMode('setup');
      setSetupTab('manual');
      setManualSubMode('align-current');
      setStep('p1');
      setAnchor(null);
      setPendingP1(null);
      setMirrorSide(false);
      pushCurrentSceneData(engine, null);

      await engine.startWebXrSession(overlay, () => {
        setActiveMode(null);
        setAnchor(null);
        setPendingP1(null);
        setStep('p1');
      });
    } catch (err) {
      const exact = formatErrorExact(err);
      setDiagError(exact);
      pushLogStep(`ERROR: ${exact}`);
      await stopAllHardware();
      setActiveMode(null);
    }
  };

  // MODO 2: Cámara Live + Motor PDR (Podómetro + Brújula)
  const handleLaunchCameraSensors = async () => {
    setDiagError(null);
    setCalError(null);
    setDiagSteps(['Iniciando Cámara AR (Caminata por Pasos PDR)...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    try {
      const DevOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (DevOrient && typeof DevOrient.requestPermission === 'function') {
        pushLogStep('Permiso DeviceOrientation (iOS)...');
        await DevOrient.requestPermission();
      }
      await requestMotionSensorPermission();
    } catch (permErr) {
      pushLogStep(`Aviso sensores iOS: ${formatErrorExact(permErr)}`);
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'NotSupportedError: getUserMedia no disponible (requiere HTTPS).';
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

    const sensorAnchor = computeAnchorFromTwoPoints(
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      false,
      plannedBaselineM,
    );
    pdrTrackerRef.current.setStepLengthMeters(stepLengthMeters);
    pdrTrackerRef.current.resetToPoint(0, 0, { resetCounters: true });
    pdrPosRef.current = { x: 0, z: 0 };
    pdrAnchorOriginRef.current = { x: 0, z: 0 };
    setPdrStepsCount(0);
    setPdrDistanceM(0);
    setPdrPos({ x: 0, z: 0 });
    setPdrAnchorOrigin({ x: 0, z: 0 });
    setGpsAutoFollow(false);
    setReanchorSheetOpen(false);
    setMirrorSide(false);
    setAnchor(sensorAnchor);
    setStep('active');
    setStandPointId('P1');
    setSensorHeadingDeg(0);
    setArUiMode('setup');
    setSetupTab('gps');
    setActiveMode('camera-sensors');
    gpsDriftFilterRef.current.setOrigin(0, 0);

    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      try {
        await videoRef.current.play();
        pushLogStep('Video cámara trasera activo');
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

    engine.setCameraHeightMeters(cameraHeightMeters);
    engine.setCameraSensorHeadingOffset(0);
    // Conectar el proveedor PDR de forma síncrona tras crear el motor (evita condición de carrera con await video.play)
    engine.setSensorPositionProvider(readPdrSensorPosition);
    pushCurrentSceneData(engine, sensorAnchor);
    engine.startCameraSensorsMode({ x: 0, y: cameraHeightMeters, z: 0 });
  };

  // MODO 2B: Cámara AR Óptica 6DoF (Hojas Impresas ArUco P1 / P2) — 100% offline sin ARCore
  const handleLaunchArucoOptical = async () => {
    setDiagError(null);
    setCalError(null);
    setDiagSteps(['Iniciando Cámara AR Óptica 6DoF (ArUco P1/P2)...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    try {
      const DevOrient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (DevOrient && typeof DevOrient.requestPermission === 'function') {
        pushLogStep('Permiso DeviceOrientation (iOS)...');
        await DevOrient.requestPermission();
      }
    } catch (permErr) {
      pushLogStep(`Aviso sensores iOS: ${formatErrorExact(permErr)}`);
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'NotSupportedError: getUserMedia no disponible (requiere HTTPS).';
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
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (camErr) {
        const exact = formatErrorExact(camErr);
        setDiagError(exact);
        pushLogStep(`ERROR: ${exact}`);
        return;
      }
    }

    mediaStreamRef.current = stream;

    const opticalAnchor = computeAnchorFromTwoPoints(
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      false,
      plannedBaselineM,
    );

    arucoTrackerRef.current.setMarkerSizeCm(arucoMarkerSizeCm);
    arucoTrackerRef.current.setKnownAnchors(arucoKnownAnchors, {
      mirrorSide: false,
      followTerrainElevation: true,
    });
    arucoTrackerRef.current.reset();
    arucoLastUiStateRef.current = 'searching';
    arucoLastUiAnchorRef.current = null;
    setArucoOpticalState('searching');
    setArucoActiveAnchorCode(null);
    setArucoBaselineAligned(false);
    setArucoMeasuredP1P2M(null);
    setArucoVisibleCount(0);
    setMirrorSide(false);
    setFollowTerrainElevation(true);
    setAnchor(opticalAnchor);
    setStep('active');
    setArUiMode('setup');
    setActiveMode('aruco-optical');

    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      try {
        await videoRef.current.play();
        pushLogStep('Video cámara trasera activo (ArUco 6DoF)');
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

    engine.setCameraHeightMeters(cameraHeightMeters);
    engine.setOpticalPoseProvider(readArucoOpticalPose);
    pushCurrentSceneData(engine, opticalAnchor);
    engine.startArucoOpticalMode({ x: 0, y: cameraHeightMeters, z: 0 });
  };

  // MODO 3: Simulador AR en 1ª persona (PC / celular sin cámara)
  const handleLaunchSimulator = async () => {
    setDiagError(null);
    setCalError(null);
    setDiagSteps(['Iniciando Simulador AR 1ª Persona...']);
    if (engineRef.current || mediaStreamRef.current) {
      await stopAllHardware();
    }

    const engine = ensureEngine();
    if (!engine) return;

    const simAnchor = computeAnchorFromTwoPoints(
      { x: 0, y: 0, z: 0 },
      { x: 10, y: 0, z: 0 },
      false,
      plannedBaselineM,
    );
    setActiveMode('simulator');
    setArUiMode('setup');
    setSetupTab('manual');
    setManualSubMode('align-current');
    setStep('active');
    setAnchor(simAnchor);
    setPendingP1(null);
    engine.setCameraHeightMeters(cameraHeightMeters);
    pushCurrentSceneData(engine, simAnchor);
    engine.startSimulatorMode();
  };

  const handleEmergencyResetOrExit = async (leaveArTab = false) => {
    pushLogStep('Salir / Reset AR');
    await stopAllHardware();
    setActiveMode(null);
    setArUiMode('setup');
    setAnchor(null);
    setPendingP1(null);
    setStep('p1');
    setCalError(null);
    if (leaveArTab) {
      onExitArView();
    }
  };

  const handleCopyDiagnostics = async () => {
    const payload = [
      `Agro Terrain — Diagnóstico AR`,
      `Fecha: ${new Date().toISOString()}`,
      `HTTPS: ${caps.https ? 'sí' : 'no'}`,
      `navigator.xr: ${caps.navigatorXr ? 'sí' : 'no'}`,
      `immersive-ar: ${caps.immersiveAr}`,
      `ARCore Nativo: ${caps.nativeArCore ? 'sí' : 'no'}`,
      `getUserMedia: ${caps.getUserMedia ? 'sí' : 'no'}`,
      `Modo activo: ${activeMode ?? 'inicio'} (${arUiMode})`,
      `Altura cámara: ${cameraHeightMeters.toFixed(2)} m`,
      `FPS: ${telemetry.fps} · Pitch: ${telemetry.pitchDeg.toFixed(1)}°`,
      `Pasos: ${diagSteps.join(' -> ')}`,
      `Error: ${diagError ?? 'ninguno'}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(payload);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2200);
    } catch {
      window.prompt('Diagnóstico AR (copia este texto):', payload);
    }
  };

  // =========================================================================
  // CALIBRACIÓN POR GPS (PROMEDIO DE 5 LECTURAS EN ~3 SEGUNDOS)
  // =========================================================================
  const handleAutoLocateByGps = async () => {
    if (gpsSamplingProgress !== null) return;
    if (vertices.length < 2) {
      flashToast('El lote necesita al menos 2 vértices GPS (P1 y P2).');
      return;
    }

    setGpsSamplingProgress(1);
    setCalError(null);

    const samples: { lat: number; lng: number; accuracy: number }[] = [];
    const totalSamples = 5;

    try {
      for (let i = 0; i < totalSamples; i++) {
        setGpsSamplingProgress(i + 1);
        const pos = await getNativeCurrentPosition({ enableHighAccuracy: true, timeout: 8000 });
        samples.push(pos);
        if (i < totalSamples - 1) {
          await new Promise((r) => window.setTimeout(r, 550));
        }
      }

      // Promedio ponderado por 1/accuracy² para reducir saltos
      let sumW = 0;
      let sumLat = 0;
      let sumLng = 0;
      let bestAcc = Infinity;
      for (const s of samples) {
        const acc = Math.max(1, s.accuracy || 10);
        const w = 1 / (acc * acc);
        sumW += w;
        sumLat += s.lat * w;
        sumLng += s.lng * w;
        if (acc < bestAcc) bestAcc = acc;
      }

      const avgLat = sumLat / Math.max(1e-9, sumW);
      const avgLng = sumLng / Math.max(1e-9, sumW);
      setLiveGpsAccuracyM(Number(bestAcc.toFixed(1)));

      const result = computeGpsAutoAnchor({
        userLat: avgLat,
        userLng: avgLng,
        accuracyM: bestAcc,
        headingDeg: telemetry.headingDeg,
        p1Gps: vertices[0].gps,
        p2Gps: vertices[1].gps,
        plotVerticesGps: vertices.map((v) => v.gps),
      });

      setLastGpsAnchor(result);
      setSensorHeadingDeg(Math.round(result.initialHeadingOffsetDeg));
      engineRef.current?.setCameraSensorHeadingOffset(result.initialHeadingOffsetDeg);

      const groundY =
        getTerrainElevation({ x: result.localX, y: result.localZ }, metrics.centroid, frame, slopeConfig) -
        p1BaseTerrainY;

      if (activeMode === 'camera-sensors') {
        const worldZ = mirrorSide ? -result.localZ : result.localZ;
        setGpsAutoFollow(false);
        gpsDriftFilterRef.current.setOrigin(result.localX, result.localZ);
        pdrTrackerRef.current.resetToPoint(result.localX, worldZ);
        pdrPosRef.current = { x: result.localX, z: worldZ };
        pdrAnchorOriginRef.current = { x: result.localX, z: worldZ };
        setPdrPos({ x: result.localX, z: worldZ });
        setPdrAnchorOrigin({ x: result.localX, z: worldZ });
        engineRef.current?.setSensorPositionProvider(readPdrSensorPosition);
        engineRef.current?.setCameraSensorPosition(
          result.localX,
          worldZ,
          followTerrainElevation ? groundY : 0,
        );
        setStandPointId('GPS');
      } else {
        const nextAnchor = computeAnchorFromTwoPoints(
          { x: -result.localX, y: 0, z: -result.localZ },
          { x: -result.localX + 10, y: 0, z: -result.localZ },
          mirrorSide,
          plannedBaselineM,
        );
        setAnchor(nextAnchor);
        setStep('active');
      }

      navigator.vibrate?.(40);
      flashToast(
        `GPS fijado y congelado (±${result.accuracyM.toFixed(1)} m · dist. P1: ${result.distanceToP1M.toFixed(1)} m).`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo obtener señal GPS.';
      setCalError(msg);
      flashToast(`Error GPS: ${msg}`);
    } finally {
      setGpsSamplingProgress(null);
    }
  };

  // =========================================================================
  // CALIBRACIÓN MANUAL P1->P2 Y AJUSTES FINOS
  // =========================================================================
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
    flashToast('Origen P1 fijado. Camina 3–5 m hacia P2 y toca Fijar P2.');
  };

  const handleFixP2 = () => {
    if (!pendingP1) return;
    const ret = engineRef.current?.getCurrentReticle();
    if (!ret?.valid) {
      setCalError('Apunta al suelo hacia P2 hasta que la retícula esté activa.');
      return;
    }
    const dist = Math.hypot(ret.pos.x - pendingP1.x, ret.pos.z - pendingP1.z);
    if (dist < 1.2) {
      setCalError(`Demasiado cerca de P1 (${dist.toFixed(2)} m). Aléjate al menos 1.5 m hacia P2.`);
      return;
    }
    const nextAnchor = computeAnchorFromTwoPoints(pendingP1, ret.pos, mirrorSide, plannedBaselineM);
    setAnchor(nextAnchor);
    setStep('active');
    setCalError(null);
    navigator.vibrate?.([40, 40, 40]);
    flashToast(`Lote alineado P1 → P2 (${dist.toFixed(2)} m).`);
  };

  const handleToggleMirror = () => {
    const nextMirror = !mirrorSide;
    setMirrorSide(nextMirror);
    if (anchor) {
      setAnchor(flipAnchorMirrorSide(anchor));
    }
  };

  const handleSetHeadingOffset = (nextDeg: number) => {
    const clamped = Math.max(-180, Math.min(180, Math.round(nextDeg)));
    const deltaDeg = clamped - sensorHeadingDeg;
    setSensorHeadingDeg(clamped);
    engineRef.current?.setCameraSensorHeadingOffset(clamped);
    if (anchor && activeMode !== 'camera-sensors' && deltaDeg !== 0) {
      const rad = (deltaDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = anchor.dirX;
      const dz = anchor.dirZ;
      const nextDirX = { x: dx.x * cos - dx.z * sin, z: dx.x * sin + dx.z * cos };
      const nextDirZ = { x: dz.x * cos - dz.z * sin, z: dz.x * sin + dz.z * cos };
      setAnchor({
        ...anchor,
        yawRad: Math.atan2(nextDirX.z, nextDirX.x),
        dirX: nextDirX,
        dirZ: nextDirZ,
      });
    }
  };

  const handleFineRotate = (deltaDeg: number) => {
    handleSetHeadingOffset(sensorHeadingDeg + deltaDeg);
  };

  const handleFineNudge = (dx: number, dz: number) => {
    if (activeMode === 'camera-sensors') {
      const st = pdrTrackerRef.current.getState();
      const nextX = st.targetX + dx;
      const nextZ = st.targetZ + dz;
      pdrTrackerRef.current.resetToPoint(nextX, nextZ);
      pdrPosRef.current = { x: nextX, z: nextZ };
      setPdrPos({ x: nextX, z: nextZ });
      engineRef.current?.setCameraSensorPosition(nextX, nextZ);
      return;
    }
    if (anchor) {
      setAnchor({
        ...anchor,
        origin: { x: anchor.origin.x + dx, y: anchor.origin.y, z: anchor.origin.z + dz },
      });
    }
  };

  const handleReanchorAtOption = (opt: {
    id: string;
    localX: number;
    localZ: number;
    terrainY: number;
  }) => {
    setStandPointId(opt.id);
    const world = getWorldPosForLocalPoint(opt.localX, opt.localZ, opt.terrainY);
    if (activeMode === 'camera-sensors') {
      gpsDriftFilterRef.current.setOrigin(opt.localX, opt.localZ);
      pdrTrackerRef.current.resetToPoint(world.x, world.z);
      pdrPosRef.current = { x: world.x, z: world.z };
      pdrAnchorOriginRef.current = { x: world.x, z: world.z };
      setPdrPos({ x: world.x, z: world.z });
      setPdrAnchorOrigin({ x: world.x, z: world.z });
      engineRef.current?.setSensorPositionProvider(readPdrSensorPosition);
      engineRef.current?.setCameraSensorPosition(
        world.x,
        world.z,
        followTerrainElevation ? opt.terrainY : 0,
      );
    } else if (anchor) {
      const ret = engineRef.current?.getCurrentReticle();
      const refWorld = ret?.valid
        ? ret.pos
        : {
            x: telemetry.cameraPos.x,
            y: telemetry.cameraPos.y - cameraHeightMeters,
            z: telemetry.cameraPos.z,
          };
      const reanchored = reanchorAtKnownTarget(
        { localX: opt.localX, localZ: opt.localZ, terrainY: opt.terrainY },
        refWorld,
        anchor,
        followTerrainElevation,
      );
      setAnchor(reanchored);
    }
    setReanchorSheetOpen(false);
    navigator.vibrate?.(30);
    flashToast(`Re-anclado en ${opt.id} (error 0 cm).`);
  };

  const handleSelectStandPoint = (id: string) => {
    const found = reanchorOptions.find((o) => o.id === id);
    if (found) {
      handleReanchorAtOption(found);
    }
  };

  // =========================================================================
  // CLINÓMETRO EN VIVO ("MEDIR PENDIENTE CON CÁMARA") Y CAPTURA N ESQUINAS
  // =========================================================================
  const liveEstimatedDistM = useMemo(
    () => estimateGroundDistanceFromPitch(telemetry.pitchDeg, cameraHeightMeters),
    [cameraHeightMeters, telemetry.pitchDeg],
  );

  const liveClinometerRefDistM = useMemo(() => {
    if (manualSubMode === 'capture-corners' && cornerCaptureMethod === 'tape-clinometer') {
      const parsed = Number(tapeDistanceM);
      if (Number.isFinite(parsed) && parsed > 0.5) return parsed;
    }
    return liveEstimatedDistM ?? 10;
  }, [cornerCaptureMethod, liveEstimatedDistM, manualSubMode, tapeDistanceM]);

  const liveDeltaYM = useMemo(
    () =>
      computeCornerDeltaYFromPitch(
        liveClinometerRefDistM,
        telemetry.pitchDeg,
        cameraHeightMeters,
      ),
    [cameraHeightMeters, liveClinometerRefDistM, telemetry.pitchDeg],
  );

  const liveSlopePct = useMemo(
    () => computeSlopePercentFromPitch(telemetry.pitchDeg),
    [telemetry.pitchDeg],
  );

  const handleMeasureSlopeWithCamera = () => {
    const pitch = telemetry.pitchDeg;
    const slopeDeg = Math.min(45, Math.max(0, Math.round(Math.abs(pitch))));
    // Si miramos hacia abajo (pitch < 0), el agua cae en la dirección a la que apuntamos;
    // si miramos cuesta arriba (pitch > 0), la pendiente cae hacia atrás (+180°)
    const fallAzimuth =
      pitch <= 0
        ? Math.round((telemetry.headingDeg + 360) % 360)
        : Math.round((telemetry.headingDeg + 180) % 360);

    setFollowTerrainElevation(true);
    onApplyMeasuredSlope?.(slopeDeg, fallAzimuth);
    navigator.vibrate?.(35);
    flashToast(
      `Pendiente aplicada: ${slopeDeg}° (${Math.abs(liveSlopePct).toFixed(0)}%) · caída Az ${fallAzimuth}°.`,
    );
  };

  const handleCaptureCorner = async () => {
    if (isCapturingCorner) return;
    const nextIndex = capturedCorners.length;
    if (targetCornerCount !== 'free' && nextIndex >= targetCornerCount) {
      flashToast(`Ya capturaste las ${targetCornerCount} esquinas.`);
      return;
    }

    setIsCapturingCorner(true);
    setCalError(null);
    const cornerId = `P${nextIndex + 1}`;

    try {
      if (cornerCaptureMethod === 'tape-clinometer') {
        const dist = Number(tapeDistanceM);
        if (!Number.isFinite(dist) || dist < 0.5) {
          throw new Error('Ingresa una distancia válida con cinta/pasos (>= 0.5 m).');
        }
        const prevCorner = capturedCorners[capturedCorners.length - 1];
        const originX = prevCorner?.localXZ?.x ?? 0;
        const originZ = prevCorner?.localXZ?.z ?? 0;
        const nextLocal =
          nextIndex === 0
            ? { x: 0, z: 0 }
            : projectCornerFromBearingAndDistance(originX, originZ, dist, telemetry.headingDeg);
        const deltaY =
          nextIndex === 0
            ? 0
            : Number(
                (
                  (prevCorner?.deltaY ?? 0) +
                  computeCornerDeltaYFromPitch(dist, telemetry.pitchDeg, cameraHeightMeters)
                ).toFixed(2),
              );

        const corner: CapturedCorner = {
          id: cornerId,
          index: nextIndex,
          localXZ: nextLocal,
          deltaY,
          source: 'camera-manual',
        };
        setCapturedCorners((prev) => [...prev, corner]);
        navigator.vibrate?.(40);
        flashToast(
          `${cornerId} capturada (${dist.toFixed(1)} m · ΔY ${deltaY >= 0 ? '+' : ''}${deltaY.toFixed(2)} m).`,
        );
      } else {
        // Cámara + Clinómetro + GPS promediado (3 lecturas rápidas)
        const samples: { lat: number; lng: number; accuracy: number }[] = [];
        for (let i = 0; i < 3; i++) {
          samples.push(await getNativeCurrentPosition({ enableHighAccuracy: true, timeout: 8000 }));
          if (i < 2) await new Promise((r) => window.setTimeout(r, 400));
        }
        const lat = samples.reduce((s, x) => s + x.lat, 0) / samples.length;
        const lng = samples.reduce((s, x) => s + x.lng, 0) / samples.length;
        const accuracy = Math.min(...samples.map((x) => x.accuracy));

        const estDist = estimateGroundDistanceFromPitch(telemetry.pitchDeg, cameraHeightMeters) ?? 10;
        const deltaY =
          nextIndex === 0
            ? 0
            : computeCornerDeltaYFromPitch(estDist, telemetry.pitchDeg, cameraHeightMeters);

        const corner: CapturedCorner = {
          id: cornerId,
          index: nextIndex,
          gps: { lat, lng, accuracy },
          deltaY,
          source: 'gps',
        };
        setCapturedCorners((prev) => [...prev, corner]);
        navigator.vibrate?.(40);
        flashToast(
          `${cornerId} capturada por GPS (±${accuracy.toFixed(1)} m · ΔY ${deltaY >= 0 ? '+' : ''}${deltaY.toFixed(2)} m).`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error capturando esquina.';
      setCalError(msg);
      flashToast(msg);
    } finally {
      setIsCapturingCorner(false);
    }
  };

  const handleUndoCorner = () => {
    setCapturedCorners((prev) => prev.slice(0, -1));
    setCalError(null);
  };

  const handleApplyCapturedPolygonToProject = () => {
    const res = buildPolygonFromCapturedCorners(capturedCorners, {
      fallbackP1Gps: vertices[0]?.gps,
      compassHeadingDeg: telemetry.headingDeg,
    });
    if (!res.ok) {
      setCalError(res.error);
      flashToast(res.error);
      return;
    }

    setFollowTerrainElevation(true);
    onApplyCapturedPolygon?.(
      res.vertexSeeds,
      res.vertexElevationsM,
      `Lote Campo AR (${res.vertexSeeds.length} esq.)`,
    );
    setCalError(null);
    navigator.vibrate?.([40, 40, 40]);
    flashToast(
      `Polígono aplicado: ${res.areaM2.toFixed(1)} m² · desnivel Δ ${res.reliefM.toFixed(2)} m.`,
    );
  };

  // =========================================================================
  // TRANSICIÓN A MODO CAMINAR (CANDADO PDR) Y 3 ACCIONES ERGONÓMICAS
  // =========================================================================
  const handleLockAndWalk = async () => {
    if (!anchor) {
      const fallbackAnchor = computeAnchorFromTwoPoints(
        { x: 0, y: 0, z: 0 },
        { x: 10, y: 0, z: 0 },
        mirrorSide,
        plannedBaselineM,
      );
      setAnchor(fallbackAnchor);
      setStep('active');
    }
    if (activeMode === 'camera-sensors') {
      await requestMotionSensorPermission();
      pdrTrackerRef.current.setStepLengthMeters(stepLengthMeters);
      engineRef.current?.setSensorPositionProvider(readPdrSensorPosition);
      engineRef.current?.syncSensorPositionNow();
    } else if (activeMode === 'aruco-optical') {
      engineRef.current?.setOpticalPoseProvider(readArucoOpticalPose);
    }
    setFollowTerrainElevation(true);
    setUnlockArmed(false);
    setReanchorSheetOpen(false);
    setArUiMode('walk');
    navigator.vibrate?.(35);
    flashToast(
      activeMode === 'aruco-optical'
        ? 'Diseño bloqueado. Rastreo Óptico 6DoF (P1 / P2) activo.'
        : 'Diseño bloqueado. Caminata por pasos (PDR) activa.',
    );
  };

  const handleRequestUnlock = () => {
    if (unlockArmed) {
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
        unlockTimerRef.current = null;
      }
      setUnlockArmed(false);
      setReanchorSheetOpen(false);
      setArUiMode('setup');
      navigator.vibrate?.(25);
    } else {
      setUnlockArmed(true);
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
      }
      unlockTimerRef.current = window.setTimeout(() => {
        setUnlockArmed(false);
        unlockTimerRef.current = null;
      }, 2500);
      flashToast('Toca "Confirmar" para volver a Modo Ajuste.');
    }
  };

  const handleManualStepForward = () => {
    if (activeMode === 'camera-sensors') {
      const dir = engineRef.current?.getCameraForwardXZ() ?? lastValidHorizontalForwardRef.current;
      if (
        Number.isFinite(dir.dirX) &&
        Number.isFinite(dir.dirZ) &&
        Math.hypot(dir.dirX, dir.dirZ) > 1e-4
      ) {
        lastValidHorizontalForwardRef.current = dir;
      }
      const st = pdrTrackerRef.current.stepManual(
        stepLengthRef.current,
        lastValidHorizontalForwardRef.current,
        performance.now(),
      );
      pdrPosRef.current = { x: st.x, z: st.z };
      setPdrStepsCount(st.stepsCount);
      setPdrDistanceM(st.distanceWalkedMeters);
      setPdrPos({ x: st.x, z: st.z });
      engineRef.current?.syncSensorPositionNow();
      navigator.vibrate?.(15);
    } else if (activeMode === 'simulator') {
      engineRef.current?.simulatorStepForward(stepLengthRef.current);
      setPdrStepsCount((c) => c + 1);
      setPdrDistanceM((d) => Number((d + stepLengthRef.current).toFixed(2)));
      navigator.vibrate?.(15);
    }
  };

  const nearestReanchorOption = useMemo(() => {
    if (reanchorOptions.length === 0) return null;
    const camX = telemetry.cameraPos.x;
    const camZ = telemetry.cameraPos.z;
    let best = reanchorOptions[0];
    let bestDist = Infinity;
    for (const opt of reanchorOptions) {
      const world = getWorldPosForLocalPoint(opt.localX, opt.localZ, opt.terrainY);
      const d = Math.hypot(world.x - camX, world.z - camZ);
      if (d < bestDist) {
        bestDist = d;
        best = opt;
      }
    }
    return { option: best, distM: bestDist };
  }, [getWorldPosForLocalPoint, reanchorOptions, telemetry.cameraPos.x, telemetry.cameraPos.z]);

  const handleMarkNearestDone = () => {
    const target = telemetry.nearestGuide?.target;
    if (!target) {
      flashToast('Todos los puntos filtrados están completos.');
      return;
    }
    onSetFieldWorkStatus(target.id, 'done');
    navigator.vibrate?.([40, 30, 40]);
    flashToast(`${target.id} marcado como Listo.`);
  };

  const handleCycleFilter = () => {
    setFilter((prev) => (prev === 'all' ? 'posts' : prev === 'posts' ? 'plants' : 'all'));
  };

  // Superficies respetando tema Sol Fuerte (alto contraste) o Grafito Técnico
  const hudSurface = highSunMode
    ? 'border-2 border-black bg-white text-black'
    : 'border border-[#2C312D] bg-[#181B19]/92 text-[#ECEEEB]';
  const hudSubText = highSunMode ? 'text-black font-semibold' : 'text-[#9CA39B]';

  const nearest = telemetry.nearestGuide;
  const pdrDisplacementM = Math.hypot(
    pdrPos.x - pdrAnchorOrigin.x,
    pdrPos.z - pdrAnchorOrigin.z,
  );
  const cornerSlots =
    targetCornerCount === 'free'
      ? Math.max(4, capturedCorners.length + 1)
      : targetCornerCount;
  const canApplyCorners =
    capturedCorners.length >= 3 &&
    (targetCornerCount === 'free' || capturedCorners.length >= targetCornerCount);

  return (
    <div
      ref={domOverlayRef}
      className="relative h-full w-full overflow-hidden select-none"
      style={{ background: 'transparent' }}
    >
      {/* Capa z-0: Video de cámara trasera en vivo (Cámara PDR u Óptica 6DoF ArUco) */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 z-0 h-full w-full object-cover ${
          activeMode === 'camera-sensors' || activeMode === 'aruco-optical' ? 'block' : 'hidden'
        }`}
      />

      {/* Capa z-10: Host transparente del WebGLRenderer / WebXR */}
      <div
        ref={canvasHostRef}
        className="absolute inset-0 z-10 h-full w-full"
        style={{ background: 'transparent' }}
      />

      {/* Capa z-[15]: Overlay 2D ligero de marcadores ArUco detectados (borde verde + distancia) */}
      <canvas
        ref={arucoOverlayCanvasRef}
        className={`pointer-events-none absolute inset-0 z-[15] h-full w-full ${
          activeMode === 'aruco-optical' ? 'block' : 'hidden'
        }`}
      />

      {/* =================================================================== */}
      {/* PANTALLA DE INICIO (activeMode === null)                             */}
      {/* =================================================================== */}
      {activeMode === null && (
        <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto bg-[#111312] p-4 text-[#ECEEEB]">
          <div className="w-full max-w-3xl space-y-4 rounded-lg border border-[#2C312D] bg-[#181B19] p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#2C312D] pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-md border border-[#3B8C57] bg-[#1A2B20] text-[#8CD3A4]">
                  <Camera size={20} strokeWidth={1.65} />
                </div>
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-[#ECEEEB] sm:text-lg">
                    Cámara AR — Replanteo en Campo (1:1)
                  </h2>
                  <p className="font-data text-xs text-[#9CA39B]">
                    {plotName} · {targets.length} puntos ({structure.stats.totalPosts} postes ·{' '}
                    {plantingLayout.stats.activeCount} plantas) · Cámara {cameraHeightMeters.toFixed(2)} m
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-[#2C312D] bg-[#222623] px-3 py-1.5 text-right font-data text-xs">
                <p className="text-[10px] text-[#9CA39B]">Avance de obra</p>
                <p className="font-semibold text-[#ECEEEB]">
                  {progressSummary.done} / {progressSummary.total} ({progressSummary.completedPct}%)
                </p>
              </div>
            </div>

            {/* CTA Principal: Google ARCore 6DoF Nativo en Android compatible */}
            {caps.nativeArCore === 'yes' && (
              <div className="rounded-lg border border-[#3B8C57] bg-[#16281D] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-[#3B8C57]" />
                      <span className="font-data text-[10.5px] font-semibold uppercase tracking-wide text-[#8CD3A4]">
                        ARCore 6DoF Nativo Disponible ({caps.nativeArCoreStatus})
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-white">
                      Iniciar Cámara ARCore 6DoF (Anclado al Suelo)
                    </p>
                    <p className="mt-0.5 text-xs text-[#C7D6CC]">
                      Rastreo nativo 6DoF: los postes y huecos se quedan quietos al caminar y permite escanear N esquinas 3D en montaña.
                    </p>
                  </div>
                  <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                    <button
                      type="button"
                      disabled={nativeArBusy}
                      onClick={() => void handleLaunchNativeArCore('align')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-[#4EA96D] bg-[#1E5631] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#164225] disabled:opacity-60"
                    >
                      <Camera size={16} strokeWidth={1.7} />
                      <span>{nativeArBusy ? 'Abriendo ARCore...' : 'Iniciar Cámara ARCore 6DoF (Anclado al Suelo)'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={nativeArBusy}
                      onClick={() => void handleLaunchNativeArCore('corners')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-[#3B8C57] bg-[#1A2B20] px-3 py-2 text-xs font-medium text-[#D6E8DC] transition hover:bg-[#22392A] disabled:opacity-60"
                    >
                      <Mountain size={15} strokeWidth={1.65} />
                      <span>Escanear N Esquinas 3D</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {nativeArSummary && (
              <div className="flex items-start gap-2 rounded-md border border-[#3B8C57] bg-[#1A2B20] p-3 text-xs text-[#D6E8DC]">
                <CheckCircle2 size={16} strokeWidth={1.7} className="mt-0.5 shrink-0 text-[#8CD3A4]" />
                <div>
                  <p className="font-semibold text-white">Sincronización ARCore 6DoF completada</p>
                  <p className="font-data mt-0.5 text-[11px]">{nativeArSummary}</p>
                </div>
              </div>
            )}

            {/* CTA Destacado Universal (Android/iOS/PC): Cámara AR Óptica 6DoF con Hojas ArUco P1/P2 */}
            <div className="rounded-lg border border-[#3B8C57] bg-[#16281D] p-4">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-[#22c55e]" />
                      <span className="font-data text-[10.5px] font-semibold uppercase tracking-wide text-[#8CD3A4]">
                        6DoF Óptico Real · Sin ARCore · 100% Offline
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-white">
                      Cámara AR Óptica 6DoF (Hojas P1 / P2 ArUco)
                    </p>
                    <p className="mt-0.5 text-xs text-[#C7D6CC]">
                      Imprime las hojas blancas P1 y P2 y colócalas en el terreno: al caminar adelante, atrás o de lado la escena 3D se ancla ópticamente con precisión de centímetros en cualquier celular o webcam.
                    </p>
                  </div>

                  {/* Tamaño impreso (cm) + opción 4 páginas */}
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#3B8C57]/50 bg-[#111D16] px-2.5 py-1.5 text-[11px]">
                    <label
                      htmlFor="aruco-size-cm-entry"
                      className="text-[#C7D6CC]"
                    >
                      Tamaño impreso (cm)
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          handleChangeArucoMarkerSizeCm(
                            clampArucoMarkerSizeCm(arucoMarkerSizeCm - 0.5),
                          )
                        }
                        aria-label="Reducir tamaño ArUco"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#3B8C57]/50 text-[#D6E8DC] hover:bg-[#1E5631]"
                      >
                        <Minus size={12} />
                      </button>
                      <input
                        id="aruco-size-cm-entry"
                        type="number"
                        min={10}
                        max={40}
                        step={0.5}
                        value={arucoMarkerSizeCm}
                        onChange={(e) =>
                          handleChangeArucoMarkerSizeCm(Number(e.target.value))
                        }
                        className="font-data w-14 rounded border border-[#3B8C57]/50 bg-[#181B19] px-1.5 py-1 text-center text-xs font-semibold text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleChangeArucoMarkerSizeCm(
                            clampArucoMarkerSizeCm(arucoMarkerSizeCm + 0.5),
                          )
                        }
                        aria-label="Aumentar tamaño ArUco"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#3B8C57]/50 text-[#D6E8DC] hover:bg-[#1E5631]"
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleLaunchArucoOptical()}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-md border border-[#4EA96D] bg-[#1E5631] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#164225]"
                  >
                    <QrCode size={16} strokeWidth={1.75} />
                    <span>Cámara AR Óptica 6DoF (Hojas P1 / P2 ArUco)</span>
                  </button>

                  <button
                    type="button"
                    disabled={arucoPdfBusy}
                    onClick={() => void handleDownloadArucoPdf()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-md border border-[#3B8C57] bg-[#1A2B20] px-3.5 py-2 text-xs font-semibold text-[#D6E8DC] transition hover:bg-[#22392A] disabled:opacity-60"
                  >
                    <Download size={15} strokeWidth={1.7} />
                    <span>
                      {arucoPdfBusy
                        ? 'Generando PDF...'
                        : arucoIncludeP3P4
                          ? 'Descargar Hojas P1–P4 (PDF)'
                          : 'Descargar Hojas P1 y P2 (PDF Imprimible)'}
                    </span>
                  </button>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#3B8C57]/40 bg-[#111D16] px-2.5 py-2 text-[11px] text-[#C7D6CC]">
                    <input
                      type="checkbox"
                      checked={arucoIncludeP3P4}
                      onChange={(e) => setArucoIncludeP3P4(e.target.checked)}
                      className="accent-[#3B8C57]"
                    />
                    <span>Incluir P3 y P4 (4 págs.)</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Modos adicionales: Caminata por Pasos (PDR), WebXR y Simulador */}
            <div
              className={`grid grid-cols-1 gap-3 ${
                caps.immersiveAr === 'yes' ? 'md:grid-cols-3' : 'md:grid-cols-2'
              }`}
            >
              <button
                type="button"
                onClick={() => void handleLaunchCameraSensors()}
                className="flex min-h-[124px] flex-col justify-between gap-2 rounded-lg border border-[#2C312D] bg-[#222623] p-4 text-left text-[#ECEEEB] transition hover:border-[#3C423D]"
              >
                <div className="flex items-center justify-between">
                  <Video size={18} strokeWidth={1.65} />
                  <span className="font-data rounded bg-black/25 px-1.5 py-0.5 text-[10px] font-semibold">
                    PDR · Respaldo sin hojas
                  </span>
                </div>
                <div>
                  <p className="text-sm font-semibold">
                    Iniciar Cámara AR (Caminata por Pasos)
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-[#9CA39B]">
                    Podómetro + brújula con cámara trasera y clinómetro {cameraHeightMeters.toFixed(2)} m para caminar sin hojas impresas.
                  </p>
                </div>
              </button>

              {caps.immersiveAr === 'yes' && (
                <button
                  type="button"
                  onClick={() => void handleLaunchWebXr()}
                  className="flex min-h-[124px] flex-col justify-between gap-2 rounded-lg border border-[#2C312D] bg-[#222623] p-4 text-left text-[#ECEEEB] transition hover:border-[#3C423D]"
                >
                  <div className="flex items-center justify-between">
                    <Smartphone size={18} strokeWidth={1.65} className="text-[#8CD3A4]" />
                    <span className="font-data rounded border border-[#2C312D] bg-[#181B19] px-1.5 py-0.5 text-[10px] text-[#9CA39B]">
                      WebXR 6DoF
                    </span>
                  </div>
                  <div>
                    <p className="text-sm font-semibold">WebXR (Navegador)</p>
                    <p className="mt-1 text-[11px] leading-snug text-[#9CA39B]">
                      Hit-test y desplazamiento 6DoF desde navegador compatible.
                    </p>
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleLaunchSimulator()}
                className="flex min-h-[124px] flex-col justify-between gap-2 rounded-lg border border-[#2C312D] bg-[#222623] p-4 text-left text-[#ECEEEB] transition hover:border-[#3C423D]"
              >
                <div className="flex items-center justify-between">
                  <Footprints size={18} strokeWidth={1.65} className="text-[#4A90C2]" />
                  <span className="font-data rounded border border-[#2C312D] bg-[#181B19] px-1.5 py-0.5 text-[10px] text-[#9CA39B]">
                    PC / Prueba
                  </span>
                </div>
                <div>
                  <p className="text-sm font-semibold">Simulador AR 1ª Persona</p>
                  <p className="mt-1 text-[11px] leading-snug text-[#9CA39B]">
                    Recorrido virtual a {cameraHeightMeters.toFixed(2)} m para validar pendientes y estacas sin salir.
                  </p>
                </div>
              </button>
            </div>

            {diagError && (
              <div className="rounded-md border border-[#DF564B] bg-[#2E1A19] p-3 text-xs text-[#F28B82]">
                <p className="font-semibold">Error de hardware AR</p>
                <p className="font-data mt-0.5 break-all text-[11px]">{diagError}</p>
              </div>
            )}

            {/* Diagnóstico técnico colapsable + botón volver */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#2C312D] pt-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsLogOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2C312D] bg-[#222623] px-2.5 py-1.5 text-xs font-medium text-[#9CA39B] hover:text-[#ECEEEB]"
                >
                  <Terminal size={14} strokeWidth={1.65} />
                  <span>Diagnóstico</span>
                  {isLogOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyDiagnostics()}
                  className="inline-flex items-center gap-1 rounded-md border border-[#2C312D] bg-[#222623] px-2.5 py-1.5 text-xs font-medium text-[#9CA39B] hover:text-[#ECEEEB]"
                >
                  {copiedDiag ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedDiag ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onExitArView}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2C312D] bg-[#222623] px-3 py-1.5 text-xs font-medium text-[#ECEEEB] hover:bg-[#2C312D]"
              >
                <LogOut size={14} strokeWidth={1.65} />
                <span>Volver al mapa</span>
              </button>
            </div>

            {isLogOpen && (
              <div className="space-y-1 rounded-md border border-[#2C312D] bg-[#111312] p-2.5 font-data text-[10.5px] text-[#9CA39B]">
                <p>
                  HTTPS: {caps.https ? 'OK' : 'NO'} · WebXR: {caps.immersiveAr} · ARCore Nativo:{' '}
                  {caps.nativeArCore} ({caps.nativeArCoreStatus}) · Cámara: {caps.getUserMedia ? 'OK' : 'NO'}
                </p>
                <p className="text-[#ECEEEB]">{diagSteps.join(' → ')}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* HUD ACTIVO: SEPARACIÓN ESTRICTA MODO AJUSTE vs MODO CAMINAR (CANDADO) */}
      {/* =================================================================== */}
      {activeMode !== null && (
        <div
          className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-3"
          style={{
            paddingTop: 'max(12px, env(safe-area-inset-top, 12px))',
            paddingBottom: 'max(12px, env(safe-area-inset-bottom, 12px))',
          }}
        >
          {/* =============================================================== */}
          {/* ESTADO A — MODO AJUSTE (`arUiMode === 'setup'`)                  */}
          {/* =============================================================== */}
          {arUiMode === 'setup' && (
            <>
              {/* Barra superior de Ajuste */}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className={`pointer-events-auto max-w-[68vw] rounded-lg px-3 py-2 ${hudSurface}`}>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        activeMode === 'aruco-optical'
                          ? arucoOpticalState === 'optical-locked'
                            ? 'bg-[#22c55e]'
                            : arucoOpticalState === 'gyro-hold'
                              ? 'bg-[#f59e0b]'
                              : 'bg-[#94a3b8]'
                          : 'bg-[#3B8C57]'
                      }`}
                    />
                    <span className="text-xs font-semibold">
                      {activeMode === 'aruco-optical'
                        ? arucoOpticalState === 'optical-locked'
                          ? `6DoF Óptico · Anclado (${arucoActiveAnchorCode ?? 'P1 / P2'})`
                          : arucoOpticalState === 'gyro-hold'
                            ? 'Anclaje mantenido (Giroscopio) · Apunta a P1 o P2 para re-sincronizar'
                            : '6DoF Óptico · Apunta a hoja P1 o P2'
                        : 'Modo Ajuste — Calibración de Campo'}
                    </span>
                  </div>
                  <p className={`mt-0.5 text-[10.5px] leading-tight ${hudSubText}`}>
                    {activeMode === 'aruco-optical'
                      ? arucoBaselineAligned && arucoMeasuredP1P2M !== null
                        ? `Eje P1→P2 alineado 1:1 (${arucoMeasuredP1P2M.toFixed(2)} m) · Marcador ${arucoMarkerSizeCm.toFixed(1)} cm`
                        : `Marcador impreso ${arucoMarkerSizeCm.toFixed(1)} cm · Detectados: ${arucoVisibleCount}`
                      : getTrackingBackendStatusLabel(telemetry.trackingBackend)}
                  </p>
                </div>

                <div className="pointer-events-auto flex items-center gap-1.5">
                  <span className={`font-data rounded-md px-2 py-1.5 text-[11px] font-semibold ${hudSurface}`}>
                    <Activity size={13} strokeWidth={1.65} className="mr-1 inline" />
                    {telemetry.fps} FPS
                  </span>
                  <button
                    type="button"
                    onClick={() => setHighSunMode((v) => !v)}
                    title="Alternar Modo Sol Fuerte"
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition ${hudSurface}`}
                  >
                    <Sun size={15} strokeWidth={1.65} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleEmergencyResetOrExit(false)}
                    title="Salir de Cámara AR"
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-[#B42318] bg-[#B42318] px-2.5 text-xs font-semibold text-white hover:opacity-90"
                  >
                    <LogOut size={14} strokeWidth={1.65} />
                    <span className="hidden sm:inline">Salir</span>
                  </button>
                </div>
              </div>

              {/* Clinómetro Topográfico Central en Vivo */}
              <div className="pointer-events-none flex flex-col items-center justify-center gap-2">
                <div className="relative flex h-24 w-24 items-center justify-center">
                  {/* Retícula de nivel topográfico */}
                  <div className="absolute h-px w-20 bg-white/80" />
                  <div className="absolute h-20 w-px bg-white/80" />
                  <div className="h-9 w-9 rounded-full border-2 border-[#3B8C57]" />
                  <div className="h-1.5 w-1.5 rounded-full bg-white" />
                </div>

                <div className={`pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-md px-3 py-1.5 font-data text-[11px] ${hudSurface}`}>
                  <span>
                    Pitch <strong>{telemetry.pitchDeg >= 0 ? '+' : ''}{telemetry.pitchDeg.toFixed(1)}°</strong>
                  </span>
                  <span className="opacity-40">|</span>
                  <span>
                    Pend. <strong>{Math.abs(liveSlopePct).toFixed(0)}%</strong>
                  </span>
                  <span className="opacity-40">|</span>
                  <span>
                    ΔY ({liveClinometerRefDistM.toFixed(0)}m){' '}
                    <strong>{liveDeltaYM >= 0 ? '+' : ''}{liveDeltaYM.toFixed(2)}m</strong>
                  </span>
                  <span className="opacity-40">|</span>
                  <span>h={cameraHeightMeters.toFixed(2)}m</span>
                </div>

                <button
                  type="button"
                  onClick={handleMeasureSlopeWithCamera}
                  className={`pointer-events-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition ${hudSurface}`}
                >
                  <Mountain size={14} strokeWidth={1.65} className="text-[#3B8C57]" />
                  <span>Medir pendiente con cámara</span>
                </button>
              </div>

              {/* Panel inferior plegable: Calibración de Campo (GPS vs Manual/N Esquinas) + Botón Candado */}
              <div className="pointer-events-auto mx-auto w-full max-w-xl space-y-2">
                {actionToast && (
                  <div className="rounded-md border border-[#3B8C57] bg-[#181B19]/95 px-3 py-1.5 text-center text-xs font-medium text-[#8CD3A4]">
                    {actionToast}
                  </div>
                )}

                {calError && (
                  <div className="flex items-center gap-2 rounded-md border border-[#DF564B] bg-[#2E1A19]/95 px-3 py-1.5 text-xs text-[#F28B82]">
                    <AlertTriangle size={14} strokeWidth={1.65} className="shrink-0" />
                    <span>{calError}</span>
                  </div>
                )}

                <div className={`overflow-hidden rounded-lg ${hudSurface}`}>
                  {/* Encabezado plegable + selector de 2 rutas */}
                  <div className="flex items-center justify-between gap-2 border-b border-current/15 px-3 py-2">
                    <div className="flex items-center gap-1 rounded-md border border-current/15 p-0.5 text-xs font-medium">
                      <button
                        type="button"
                        onClick={() => {
                          setSetupTab('gps');
                          setSetupDrawerCollapsed(false);
                        }}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 transition ${
                          setupTab === 'gps'
                            ? 'bg-[#1E5631] font-semibold text-white'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      >
                        <LocateFixed size={13} strokeWidth={1.65} />
                        <span>Ajuste PDR / GPS</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSetupTab('manual');
                          setSetupDrawerCollapsed(false);
                        }}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 transition ${
                          setupTab === 'manual'
                            ? 'bg-[#1E5631] font-semibold text-white'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      >
                        <Crosshair size={13} strokeWidth={1.65} />
                        <span>Manual / Esquinas (N)</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSetupDrawerCollapsed((v) => !v)}
                      aria-label="Plegar o expandir panel de calibración"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-current/15"
                    >
                      {setupDrawerCollapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                  </div>

                  {/* Contenido del panel según pestaña */}
                  {!setupDrawerCollapsed && (
                    <div className="max-h-[38dvh] space-y-2.5 overflow-y-auto p-3 text-xs">
                      {activeMode === 'aruco-optical' ? (
                        <div className="space-y-2.5">
                          <div
                            className={`rounded-md border px-2.5 py-2 text-[11px] font-medium ${
                              arucoOpticalState === 'optical-locked'
                                ? 'border-[#22c55e]/60 bg-[#14291d] text-[#86efac]'
                                : arucoOpticalState === 'gyro-hold'
                                  ? 'border-[#f59e0b]/60 bg-[#2b2113] text-[#fcd34d]'
                                  : 'border-current/20 bg-black/20'
                            }`}
                          >
                            {arucoOpticalState === 'optical-locked'
                              ? `6DoF Óptico · Anclado (${arucoActiveAnchorCode ?? 'P1 / P2'})${
                                  arucoBaselineAligned && arucoMeasuredP1P2M !== null
                                    ? ` · Línea P1→P2: ${arucoMeasuredP1P2M.toFixed(2)} m`
                                    : ''
                                }`
                              : arucoOpticalState === 'gyro-hold'
                                ? 'Anclaje mantenido (Giroscopio) · Apunta a P1 o P2 para re-sincronizar'
                                : 'Coloca la hoja P1 (ID 0) plana en el suelo con la flecha ↑ hacia P2 y apúntala con la cámara.'}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className={hudSubText}>Tamaño impreso (cm)</span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleChangeArucoMarkerSizeCm(
                                    clampArucoMarkerSizeCm(arucoMarkerSizeCm - 0.5),
                                  )
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded border border-current/20"
                              >
                                <Minus size={13} />
                              </button>
                              <span className="font-data w-14 text-center text-xs font-semibold">
                                {arucoMarkerSizeCm.toFixed(1)} cm
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleChangeArucoMarkerSizeCm(
                                    clampArucoMarkerSizeCm(arucoMarkerSizeCm + 0.5),
                                  )
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded border border-current/20"
                              >
                                <Plus size={13} />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5">
                            <button
                              type="button"
                              onClick={handleToggleMirror}
                              className={`flex min-h-[36px] items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-semibold ${
                                mirrorSide
                                  ? 'border-[#3B8C57] bg-[#1E5631] text-white'
                                  : 'border-current/20'
                              }`}
                            >
                              <FlipHorizontal2 size={13} />
                              <span>Invertir lado</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                arucoTrackerRef.current.reset();
                                setArucoOpticalState('searching');
                                setArucoActiveAnchorCode(null);
                                setArucoBaselineAligned(false);
                                setArucoMeasuredP1P2M(null);
                                flashToast('Escaneo óptico reiniciado. Apunta a P1 o P2.');
                              }}
                              className="flex min-h-[36px] items-center justify-center gap-1 rounded-md border border-current/20 px-2 text-[11px] font-semibold"
                            >
                              <RefreshCw size={13} />
                              <span>Re-escanear</span>
                            </button>

                            <button
                              type="button"
                              disabled={arucoPdfBusy}
                              onClick={() => void handleDownloadArucoPdf()}
                              className="flex min-h-[36px] items-center justify-center gap-1 rounded-md border border-[#3B8C57] bg-[#1A2B20] px-2 text-[11px] font-semibold text-[#8CD3A4]"
                            >
                              <Download size={13} />
                              <span>PDF P1/P2</span>
                            </button>
                          </div>
                        </div>
                      ) : setupTab === 'gps' ? (
                        <>
                          {/* 1. Punto inicial: Estoy parado en P1 / P2 / Poste específico */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className={`text-[10.5px] font-medium ${hudSubText}`}>
                                Estoy parado en:
                              </span>
                              <span className="font-data rounded border border-[#3B8C57]/50 bg-[#1A2B20] px-1.5 py-0.5 text-[10px] font-semibold text-[#8CD3A4]">
                                {standPointId}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {vertices.slice(0, 6).map((v) => (
                                <button
                                  key={v.id}
                                  type="button"
                                  onClick={() => handleSelectStandPoint(v.id)}
                                  className={`min-h-[34px] rounded-md border px-2.5 font-data text-[11px] font-semibold transition ${
                                    standPointId === v.id
                                      ? 'border-[#3B8C57] bg-[#1E5631] text-white'
                                      : 'border-current/20 hover:border-current/40'
                                  }`}
                                >
                                  {v.id}
                                </button>
                              ))}
                              {structure.posts.length > 0 && (
                                <select
                                  aria-label="Elegir poste específico"
                                  value={
                                    structure.posts.some((p) => p.id === standPointId)
                                      ? standPointId
                                      : ''
                                  }
                                  onChange={(e) => {
                                    if (e.target.value) handleSelectStandPoint(e.target.value);
                                  }}
                                  className={`font-data min-h-[34px] flex-1 rounded-md border border-current/25 px-2 text-[11px] font-semibold focus:outline-none ${
                                    highSunMode ? 'bg-white text-black' : 'bg-[#222623] text-[#ECEEEB]'
                                  }`}
                                >
                                  <option value="">Poste específico...</option>
                                  {structure.posts.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.id} ({p.role})
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>

                          {/* 2. Orientación Norte / P1→P2 (slider fino + botones ±1°/±5° + Espejo) */}
                          <div className="space-y-1.5 border-t border-current/15 pt-2">
                            <div className="flex items-center justify-between text-[10.5px]">
                              <span className={hudSubText}>Orientación Norte / P1→P2</span>
                              <span className="font-data font-semibold">
                                {sensorHeadingDeg >= 0 ? '+' : ''}
                                {sensorHeadingDeg}° (Rumbo {telemetry.headingDeg.toFixed(0)}°)
                              </span>
                            </div>
                            <input
                              type="range"
                              min={-180}
                              max={180}
                              step={1}
                              value={sensorHeadingDeg}
                              onChange={(e) => handleSetHeadingOffset(Number(e.target.value))}
                              aria-label="Ajuste fino de orientación Norte / P1→P2"
                              className="h-2 w-full cursor-pointer accent-[#3B8C57]"
                            />
                            <div className="grid grid-cols-5 gap-1">
                              <button
                                type="button"
                                onClick={() => handleFineRotate(-5)}
                                className="min-h-[32px] rounded border border-current/20 font-data text-[10.5px]"
                              >
                                -5°
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFineRotate(-1)}
                                className="min-h-[32px] rounded border border-current/20 font-data text-[10.5px]"
                              >
                                -1°
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFineRotate(1)}
                                className="min-h-[32px] rounded border border-current/20 font-data text-[10.5px]"
                              >
                                +1°
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFineRotate(5)}
                                className="min-h-[32px] rounded border border-current/20 font-data text-[10.5px]"
                              >
                                +5°
                              </button>
                              <button
                                type="button"
                                onClick={handleToggleMirror}
                                title="Invertir espejo lateral"
                                className={`flex min-h-[32px] items-center justify-center rounded border ${
                                  mirrorSide
                                    ? 'border-[#3B8C57] bg-[#1E5631] text-white'
                                    : 'border-current/20'
                                }`}
                              >
                                <FlipHorizontal2 size={14} />
                              </button>
                            </div>
                          </div>

                          {/* 3. Largo de paso PDR (0.45 - 1.00 m) y Altura de cámara (1.00 - 2.20 m) */}
                          <div className="grid grid-cols-1 gap-2 border-t border-current/15 pt-2 sm:grid-cols-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className={hudSubText}>Largo de paso</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleChangeStepLength(
                                      clampStepLengthMeters(stepLengthMeters - 0.05),
                                    )
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-current/20"
                                >
                                  <Minus size={13} />
                                </button>
                                <span className="font-data w-13 text-center text-xs font-semibold">
                                  {stepLengthMeters.toFixed(2)} m
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleChangeStepLength(
                                      clampStepLengthMeters(stepLengthMeters + 0.05),
                                    )
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-current/20"
                                >
                                  <Plus size={13} />
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className={hudSubText}>Altura cámara</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleChangeCameraHeight(
                                      clampCameraHeightMeters(cameraHeightMeters - 0.05),
                                    )
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-current/20"
                                >
                                  <Minus size={13} />
                                </button>
                                <span className="font-data w-13 text-center text-xs font-semibold">
                                  {cameraHeightMeters.toFixed(2)} m
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleChangeCameraHeight(
                                      clampCameraHeightMeters(cameraHeightMeters + 0.05),
                                    )
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-current/20"
                                >
                                  <Plus size={13} />
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* 4. GPS 1 vez (congela posición) + Switch secundario "Seguir GPS en vivo" APAGADO por defecto */}
                          <div className="space-y-2 border-t border-current/15 pt-2">
                            {lastGpsAnchor && lastGpsAnchor.warnings.length > 0 && (
                              <div className="space-y-1 rounded-md border border-[#C97643] bg-[#2A1F18]/90 px-2.5 py-1.5 text-[11px] text-[#E2A278]">
                                {lastGpsAnchor.warnings.map((w, i) => (
                                  <p key={i} className="flex items-start gap-1.5">
                                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                                    <span>{w}</span>
                                  </p>
                                ))}
                              </div>
                            )}

                            <button
                              type="button"
                              disabled={gpsSamplingProgress !== null}
                              onClick={() => void handleAutoLocateByGps()}
                              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-md bg-[#1D5B8C] px-3 py-2 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-60"
                            >
                              {gpsSamplingProgress !== null ? (
                                <>
                                  <RefreshCw size={15} className="animate-spin" />
                                  <span className="font-data">
                                    Promediando GPS ({gpsSamplingProgress}/5)...
                                  </span>
                                </>
                              ) : (
                                <>
                                  <LocateFixed size={15} strokeWidth={1.65} />
                                  <span>Ubicar 1 vez por GPS</span>
                                  {liveGpsAccuracyM !== null && (
                                    <span className="font-data rounded bg-black/25 px-1.5 py-0.5 text-[10px]">
                                      ±{liveGpsAccuracyM.toFixed(1)}m
                                    </span>
                                  )}
                                </>
                              )}
                            </button>

                            <div className="flex items-center justify-between gap-2 rounded-md border border-current/15 px-2.5 py-1.5">
                              <div>
                                <p className="text-[11px] font-medium">Seguir GPS en vivo</p>
                                <p className={`text-[10px] ${hudSubText}`}>
                                  {gpsAutoFollow
                                    ? 'Activo (puede causar saltos de ±5 m)'
                                    : 'Congelado (recomendado para caminar por pasos)'}
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={gpsAutoFollow}
                                onClick={() => setGpsAutoFollow((v) => !v)}
                                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
                                  gpsAutoFollow
                                    ? 'border-[#3B8C57] bg-[#1E5631]'
                                    : 'border-current/25 bg-black/30'
                                }`}
                              >
                                <span
                                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                                    gpsAutoFollow ? 'translate-x-5' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                            </div>

                            {/* Ajuste fino N/S/E/O (±0.5 m) */}
                            <div className="grid grid-cols-4 gap-1">
                              <button
                                type="button"
                                onClick={() => handleFineNudge(0, -0.5)}
                                className="flex min-h-[32px] items-center justify-center rounded border border-current/20 font-data text-[10.5px]"
                              >
                                <ArrowUp size={12} /> N 0.5m
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFineNudge(0, 0.5)}
                                className="flex min-h-[32px] items-center justify-center rounded border border-current/20 font-data text-[10.5px]"
                              >
                                <ArrowDown size={12} /> S 0.5m
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFineNudge(-0.5, 0)}
                                className="flex min-h-[32px] items-center justify-center rounded border border-current/20 font-data text-[10.5px]"
                              >
                                <ArrowLeft size={12} /> O 0.5m
                              </button>
                              <button
                                type="button"
                                onClick={() => handleFineNudge(0.5, 0)}
                                className="flex min-h-[32px] items-center justify-center rounded border border-current/20 font-data text-[10.5px]"
                              >
                                <ArrowRight size={12} /> E 0.5m
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          {/* Sub-selector: Ajustar lote actual (P1→P2) vs Medir lote nuevo (N esquinas) */}
                          <div className="grid grid-cols-2 gap-1 rounded-md border border-current/15 p-0.5 text-[11px] font-medium">
                            <button
                              type="button"
                              onClick={() => setManualSubMode('align-current')}
                              className={`rounded px-2 py-1.5 transition ${
                                manualSubMode === 'align-current'
                                  ? 'bg-white/15 font-semibold'
                                  : 'opacity-70 hover:opacity-100'
                              }`}
                            >
                              Ajustar lote actual (P1→P2)
                            </button>
                            <button
                              type="button"
                              onClick={() => setManualSubMode('capture-corners')}
                              className={`rounded px-2 py-1.5 transition ${
                                manualSubMode === 'capture-corners'
                                  ? 'bg-white/15 font-semibold'
                                  : 'opacity-70 hover:opacity-100'
                              }`}
                            >
                              Medir lote nuevo / N esquinas
                            </button>
                          </div>

                          {manualSubMode === 'align-current' ? (
                            <div className="space-y-2">
                              {activeMode === 'camera-sensors' ? (
                                <>
                                  <p className={`text-[11px] ${hudSubText}`}>
                                    Párate en una esquina conocida y ajusta el rumbo hacia el siguiente vértice:
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {vertices.map((v) => (
                                      <button
                                        key={v.id}
                                        type="button"
                                        onClick={() => handleSelectStandPoint(v.id)}
                                        className={`min-h-[36px] rounded-md border px-2.5 font-data text-xs font-semibold ${
                                          standPointId === v.id
                                            ? 'border-[#3B8C57] bg-[#1E5631] text-white'
                                            : 'border-current/20'
                                        }`}
                                      >
                                        Estoy en {v.id}
                                      </button>
                                    ))}
                                  </div>
                                </>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {step === 'p1' && (
                                    <button
                                      type="button"
                                      onClick={handleFixP1}
                                      className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-md bg-[#1E5631] px-3 text-xs font-semibold text-white"
                                    >
                                      <MapPin size={15} />
                                      <span>1. Fijar Origen P1</span>
                                    </button>
                                  )}
                                  {step === 'p2' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={handleFixP2}
                                        className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-md bg-[#1E5631] px-3 text-xs font-semibold text-white"
                                      >
                                        <Compass size={15} />
                                        <span>2. Fijar Dirección P2</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setStep('p1');
                                          setPendingP1(null);
                                        }}
                                        className="min-h-[42px] rounded-md border border-current/20 px-3 text-xs"
                                      >
                                        Repetir P1
                                      </button>
                                    </>
                                  )}
                                  {step === 'active' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setStep('p1');
                                        setPendingP1(null);
                                        setAnchor(null);
                                      }}
                                      className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-md border border-current/20 px-3 text-xs font-medium"
                                    >
                                      <RefreshCw size={14} />
                                      <span>Recalibrar P1 → P2</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={handleToggleMirror}
                                    className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-current/20 px-3 text-xs"
                                  >
                                    <FlipHorizontal2 size={14} />
                                    <span>Espejo</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {/* Selector de cantidad de esquinas (3..8 o Libre) */}
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className={`text-[11px] ${hudSubText}`}>Esquinas:</span>
                                <div className="flex flex-wrap gap-1">
                                  {([3, 4, 5, 6, 7, 8, 'free'] as CornerCountOption[]).map((opt) => (
                                    <button
                                      key={String(opt)}
                                      type="button"
                                      onClick={() => setTargetCornerCount(opt)}
                                      className={`font-data min-h-[30px] rounded border px-2 text-[11px] font-semibold ${
                                        targetCornerCount === opt
                                          ? 'border-[#3B8C57] bg-[#1E5631] text-white'
                                          : 'border-current/20'
                                      }`}
                                    >
                                      {opt === 'free' ? 'Libre' : opt}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {/* Lista de progreso P1 · P2 · P3 · P4... */}
                              <div className="flex flex-wrap gap-1">
                                {Array.from({ length: cornerSlots }, (_, idx) => {
                                  const captured = capturedCorners[idx];
                                  return (
                                    <span
                                      key={`slot-${idx}`}
                                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-data text-[10.5px] ${
                                        captured
                                          ? 'border-[#3B8C57] bg-[#1A2B20] font-semibold text-[#8CD3A4]'
                                          : idx === capturedCorners.length
                                            ? 'border-current/50 font-semibold'
                                            : 'border-current/15 opacity-55'
                                      }`}
                                    >
                                      {captured && <CheckCircle2 size={11} />}
                                      <span>P{idx + 1}</span>
                                      {captured && (
                                        <span className="opacity-80">
                                          {captured.deltaY >= 0 ? '+' : ''}
                                          {captured.deltaY.toFixed(1)}m
                                        </span>
                                      )}
                                    </span>
                                  );
                                })}
                              </div>

                              {/* Método de captura: GPS+Clinómetro vs Cinta+Rumbo+Clinómetro */}
                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setCornerCaptureMethod('gps-clinometer')}
                                  className={`flex min-h-[36px] items-center justify-center gap-1 rounded border px-2 text-[11px] font-medium ${
                                    cornerCaptureMethod === 'gps-clinometer'
                                      ? 'border-[#4A90C2] bg-[#162430] text-[#8EC0E6]'
                                      : 'border-current/20 opacity-75'
                                  }`}
                                >
                                  <LocateFixed size={13} />
                                  <span>Cámara + GPS</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCornerCaptureMethod('tape-clinometer')}
                                  className={`flex min-h-[36px] items-center justify-center gap-1 rounded border px-2 text-[11px] font-medium ${
                                    cornerCaptureMethod === 'tape-clinometer'
                                      ? 'border-[#C97643] bg-[#2A1F18] text-[#E2A278]'
                                      : 'border-current/20 opacity-75'
                                  }`}
                                >
                                  <Ruler size={13} />
                                  <span>Cinta + Rumbo</span>
                                </button>
                              </div>

                              {cornerCaptureMethod === 'tape-clinometer' && (
                                <div className="flex items-center justify-between gap-2 rounded-md border border-current/15 px-2.5 py-1.5">
                                  <span className={`text-[11px] ${hudSubText}`}>
                                    Distancia medida a P{capturedCorners.length + 1} (m):
                                  </span>
                                  <input
                                    type="number"
                                    min={0.5}
                                    step={0.1}
                                    value={tapeDistanceM}
                                    onChange={(e) => setTapeDistanceM(e.target.value)}
                                    className="font-data w-20 rounded border border-current/25 bg-transparent px-2 py-1 text-right text-xs font-semibold focus:outline-none"
                                  />
                                </div>
                              )}

                              {/* Botones Capturar Esquina + Deshacer + Aplicar Polígono */}
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={
                                    isCapturingCorner ||
                                    (targetCornerCount !== 'free' &&
                                      capturedCorners.length >= targetCornerCount)
                                  }
                                  onClick={() => void handleCaptureCorner()}
                                  className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-md bg-[#1D5B8C] px-3 text-xs font-semibold text-white transition hover:opacity-95 disabled:opacity-45"
                                >
                                  <MapPin size={15} strokeWidth={1.65} />
                                  <span>
                                    {isCapturingCorner
                                      ? 'Capturando...'
                                      : `Capturar Esquina P${capturedCorners.length + 1}`}
                                  </span>
                                </button>

                                {capturedCorners.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={handleUndoCorner}
                                    title="Deshacer última esquina"
                                    className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-current/20 px-3 text-xs font-medium"
                                  >
                                    <Undo2 size={14} />
                                    <span className="hidden sm:inline">Deshacer</span>
                                  </button>
                                )}
                              </div>

                              {canApplyCorners && (
                                <button
                                  type="button"
                                  onClick={handleApplyCapturedPolygonToProject}
                                  className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-md border border-[#3B8C57] bg-[#1A2B20] px-3 text-xs font-semibold text-[#8CD3A4] transition hover:bg-[#1E5631] hover:text-white"
                                >
                                  <CheckCircle2 size={15} strokeWidth={1.65} />
                                  <span>Aplicar polígono y relieve al proyecto</span>
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* Botón destacado de transición a Modo Caminar (Candado) */}
                  <div className="border-t border-current/15 p-2.5">
                    <button
                      type="button"
                      onClick={() => void handleLockAndWalk()}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-md bg-[#1E5631] px-4 text-xs font-semibold text-white transition hover:bg-[#164225]"
                    >
                      <Lock size={15} strokeWidth={1.8} />
                      <span>Bloquear Diseño y Pasar a Caminar 🔒</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* =============================================================== */}
          {/* ESTADO B — MODO CAMINAR 🔒 (PDR — CERO SLIDERS EN PANTALLA)      */}
          {/* =============================================================== */}
          {arUiMode === 'walk' && (
            <>
              {/* PASTILLA SUPERIOR COMPACTA: objetivo más cercano, pasos y candado 🔓 Ajustar */}
              <div className="flex items-start justify-between gap-2">
                <div className={`pointer-events-auto flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-3 py-2 ${hudSurface}`}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    {nearest ? (
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#3B8C57] bg-[#1A2B20] text-[#8CD3A4]"
                        title="Dirección hacia el siguiente punto"
                      >
                        <Navigation
                          size={18}
                          strokeWidth={1.8}
                          style={{
                            transform: `rotate(${nearest.turnAngleDeg.toFixed(0)}deg)`,
                          }}
                        />
                      </div>
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#3B8C57] bg-[#1A2B20] text-[#8CD3A4]">
                        <CheckCircle2 size={18} strokeWidth={1.8} />
                      </div>
                    )}

                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold">
                        {nearest
                          ? `${nearest.target.id} · ${formatArDistance(nearest.distMeters)} ${
                              nearest.directionLabel === 'Adelante'
                                ? '↑'
                                : nearest.directionLabel === 'Derecha'
                                  ? '↗'
                                  : nearest.directionLabel === 'Izquierda'
                                    ? '↖'
                                    : '↓'
                            }`
                          : 'Replanteo completado'}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-data text-[11px]">
                        {activeMode === 'aruco-optical' ? (
                          <span
                            className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-px text-[10.5px] font-semibold ${
                              arucoOpticalState === 'optical-locked'
                                ? 'border-[#22c55e]/60 bg-[#14291d] text-[#86efac]'
                                : 'border-[#f59e0b]/60 bg-[#2b2113] text-[#fcd34d]'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                arucoOpticalState === 'optical-locked'
                                  ? 'bg-[#22c55e]'
                                  : 'bg-[#f59e0b]'
                              }`}
                            />
                            <span>
                              {arucoOpticalState === 'optical-locked'
                                ? `6DoF Óptico · Anclado (${arucoActiveAnchorCode ?? 'P1 / P2'})`
                                : 'Anclaje mantenido (Giroscopio) · Apunta a P1 o P2 para re-sincronizar'}
                            </span>
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 font-semibold text-[#8CD3A4]">
                              <Footprints size={12} strokeWidth={1.75} />
                              <span>{pdrStepsCount} pasos</span>
                              {pdrDistanceM > 0 && (
                                <span className="opacity-75">({pdrDistanceM.toFixed(1)} m)</span>
                              )}
                            </span>
                            {activeMode === 'camera-sensors' && (
                              <span
                                className={`rounded border border-current/15 px-1.5 py-px text-[10px] font-semibold ${hudSubText}`}
                                title={`Posición 3D: X ${pdrPos.x.toFixed(2)} m · Z ${pdrPos.z.toFixed(2)} m`}
                              >
                                Δ: {pdrDisplacementM.toFixed(1)} m
                              </span>
                            )}
                          </>
                        )}
                        <span className={hudSubText}>
                          {progressSummary.done}/{progressSummary.total}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Candado de desbloqueo con confirmación */}
                  <button
                    type="button"
                    onClick={handleRequestUnlock}
                    title="Toca dos veces para volver a Modo Ajuste"
                    className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-md border px-2.5 text-[11px] font-semibold transition ${
                      unlockArmed
                        ? 'border-[#C97643] bg-[#2A1F18] text-[#E2A278]'
                        : 'border-current/20'
                    }`}
                  >
                    <Unlock size={13} strokeWidth={1.75} />
                    <span>{unlockArmed ? 'Confirmar' : 'Ajustar'}</span>
                  </button>
                </div>
              </div>

              {/* Tira lateral mínima (3 íconos pequeños a la derecha, sin sliders) */}
              <div className="flex items-center justify-end">
                <div className={`pointer-events-auto flex flex-col gap-1.5 rounded-lg p-1.5 ${hudSurface}`}>
                  <button
                    type="button"
                    onClick={handleCycleFilter}
                    title={`Filtro: ${filter === 'all' ? 'Todo' : filter === 'posts' ? 'Solo postes' : 'Solo plantas'}`}
                    className="flex h-9 w-9 flex-col items-center justify-center rounded-md border border-current/15 text-[9px] font-semibold"
                  >
                    <Layers size={15} strokeWidth={1.65} />
                    <span className="leading-none">
                      {filter === 'all' ? 'Todo' : filter === 'posts' ? 'Post' : 'Plan'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowGhostStructure((v) => !v)}
                    title="Mostrar/ocultar postes 3D"
                    className={`flex h-9 w-9 items-center justify-center rounded-md border ${
                      showGhostStructure
                        ? 'border-[#3B8C57] bg-[#1A2B20] text-[#8CD3A4]'
                        : 'border-current/15 opacity-70'
                    }`}
                  >
                    <Construction size={16} strokeWidth={1.65} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setHighSunMode((v) => !v)}
                    title="Modo Sol Fuerte (alto contraste)"
                    className={`flex h-9 w-9 items-center justify-center rounded-md border ${
                      highSunMode
                        ? 'border-black bg-black text-white'
                        : 'border-current/15 opacity-70'
                    }`}
                  >
                    <Sun size={16} strokeWidth={1.65} />
                  </button>
                </div>
              </div>

              {/* BARRA INFERIOR ERGONÓMICA: 3 CONTROLES + SELECTOR 1-TOQUE DE RE-ANCLAJE */}
              <div className="pointer-events-auto mx-auto w-full max-w-xl space-y-2">
                {actionToast && (
                  <div className="rounded-md border border-[#3B8C57] bg-[#181B19]/95 px-3 py-1.5 text-center text-xs font-medium text-[#8CD3A4]">
                    {actionToast}
                  </div>
                )}

                {/* Selector rápido de 1 toque para "Estoy aquí (Re-anclar)" */}
                {reanchorSheetOpen && (
                  <div className={`space-y-2 rounded-lg p-3 shadow-lg ${hudSurface}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">
                        Re-anclar posición exacta (error → 0 cm)
                      </span>
                      <button
                        type="button"
                        onClick={() => setReanchorSheetOpen(false)}
                        aria-label="Cerrar selector de re-anclaje"
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-current/20"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    {nearestReanchorOption && (
                      <button
                        type="button"
                        onClick={() => handleReanchorAtOption(nearestReanchorOption.option)}
                        className="flex min-h-[42px] w-full items-center justify-between gap-2 rounded-md border border-[#3B8C57] bg-[#1A2B20] px-3 text-xs font-semibold text-[#8CD3A4]"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin size={14} />
                          <span>Sugerido: Estoy en {nearestReanchorOption.option.id}</span>
                        </span>
                        <span className="font-data text-[10.5px]">
                          a {formatArDistance(nearestReanchorOption.distM)}
                        </span>
                      </button>
                    )}

                    <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pt-0.5">
                      {reanchorOptions.map((opt) => (
                        <button
                          key={`reanchor-${opt.kind}-${opt.id}`}
                          type="button"
                          onClick={() => handleReanchorAtOption(opt)}
                          className={`min-h-[34px] rounded-md border px-2.5 font-data text-[11px] font-semibold transition ${
                            nearestReanchorOption?.option.id === opt.id
                              ? 'border-[#3B8C57] bg-[#1E5631] text-white'
                              : 'border-current/20 hover:border-current/45'
                          }`}
                        >
                          {opt.id}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Controles de paso solo en Simulador de escritorio */}
                {activeMode === 'simulator' && (
                  <div className="flex justify-center gap-1.5">
                    <button
                      type="button"
                      onPointerDown={() => engineRef.current?.setSimulatorPadInput(1, 0)}
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className={`rounded-md px-3 py-1.5 text-xs ${hudSurface}`}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      onPointerDown={() => engineRef.current?.setSimulatorPadInput(-1, 0)}
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className={`rounded-md px-3 py-1.5 text-xs ${hudSurface}`}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      onPointerDown={() => engineRef.current?.setSimulatorPadInput(0, -1)}
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className={`rounded-md px-3 py-1.5 text-xs ${hudSurface}`}
                    >
                      <ArrowLeft size={14} />
                    </button>
                    <button
                      type="button"
                      onPointerDown={() => engineRef.current?.setSimulatorPadInput(0, 1)}
                      onPointerUp={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      onPointerLeave={() => engineRef.current?.setSimulatorPadInput(0, 0)}
                      className={`rounded-md px-3 py-1.5 text-xs ${hudSurface}`}
                    >
                      <ArrowRight size={14} />
                    </button>
                  </div>
                )}

                {/* CONTROLES ERGONÓMICOS EN MODO CAMINAR */}
                {activeMode === 'aruco-optical' ? (
                  <div className="grid grid-cols-[1fr_1.2fr] gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        arucoTrackerRef.current.reset({ keepBaselineAlignment: true });
                        setArucoOpticalState('searching');
                        setArucoActiveAnchorCode(null);
                        flashToast('Apunta a la hoja P1 o P2 para re-sincronizar ópticamente.');
                      }}
                      className={`flex min-h-[52px] items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${hudSurface}`}
                    >
                      <QrCode size={15} strokeWidth={1.75} className="shrink-0 text-[#8CD3A4]" />
                      <span className="truncate">Re-sincronizar P1 / P2</span>
                    </button>

                    <button
                      type="button"
                      disabled={!nearest}
                      onClick={handleMarkNearestDone}
                      className="flex min-h-[52px] items-center justify-center gap-1.5 rounded-lg border border-[#1E5631] bg-[#1E5631] px-3 text-xs font-semibold text-white transition hover:bg-[#164225] disabled:opacity-45"
                    >
                      <Check size={17} strokeWidth={2} className="shrink-0" />
                      <span>Marcar Listo</span>
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-[1.2fr_0.85fr_1.15fr] gap-2">
                    <button
                      type="button"
                      onClick={() => setReanchorSheetOpen((v) => !v)}
                      className={`flex min-h-[52px] items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition ${
                        reanchorSheetOpen
                          ? 'border border-[#3B8C57] bg-[#1A2B20] text-[#8CD3A4]'
                          : hudSurface
                      }`}
                    >
                      <MapPin size={15} strokeWidth={1.75} className="shrink-0" />
                      <span className="truncate">Estoy aquí (Re-anclar)</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleManualStepForward}
                      title={`Avanzar manualmente ${stepLengthMeters.toFixed(2)} m en el rumbo actual`}
                      className={`flex min-h-[52px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${hudSurface}`}
                    >
                      <Footprints size={15} strokeWidth={1.75} className="shrink-0 text-[#8CD3A4]" />
                      <span>+1 Paso</span>
                    </button>

                    <button
                      type="button"
                      disabled={!nearest}
                      onClick={handleMarkNearestDone}
                      className="flex min-h-[52px] items-center justify-center gap-1.5 rounded-lg border border-[#1E5631] bg-[#1E5631] px-2.5 text-xs font-semibold text-white transition hover:bg-[#164225] disabled:opacity-45"
                    >
                      <Check size={17} strokeWidth={2} className="shrink-0" />
                      <span>Marcar Listo</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

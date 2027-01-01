import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleDot, Construction, Droplets, Grid, MapPin, Sprout } from 'lucide-react';
import {
  ApiKeysModal,
  ClimateHeaderPill,
  ControlSidebar,
  CoverageRadarWidget,
  DefineTerrainModal,
  EngineeringHeaderPill,
  FinanceHeaderPill,
  GrowthFinanceModal,
  HeaderBar,
  HydrologyClimateModal,
  IrrigationEngineeringModal,
  MobileBottomNav,
  PlotCanvas2D,
  PlotManagerModal,
  SatelliteMap2D,
  StakingAndBomView,
  TrellisScene3D,
  WaterLayersToolbar,
  type ActiveMapBaseChoice,
  type EngineeringExportHandlers,
  type EngineeringModalTab,
  type GrowthFinanceModalTab,
  type LocalImportUiState,
  type SidebarTab,
  type SnapStepM,
  type ViewMode,
} from './components';
import {
  DEFAULT_SATELLITE_ALIGNMENT,
  DEFAULT_SLOPE_CONFIG,
  DEFAULT_SOLAR_CONFIG,
  DEFAULT_WATER_LAYERS,
  EMPTY_FIELD_CALIBRATION,
  OpenTopoFetchError,
  SOTARA_DEFAULT_VERTICES,
  SOTARA_PLOT_METADATA,
  adjustEdgeLength,
  analyzeHydrologyFlow,
  assessRowErosionRisk,
  buildActiveHydroElevationGrid,
  buildClimateZoneKey,
  buildDemGridFromLocalGeoTiff,
  buildDemGridFromLocalLidar,
  buildFieldControlPoints,
  buildRadarZoneKey,
  clearActiveLocalGeoTiff,
  clearActiveLocalLidar,
  computeBoundingBox,
  computeFieldCalibrationStats,
  computePolygonMetrics,
  computeSolarPosition,
  createLocalFrame,
  evaluatePlotCropSuitability,
  evaluateRowContourAlignment,
  fetchDemGridForPlot,
  fetchOpenMeteoClimateForLocation,
  generateContours,
  generateSampleLidarXyzForPlot,
  getActiveLocalLidarData,
  gpsToLocal,
  isOnDemandElevationSource,
  isSatelliteElevationSource,
  isSmallPlotForDem,
  loadLocalLidarFile,
  localToGps,
  polygonArea,
  reconstructQuadFromSidesAndDiagonal,
  resolveElevationSourceId,
  resmoothDemGrid,
  scanCoverageRadar,
  serializePolygonToKml,
  type ClimateAnalysisData,
  type ElevationSourceId,
  type FieldLevelPoint,
  type GeoBbox,
  type GpsCoord,
  type GpsVertexSeed,
  type LidarCrsMode,
  type LocalFrame,
  type MapBaseLayerId,
  type ObstacleKind,
  type OpenTopoDatasetType,
  type PlotVertex,
  type Point2D,
  type RadarScanReport,
  type SatelliteAlignmentOffset,
  type SatelliteImageryId,
  type SolarConfig,
  type TerrainObstacle,
  type TerrainSlopeConfig,
  type TriangulationInput,
  type WaterLayerVisibility,
} from './geo';
import {
  DEFAULT_PLANTING_CONFIG,
  type CropProfile,
  type PlantOverrideMap,
  type PlantingConfig,
} from './layout';
import {
  DEFAULT_ENGINEERING_CONFIG,
  DEFAULT_STRUCTURE_CONFIG,
  DEFAULT_UNIT_PRICES_COP,
  DEFAULT_UNIT_PRICES_USD,
  computeBillOfMaterials,
  computeProjectBudget,
  computeStakingTable,
  computeStructuralEngineering,
  generateStakingCsv,
  type StructuralEngineeringConfig,
  type StructureConfig,
} from './structure';
import {
  DEFAULT_IRRIGATION_CONFIG,
  DEFAULT_IRRIGATION_PRICES_COP,
  DEFAULT_IRRIGATION_PRICES_USD,
  appendIrrigationAndCuttingToCsv,
  computeIrrigationBudget,
  computeIrrigationDesign,
  getRecommendedCropIrrigationPreset,
  type IrrigationConfig,
} from './irrigation';
import {
  auditCanopyClosureAtMonth,
  buildIcsCalendar,
  evaluateCropGrowthAtMonth,
  generateAgronomicCalendar,
  getDefaultPlantingDateIso,
  resolveGrowthCropId,
} from './agronomy';
import {
  computeCashFlowProjection,
  createDefaultCashFlowConfig,
  type CashFlowConfig,
} from './economics';
import {
  downloadDxfFile,
  downloadGeoJsonFile,
  slugifyFilename,
  type EngineeringProjectSnapshot,
} from './export';
import { initNativeAppShell, saveOrShareFile } from './mobile';

const ArFieldView = lazy(() =>
  import('./components/ArFieldView').then((m) => ({ default: m.ArFieldView })),
);
import {
  buildPlotProgressFingerprint,
  loadFieldProgress,
  saveFieldProgress,
  updateFieldWorkEntry,
  type FieldProgressMap,
  type FieldWorkStatus,
} from './ar';
import { useAgroComputeWorker } from './workers/useAgroComputeWorker';
import { useI18n } from './i18n';
import {
  buildSeedProjects,
  deleteProject,
  getLastActiveProjectId,
  listProjects,
  saveProject,
  setLastActiveProjectId,
  type ProjectStateSnapshot,
  type StoredProject,
} from './storage/projectDb';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface SavedProjectConfig {
  schemaVersion: number;
  project: string;
  exportedAt: string;
  state: {
    plotName?: string;
    isSotaraExample?: boolean;
    vertexSeeds?: GpsVertexSeed[];
    frame: LocalFrame;
    baseLocalPoints: Point2D[];
    p4SouthOffsetM: number;
    plantingConfig: PlantingConfig;
    plantOverrides: PlantOverrideMap;
    structureConfig: StructureConfig;
    slopeConfig?: TerrainSlopeConfig;
    obstacles?: TerrainObstacle[];
    solarConfig?: SolarConfig;
    isTapeCalibrated?: boolean;
    satAlignment?: SatelliteAlignmentOffset;
    fieldProgress?: FieldProgressMap;
    irrigationConfig?: IrrigationConfig;
    engineeringConfig?: StructuralEngineeringConfig;
    cashFlowConfig?: CashFlowConfig;
    plantingDateIso?: string;
  };
}

function createInitialGeoState(): {
  plotName: string;
  isSotaraExample: boolean;
  vertexSeeds: GpsVertexSeed[];
  frame: LocalFrame;
  baseLocalPoints: Point2D[];
  p4SouthOffsetM: number;
} {
  const vertexSeeds: GpsVertexSeed[] = SOTARA_DEFAULT_VERTICES.map((v) => ({
    ...v,
    gps: { ...v.gps },
  }));
  const frame = createLocalFrame(vertexSeeds[0].gps, vertexSeeds[1].gps);
  const baseLocalPoints = vertexSeeds.map((v) => gpsToLocal(v.gps, frame));
  return {
    plotName: SOTARA_PLOT_METADATA.name,
    isSotaraExample: true,
    vertexSeeds,
    frame,
    baseLocalPoints,
    p4SouthOffsetM: SOTARA_PLOT_METADATA.defaultP4SouthOffsetM,
  };
}

function createObstacleRecord(
  kind: ObstacleKind,
  pos: Point2D,
  existingCount: number,
): TerrainObstacle {
  const seq = existingCount + 1;
  if (kind === 'tree') {
    return {
      id: `ARB-${seq}`,
      kind,
      label: 'Árbol existente',
      pos,
      radiusM: 1.8,
      heightM: 5.2,
    };
  }
  if (kind === 'rock') {
    return {
      id: `PIE-${seq}`,
      kind,
      label: 'Piedra',
      pos,
      radiusM: 1.0,
      heightM: 0.7,
    };
  }
  return {
    id: `HUM-${seq}`,
    kind,
    label: 'Zona húmeda',
    pos,
    radiusM: 1.5,
    heightM: 0.05,
  };
}

export function App() {
  const { t, lang } = useI18n();
  const initial = useMemo(() => createInitialGeoState(), []);

  // Estado geográfico universal de N vértices (3 a 100+ puntos)
  const [plotName, setPlotName] = useState<string>(initial.plotName);
  const [isSotaraExample, setIsSotaraExample] = useState<boolean>(initial.isSotaraExample);
  const [vertexSeeds, setVertexSeeds] = useState<GpsVertexSeed[]>(initial.vertexSeeds);
  const [frame, setFrame] = useState<LocalFrame>(initial.frame);
  const [baseLocalPoints, setBaseLocalPoints] = useState<Point2D[]>(initial.baseLocalPoints);
  const [p4SouthOffsetM, setP4SouthOffsetM] = useState<number>(initial.p4SouthOffsetM);
  const [selectedVertexIndex, setSelectedVertexIndex] = useState<number | null>(null);
  const [isTapeCalibrated, setIsTapeCalibrated] = useState(false);
  const [isDefineTerrainOpen, setIsDefineTerrainOpen] = useState(false);

  // Gestor de Lotes Offline (IndexedDB / localStorage) + Auto-guardado + Estado de red + PWA Install
  const [storedPlots, setStoredPlots] = useState<StoredProject[]>([]);
  const [activePlotId, setActivePlotId] = useState<string | null>(null);
  const [isPlotManagerOpen, setIsPlotManagerOpen] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const hasHydratedDbRef = useRef(false);
  const svg2dGetterRef = useRef<(() => SVGSVGElement | null) | null>(null);
  const scene3dCaptureRef = useRef<(() => string | null) | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(
    null,
  );

  // Estado de distribución agronómica y catálogo de cultivos
  const [plantingConfig, setPlantingConfig] = useState<PlantingConfig>(DEFAULT_PLANTING_CONFIG);
  const [customCrops, setCustomCrops] = useState<CropProfile[]>([]);
  const [plantOverrides, setPlantOverrides] = useState<PlantOverrideMap>({});
  const [selectedPlantKey, setSelectedPlantKey] = useState<string | null>(null);

  // Estado estructural (Paso 3)
  const [structureConfig, setStructureConfig] = useState<StructureConfig>(DEFAULT_STRUCTURE_CONFIG);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);

  // Realismo de terreno: pendiente, motor DEM multi-fuente, obstáculos y simulador solar
  const [slopeConfig, setSlopeConfig] = useState<TerrainSlopeConfig>(DEFAULT_SLOPE_CONFIG);
  const [demLoading, setDemLoading] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);
  const [demDownloadFallbackUrl, setDemDownloadFallbackUrl] = useState<string | null>(null);
  const [isApiKeysOpen, setIsApiKeysOpen] = useState(false);
  const [apiKeyVersion, setApiKeyVersion] = useState(0);
  const [openTopoQuotaVersion, setOpenTopoQuotaVersion] = useState(0);
  const [localImport, setLocalImport] = useState<LocalImportUiState | null>(null);
  const [localImportProgress, setLocalImportProgress] = useState<{
    pct: number;
    stage: string;
  } | null>(null);
  const localGeoTiffFileRef = useRef<File | null>(null);
  const demAbortRef = useRef<AbortController | null>(null);
  const lastFetchedDemKeyRef = useRef<string | null>(null);
  const demSmoothingRef = useRef<number>(slopeConfig.demSmoothing ?? 0);
  demSmoothingRef.current = slopeConfig.demSmoothing ?? 0;
  const [obstacles, setObstacles] = useState<TerrainObstacle[]>([]);
  const [placingObstacleKind, setPlacingObstacleKind] = useState<ObstacleKind | null>(null);
  const [solarConfig, setSolarConfig] = useState<SolarConfig>(DEFAULT_SOLAR_CONFIG);
  const [isSunPlaying, setIsSunPlaying] = useState(false);

  // Navegación, modo 2D (Mapa Satelital por defecto con conexión / Plano CAD offline) y drawer móvil
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('realism');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? '2d' : 'split',
  );
  const [mode2D, setMode2D] = useState<'cad' | 'satellite'>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine ? 'cad' : 'satellite',
  );
  const [activeMapBaseLayerId, setActiveMapBaseLayerId] = useState<MapBaseLayerId>('esri-hd');
  const [mapInvalidateNonce, setMapInvalidateNonce] = useState(0);
  const [satAlignment, setSatAlignment] = useState<SatelliteAlignmentOffset>(
    DEFAULT_SATELLITE_ALIGNMENT,
  );
  const [activeSatelliteId, setActiveSatelliteId] = useState<SatelliteImageryId>('esri-hd');
  const [radarReport, setRadarReport] = useState<RadarScanReport | null>(null);
  const [radarScanning, setRadarScanning] = useState(false);
  const radarAbortRef = useRef<AbortController | null>(null);

  // Bloque 6: Hidrología, Curvas de Nivel, Clima Histórico y Aptitud Agronómica
  const [waterLayers, setWaterLayers] = useState<WaterLayerVisibility>(DEFAULT_WATER_LAYERS);
  const [climateData, setClimateData] = useState<ClimateAnalysisData | null>(null);
  const [climateLoading, setClimateLoading] = useState(false);
  const [isHydrologyClimateOpen, setIsHydrologyClimateOpen] = useState(false);
  const climateAbortRef = useRef<AbortController | null>(null);

  // Bloque 7: Diseñador de Riego por Goteo + Ingeniería Estructural Avanzada y Corte de Madera
  const [irrigationConfig, setIrrigationConfig] = useState<IrrigationConfig>(
    DEFAULT_IRRIGATION_CONFIG,
  );
  const [showIrrigationNetwork, setShowIrrigationNetwork] = useState(false);
  const [isPlacingTank, setIsPlacingTank] = useState(false);
  const [engineeringConfig, setEngineeringConfig] = useState<StructuralEngineeringConfig>(
    DEFAULT_ENGINEERING_CONFIG,
  );
  const [hasManualWindOverride, setHasManualWindOverride] = useState(false);
  const [isEngineeringModalOpen, setIsEngineeringModalOpen] = useState(false);
  const [engineeringModalTab, setEngineeringModalTab] = useState<EngineeringModalTab>('irrigation');

  // Bloque 8: Crecimiento Fenológico 3D (Mes 0–24), Flujo de Caja / ROI y Calendario .ics
  const [growthMonth, setGrowthMonth] = useState<number>(18);
  const [cashFlowConfig, setCashFlowConfig] = useState<CashFlowConfig>(() =>
    createDefaultCashFlowConfig('maracuya', 'COP'),
  );
  const [climateDelayOverride, setClimateDelayOverride] = useState<number | null>(null);
  const [plantingDateIso, setPlantingDateIso] = useState<string>(() =>
    getDefaultPlantingDateIso(14),
  );
  const [isGrowthFinanceOpen, setIsGrowthFinanceOpen] = useState(false);
  const [growthFinanceTab, setGrowthFinanceTab] = useState<GrowthFinanceModalTab>('finance');
  const [nativeBackHint, setNativeBackHint] = useState<string | null>(null);
  const [fieldProgress, setFieldProgress] = useState<FieldProgressMap>({});
  const [ioFeedback, setIoFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  // Capas del lienzo 2D
  const [showGrid, setShowGrid] = useState(true);
  const [showDiagonals, setShowDiagonals] = useState(false);
  const [showGpsReference, setShowGpsReference] = useState(true);
  const [showPlants, setShowPlants] = useState(true);
  const [showCanopies, setShowCanopies] = useState(true);
  const [showStructure, setShowStructure] = useState(true);
  const [snapStepM, setSnapStepM] = useState<SnapStepM>(0.1);

  // Animación solar suave 06:00 -> 18:00
  useEffect(() => {
    if (!isSunPlaying) return;
    const timer = window.setInterval(() => {
      setSolarConfig((prev) => {
        const nextHour = prev.hourOfDay + 0.15;
        return { ...prev, hourOfDay: nextHour > 18.0 ? 6.0 : Number(nextHour.toFixed(2)) };
      });
    }, 90);
    return () => window.clearInterval(timer);
  }, [isSunPlaying]);

  // Invalidar tamaño del mapa Leaflet al cambiar vista, modo 2D o abrir/cerrar drawer móvil
  useEffect(() => {
    setMapInvalidateNonce((n) => n + 1);
  }, [viewMode, mode2D, isMobileSidebarOpen]);

  const handleSelectUnifiedMapBase = useCallback((choice: ActiveMapBaseChoice) => {
    if (choice === 'cad-offline') {
      setMode2D('cad');
      return;
    }
    setActiveMapBaseLayerId(choice);
    if (choice === 'esri-hd' || choice === 'maptiler-sat' || choice === 'sentinel2-recent') {
      setActiveSatelliteId(choice);
    }
    setMode2D('satellite');
  }, []);

  // Puente Nativo Android (Bloque 10): botón físico Atrás cierra modales o vuelve a Plano 2D antes de minimizar
  const nativeBackStateRef = useRef({
    isDefineTerrainOpen,
    isPlotManagerOpen,
    isApiKeysOpen,
    isHydrologyClimateOpen,
    isEngineeringModalOpen,
    isGrowthFinanceOpen,
    isMobileSidebarOpen,
    viewMode,
  });
  nativeBackStateRef.current = {
    isDefineTerrainOpen,
    isPlotManagerOpen,
    isApiKeysOpen,
    isHydrologyClimateOpen,
    isEngineeringModalOpen,
    isGrowthFinanceOpen,
    isMobileSidebarOpen,
    viewMode,
  };

  useEffect(() => {
    return initNativeAppShell({
      handleBackAction: () => {
        const s = nativeBackStateRef.current;
        if (s.isGrowthFinanceOpen) {
          setIsGrowthFinanceOpen(false);
          return true;
        }
        if (s.isEngineeringModalOpen) {
          setIsEngineeringModalOpen(false);
          return true;
        }
        if (s.isHydrologyClimateOpen) {
          setIsHydrologyClimateOpen(false);
          return true;
        }
        if (s.isPlotManagerOpen) {
          setIsPlotManagerOpen(false);
          return true;
        }
        if (s.isApiKeysOpen) {
          setIsApiKeysOpen(false);
          return true;
        }
        if (s.isDefineTerrainOpen) {
          setIsDefineTerrainOpen(false);
          return true;
        }
        if (s.isMobileSidebarOpen) {
          setIsMobileSidebarOpen(false);
          return true;
        }
        if (s.viewMode !== '2d') {
          setViewMode('2d');
          return true;
        }
        return false;
      },
      onHintMinimize: (msg) => {
        setNativeBackHint(msg);
        window.setTimeout(() => setNativeBackHint(null), 2100);
      },
    });
  }, []);

  // Listeners de estado de conexión (Offline/Online) e instalación PWA
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallPromptEvent(null);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const applyScenarioState = useCallback((st: ProjectStateSnapshot) => {
    setPlotName(st.plotName);
    setIsSotaraExample(st.isSotaraExample);
    setVertexSeeds(st.vertexSeeds);
    setFrame(st.frame);
    setBaseLocalPoints(st.baseLocalPoints);
    setP4SouthOffsetM(st.p4SouthOffsetM);
    setPlantingConfig({ ...DEFAULT_PLANTING_CONFIG, ...st.plantingConfig });
    setCustomCrops(Array.isArray(st.customCrops) ? st.customCrops : []);
    setPlantOverrides(st.plantOverrides ?? {});
    setStructureConfig({ ...DEFAULT_STRUCTURE_CONFIG, ...st.structureConfig });
    setSlopeConfig(
      st.slopeConfig ? { ...DEFAULT_SLOPE_CONFIG, ...st.slopeConfig } : DEFAULT_SLOPE_CONFIG,
    );
    setObstacles(Array.isArray(st.obstacles) ? st.obstacles : []);
    setSolarConfig(
      st.solarConfig ? { ...DEFAULT_SOLAR_CONFIG, ...st.solarConfig } : DEFAULT_SOLAR_CONFIG,
    );
    setIsTapeCalibrated(Boolean(st.isTapeCalibrated));
    setSatAlignment(
      st.satAlignment
        ? { ...DEFAULT_SATELLITE_ALIGNMENT, ...st.satAlignment }
        : DEFAULT_SATELLITE_ALIGNMENT,
    );
    if (st.fieldProgress && typeof st.fieldProgress === 'object') {
      setFieldProgress(st.fieldProgress);
    }
    if (st.irrigationConfig) {
      setIrrigationConfig({ ...DEFAULT_IRRIGATION_CONFIG, ...st.irrigationConfig });
    }
    if (st.engineeringConfig) {
      setEngineeringConfig({ ...DEFAULT_ENGINEERING_CONFIG, ...st.engineeringConfig });
    }
    if (st.cashFlowConfig) {
      setCashFlowConfig((prev) => ({ ...prev, ...st.cashFlowConfig }));
    }
    if (typeof st.plantingDateIso === 'string' && st.plantingDateIso.length >= 8) {
      setPlantingDateIso(st.plantingDateIso);
    }
    setSelectedVertexIndex(null);
    setSelectedPlantKey(null);
    setSelectedPostId(null);
    setDemError(null);
  }, []);

  // Inicialización del Gestor de Lotes en IndexedDB / localStorage
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let existing = await listProjects();
      if (existing.length === 0) {
        const seeds = buildSeedProjects();
        for (const seed of seeds) {
          existing = await saveProject(seed);
        }
      }
      if (cancelled) return;
      setStoredPlots(existing);
      const lastId = getLastActiveProjectId();
      const matched = existing.find((p) => p.id === lastId) ?? existing[0] ?? null;
      if (matched) {
        setActivePlotId(matched.id);
        setLastActiveProjectId(matched.id);
        if (lastId && matched.id === lastId && matched.id !== 'seed-lote-casa-maracuya') {
          applyScenarioState(matched.state);
        }
      }
      hasHydratedDbRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, [applyScenarioState]);

  const rawGpsLocalPoints = useMemo(
    () => vertexSeeds.map((v) => gpsToLocal(v.gps, frame)),
    [frame, vertexSeeds],
  );
  const rawAreaM2 = useMemo(() => polygonArea(rawGpsLocalPoints), [rawGpsLocalPoints]);

  const effectiveLocalPoints = useMemo(
    () =>
      baseLocalPoints.map((pt, idx) =>
        isSotaraExample && idx === 3 && baseLocalPoints.length === 4
          ? { x: pt.x, y: pt.y + p4SouthOffsetM }
          : pt,
      ),
    [baseLocalPoints, isSotaraExample, p4SouthOffsetM],
  );

  const vertices: PlotVertex[] = useMemo(
    () =>
      vertexSeeds.map((seed, idx) => {
        const pos = effectiveLocalPoints[idx] ?? { x: 0, y: 0 };
        return {
          id: seed.id,
          shortLabel: seed.shortLabel,
          photoRef: seed.photoRef,
          cardinalHint: seed.cardinalHint,
          pos,
          gps: localToGps(pos, frame),
        };
      }),
    [effectiveLocalPoints, frame, vertexSeeds],
  );

  const metrics = useMemo(
    () =>
      computePolygonMetrics(
        effectiveLocalPoints,
        vertexSeeds.map((v) => v.id),
        frame,
      ),
    [effectiveLocalPoints, frame, vertexSeeds],
  );

  // Sincronizar los puntos de control IDW (Calibración Real de Campo) con el polígono vigente
  const resolvedSlopeConfig = useMemo<TerrainSlopeConfig>(() => {
    const fieldCal = slopeConfig.fieldCalibration ?? EMPTY_FIELD_CALIBRATION;
    const controlPoints = buildFieldControlPoints(
      effectiveLocalPoints,
      vertexSeeds.map((v) => v.id),
      fieldCal,
    );
    const fieldStats = computeFieldCalibrationStats(controlPoints, frame);
    return {
      ...slopeConfig,
      fieldCalibration: fieldCal,
      fieldControlPoints: controlPoints,
      fieldStats,
    };
  }, [effectiveLocalPoints, frame, slopeConfig, vertexSeeds]);

  // Cálculos pesados delegados al Web Worker (soporta >10.000 plantas sin congelar sliders)
  const { plantingLayout, structure, solarExposure, isComputing, lastComputeMs } =
    useAgroComputeWorker({
      polygon: effectiveLocalPoints,
      centroid: metrics.centroid,
      frame,
      plantingConfig,
      plantOverrides,
      structureConfig,
      obstacles,
      slopeConfig: resolvedSlopeConfig,
      season: solarConfig.season,
    });

  const erosion = useMemo(
    () => assessRowErosionRisk(plantingLayout.resolved.rowAngleDeg, frame, resolvedSlopeConfig),
    [frame, plantingLayout.resolved.rowAngleDeg, resolvedSlopeConfig],
  );

  const solarPos = useMemo(
    () => computeSolarPosition(solarConfig, frame),
    [frame, solarConfig],
  );

  const selectedPlant = useMemo(
    () => plantingLayout.plants.find((p) => p.slotKey === selectedPlantKey) ?? null,
    [plantingLayout.plants, selectedPlantKey],
  );

  const isFrameAlignedToP1P2 = useMemo(() => {
    const p1 = effectiveLocalPoints[0];
    const p2 = effectiveLocalPoints[1];
    return Math.hypot(p1.x, p1.y) < 0.01 && Math.abs(p2.y) < 0.01 && p2.x > 0;
  }, [effectiveLocalPoints]);

  // Handlers de terreno (Paso 1)
  const handleUpdateVertexLocal = useCallback(
    (idx: number, nextPos: Point2D) => {
      setBaseLocalPoints((prev) =>
        prev.map((pt, i) => {
          if (i !== idx) return pt;
          if (isSotaraExample && idx === 3 && prev.length === 4) {
            return { x: nextPos.x, y: nextPos.y - p4SouthOffsetM };
          }
          return nextPos;
        }),
      );
    },
    [isSotaraExample, p4SouthOffsetM],
  );

  const handleUpdateVertexGps = useCallback(
    (idx: number, nextGps: GpsCoord) => {
      const localPos = gpsToLocal(nextGps, frame);
      handleUpdateVertexLocal(idx, localPos);
    },
    [frame, handleUpdateVertexLocal],
  );

  const handleAppendVertexGps = useCallback(
    (nextGps: GpsCoord) => {
      const localPos = gpsToLocal(nextGps, frame);
      const nextNum = vertexSeeds.length + 1;
      const newSeed: GpsVertexSeed = {
        id: `P${nextNum}`,
        shortLabel: `Vértice ${nextNum}`,
        photoRef: `P${nextNum}`,
        cardinalHint: `P${nextNum}`,
        gps: { ...nextGps },
      };
      setIsSotaraExample(false);
      setVertexSeeds((prev) => [...prev, newSeed]);
      setBaseLocalPoints((prev) => [...prev, localPos]);
    },
    [frame, vertexSeeds.length],
  );

  const handleEditEdgeLength = useCallback(
    (edgeIdx: number, lengthM: number) => {
      const updatedEffective = adjustEdgeLength(effectiveLocalPoints, edgeIdx, lengthM);
      setBaseLocalPoints(
        updatedEffective.map((pt, idx) =>
          isSotaraExample && idx === 3 && updatedEffective.length === 4
            ? { x: pt.x, y: pt.y - p4SouthOffsetM }
            : pt,
        ),
      );
    },
    [effectiveLocalPoints, isSotaraExample, p4SouthOffsetM],
  );

  const handleApplyCustomTerrain = useCallback((seeds: GpsVertexSeed[], nextName: string) => {
    if (seeds.length < 3) return;
    const nextFrame = createLocalFrame(seeds[0].gps, seeds[1].gps);
    const nextLocal = seeds.map((s) => gpsToLocal(s.gps, nextFrame));
    const nextBounds = computeBoundingBox(nextLocal);
    const nextArea = polygonArea(nextLocal);
    const nextIsSmall = isSmallPlotForDem(nextBounds, nextArea);

    demAbortRef.current?.abort();
    lastFetchedDemKeyRef.current = null;

    setPlotName(nextName);
    setIsSotaraExample(false);
    setVertexSeeds(seeds);
    setFrame(nextFrame);
    setBaseLocalPoints(nextLocal);
    setP4SouthOffsetM(0);
    setIsTapeCalibrated(false);
    setPlantOverrides({});
    setObstacles([]);
    setSelectedVertexIndex(null);
    setSelectedPlantKey(null);
    setSelectedPostId(null);
    setDemError(null);

    // Regla inteligente por defecto: lotes pequeños (< 60 m o < 2500 m²) inician en 'flat' (0%)
    setSlopeConfig((prev) => ({
      ...prev,
      mode: 'manual',
      sourceId: nextIsSmall ? 'flat' : resolveElevationSourceId(prev),
      slopeDeg: nextIsSmall ? 0 : prev.slopeDeg,
      demGrid: null,
    }));
  }, []);

  const handleApplyTriangulation = useCallback(
    (input: TriangulationInput): { ok: boolean; error?: string } => {
      const result = reconstructQuadFromSidesAndDiagonal(input);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      setP4SouthOffsetM(0);
      setBaseLocalPoints(result.points);
      setIsTapeCalibrated(true);
      return { ok: true };
    },
    [],
  );

  const handleRealignFrameToP1P2 = useCallback(() => {
    const p1Gps = localToGps(effectiveLocalPoints[0], frame);
    const p2Gps = localToGps(effectiveLocalPoints[1], frame);
    const nextFrame = createLocalFrame(p1Gps, p2Gps);
    const nextEffective = effectiveLocalPoints.map((pt) =>
      gpsToLocal(localToGps(pt, frame), nextFrame),
    );
    setFrame(nextFrame);
    setBaseLocalPoints(
      nextEffective.map((pt, idx) =>
        idx === 3 ? { x: pt.x, y: pt.y - p4SouthOffsetM } : pt,
      ),
    );
  }, [effectiveLocalPoints, frame, p4SouthOffsetM]);

  // Handlers de siembra y catálogo de cultivos
  const handleChangePlantingConfig = useCallback((patch: Partial<PlantingConfig>) => {
    setPlantingConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSelectCropProfile = useCallback((profile: CropProfile) => {
    setPlantOverrides({});
    setSelectedPlantKey(null);
    setPlantingConfig((prev) => ({
      ...prev,
      cropProfileId: profile.id,
      cropName: profile.name,
      codePrefix: profile.codePrefix,
      supportSystem: profile.supportSystem,
      plantHeightM: profile.plantHeightM,
      overlapThresholdM: profile.overlapAlertThresholdM,
      cropColorHex: profile.colorHex,
      fruitColorHex: profile.fruitColorHex,
      canopyRadiusM: profile.canopyRadiusM,
      preset: 'custom',
      plantSpacingM: profile.defaultPlantSpacingM,
      rowSpacingM: profile.defaultRowSpacingM,
      pattern: profile.defaultPattern,
      borderMarginM: profile.defaultBorderMarginM,
      cropZoneMode: profile.id === 'granadilla' ? 'granadilla_only' : 'maracuya_only',
    }));
    setStructureConfig((prev) => ({
      ...prev,
      supportSystem: profile.supportSystem,
      plantWeightKg: profile.defaultWeightKg,
      canopyHeightM: Math.max(1.8, Math.min(2.2, profile.plantHeightM)),
    }));
    const irPreset = getRecommendedCropIrrigationPreset(profile.id);
    setIrrigationConfig((prev) => ({
      ...prev,
      litersPerPlantDay: irPreset.litersPerPlantDay,
      emittersPerPlant: irPreset.emittersPerPlant,
      emitterFlowLph: irPreset.emitterFlowLph,
    }));
    const nextGrowthCrop = resolveGrowthCropId(profile.id);
    setCashFlowConfig((prev) => ({
      ...createDefaultCashFlowConfig(nextGrowthCrop, prev.currency),
      scenario: prev.scenario,
      includeIrrigationInCapex: prev.includeIrrigationInCapex,
    }));
    setClimateDelayOverride(null);
  }, []);

  const handleAddCustomCrop = useCallback((profile: CropProfile) => {
    setCustomCrops((prev) => [...prev, profile]);
  }, []);

  const polygonGpsSignature = useMemo(
    () => vertices.map((v) => `${v.gps.lat.toFixed(6)},${v.gps.lng.toFixed(6)}`).join(';'),
    [vertices],
  );

  const runElevationFetch = useCallback(
    async (
      sourceId: ElevationSourceId,
      smoothing: number,
      openTopoDataset?: OpenTopoDatasetType,
    ) => {
      demAbortRef.current?.abort();
      const controller = new AbortController();
      demAbortRef.current = controller;
      const requestKey = `${sourceId}:${openTopoDataset ?? ''}|${polygonGpsSignature}`;
      lastFetchedDemKeyRef.current = requestKey;

      setDemLoading(true);
      setDemError(null);
      setDemDownloadFallbackUrl(null);
      try {
        const grid = await fetchDemGridForPlot(
          sourceId,
          effectiveLocalPoints,
          metrics.centroid,
          frame,
          { signal: controller.signal, smoothing, openTopoDataset },
        );
        if (controller.signal.aborted) return;
        if (sourceId === 'opentopo-dem') {
          setOpenTopoQuotaVersion((v) => v + 1);
        }
        setSlopeConfig((prev) => ({
          ...prev,
          mode: 'dem',
          sourceId,
          openTopoDataset: openTopoDataset ?? prev.openTopoDataset,
          demSmoothing: smoothing,
          demGrid: grid,
        }));
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (lastFetchedDemKeyRef.current === requestKey) {
          lastFetchedDemKeyRef.current = null;
        }
        if (err instanceof OpenTopoFetchError && err.downloadUrl) {
          setDemDownloadFallbackUrl(err.downloadUrl);
        }
        setDemError(
          err instanceof Error
            ? err.message
            : 'No se pudo consultar la fuente de elevación. Verifica tu conexión.',
        );
      } finally {
        if (demAbortRef.current === controller) {
          setDemLoading(false);
        }
      }
    },
    [effectiveLocalPoints, frame, metrics.centroid, polygonGpsSignature],
  );

  const handleFetchOpenTopoDem = useCallback(
    (dataset: OpenTopoDatasetType) => {
      void runElevationFetch('opentopo-dem', demSmoothingRef.current, dataset);
    },
    [runElevationFetch],
  );

  const handleFetchUsgs3depDem = useCallback(() => {
    void runElevationFetch('usgs-3dep', demSmoothingRef.current);
  }, [runElevationFetch]);

  // Handlers Bloque 4: Importador Local 100% navegador (.tif / .las / .xyz / .csv)
  const handleImportLocalFile = useCallback(
    async (file: File) => {
      demAbortRef.current?.abort();
      const controller = new AbortController();
      demAbortRef.current = controller;

      setDemError(null);
      setDemDownloadFallbackUrl(null);
      setDemLoading(true);
      setLocalImportProgress({ pct: 8, stage: `Abriendo ${file.name}...` });

      const lower = file.name.toLowerCase();
      try {
        if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
          clearActiveLocalLidar();
          localGeoTiffFileRef.current = file;
          const { grid, metadata } = await buildDemGridFromLocalGeoTiff(
            file,
            effectiveLocalPoints,
            metrics.centroid,
            frame,
            {
              smoothing: demSmoothingRef.current,
              signal: controller.signal,
              onProgress: (pct, stage) => setLocalImportProgress({ pct, stage }),
            },
          );
          if (controller.signal.aborted) return;
          setLocalImport({
            kind: 'geotiff',
            geoTiffMeta: metadata,
            crsSelection: metadata.detectedEpsg ? `EPSG:${metadata.detectedEpsg}` : `EPSG:${metadata.usedEpsg}`,
            lidarGroundOnly: false,
            lidarFilterOutliers: false,
          });
          setSlopeConfig((prev) => ({
            ...prev,
            mode: 'dem',
            sourceId: 'local-geotiff',
            demGrid: grid,
          }));
        } else {
          clearActiveLocalGeoTiff();
          localGeoTiffFileRef.current = null;
          const parsed = await loadLocalLidarFile(file, {
            signal: controller.signal,
            onProgress: (pct, stage) => setLocalImportProgress({ pct, stage }),
          });
          if (controller.signal.aborted) return;
          setLocalImportProgress({ pct: 85, stage: 'Rasterizando nube LiDAR a malla 3D...' });
          const defaultGroundOnly = parsed.hasClassification;
          const { grid, metadata } = buildDemGridFromLocalLidar(
            parsed,
            effectiveLocalPoints,
            metrics.centroid,
            frame,
            {
              crsMode: 'auto',
              groundOnly: defaultGroundOnly,
              filterOutliers: true,
              smoothing: demSmoothingRef.current,
            },
          );
          setLocalImport({
            kind: 'lidar',
            lidarMeta: metadata,
            crsSelection: 'auto',
            lidarGroundOnly: defaultGroundOnly,
            lidarFilterOutliers: true,
          });
          setSlopeConfig((prev) => ({
            ...prev,
            mode: 'dem',
            sourceId: 'local-lidar',
            demGrid: grid,
          }));
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setDemError(
          err instanceof Error ? err.message : 'No se pudo importar el archivo local de elevación.',
        );
      } finally {
        if (demAbortRef.current === controller) {
          setDemLoading(false);
          setLocalImportProgress(null);
        }
      }
    },
    [effectiveLocalPoints, frame, metrics.centroid],
  );

  const reRasterizeCachedLidar = useCallback(
    (nextCrs: LidarCrsMode, nextGroundOnly: boolean, nextFilterOutliers: boolean) => {
      const cached = getActiveLocalLidarData();
      if (!cached) return;
      setDemError(null);
      try {
        const { grid, metadata } = buildDemGridFromLocalLidar(
          cached,
          effectiveLocalPoints,
          metrics.centroid,
          frame,
          {
            crsMode: nextCrs,
            groundOnly: nextGroundOnly,
            filterOutliers: nextFilterOutliers,
            smoothing: demSmoothingRef.current,
          },
        );
        setLocalImport({
          kind: 'lidar',
          lidarMeta: metadata,
          crsSelection: nextCrs,
          lidarGroundOnly: nextGroundOnly,
          lidarFilterOutliers: nextFilterOutliers,
        });
        setSlopeConfig((prev) => ({
          ...prev,
          mode: 'dem',
          sourceId: 'local-lidar',
          demGrid: grid,
        }));
      } catch (err) {
        setDemError(
          err instanceof Error ? err.message : 'No se pudo reproyectar la nube LiDAR con ese CRS.',
        );
      }
    },
    [effectiveLocalPoints, frame, metrics.centroid],
  );

  const handleChangeLocalCrs = useCallback(
    async (crsCode: string) => {
      if (!localImport) return;
      if (localImport.kind === 'lidar') {
        reRasterizeCachedLidar(
          crsCode as LidarCrsMode,
          localImport.lidarGroundOnly,
          localImport.lidarFilterOutliers,
        );
        return;
      }

      const file = localGeoTiffFileRef.current;
      if (!file) return;
      const epsgMatch = crsCode.match(/(\d+)/);
      const overrideEpsg = crsCode === 'auto' ? null : epsgMatch ? Number(epsgMatch[1]) : null;
      setDemLoading(true);
      setDemError(null);
      setLocalImportProgress({ pct: 35, stage: `Reproyectando GeoTIFF (${crsCode})...` });
      try {
        const { grid, metadata } = await buildDemGridFromLocalGeoTiff(
          file,
          effectiveLocalPoints,
          metrics.centroid,
          frame,
          {
            crsOverrideEpsg: overrideEpsg,
            smoothing: demSmoothingRef.current,
            onProgress: (pct, stage) => setLocalImportProgress({ pct, stage }),
          },
        );
        setLocalImport({
          ...localImport,
          geoTiffMeta: metadata,
          crsSelection: crsCode,
        });
        setSlopeConfig((prev) => ({
          ...prev,
          mode: 'dem',
          sourceId: 'local-geotiff',
          demGrid: grid,
        }));
      } catch (err) {
        setDemError(
          err instanceof Error ? err.message : 'Error reproyectando GeoTIFF con el CRS elegido.',
        );
      } finally {
        setDemLoading(false);
        setLocalImportProgress(null);
      }
    },
    [effectiveLocalPoints, frame, localImport, metrics.centroid, reRasterizeCachedLidar],
  );

  const handleToggleLidarGroundOnly = useCallback(
    (next: boolean) => {
      if (!localImport || localImport.kind !== 'lidar') return;
      reRasterizeCachedLidar(
        localImport.crsSelection as LidarCrsMode,
        next,
        localImport.lidarFilterOutliers,
      );
    },
    [localImport, reRasterizeCachedLidar],
  );

  const handleToggleLidarFilterOutliers = useCallback(
    (next: boolean) => {
      if (!localImport || localImport.kind !== 'lidar') return;
      reRasterizeCachedLidar(
        localImport.crsSelection as LidarCrsMode,
        localImport.lidarGroundOnly,
        next,
      );
    },
    [localImport, reRasterizeCachedLidar],
  );

  const handleClearLocalFile = useCallback(() => {
    clearActiveLocalGeoTiff();
    clearActiveLocalLidar();
    localGeoTiffFileRef.current = null;
    setLocalImport(null);
    setLocalImportProgress(null);
    setDemError(null);
    setSlopeConfig((prev) => ({
      ...prev,
      mode: 'manual',
      sourceId: 'flat',
      slopeDeg: 0,
      demGrid: null,
    }));
  }, []);

  const handleDownloadSampleXyz = useCallback(() => {
    const content = generateSampleLidarXyzForPlot(effectiveLocalPoints, frame);
    void saveOrShareFile('muestra-lidar-lote.xyz', content, 'text/plain;charset=utf-8');
  }, [effectiveLocalPoints, frame]);

  // Handlers de Calibración Real de Campo (IDW p=2 por vértices y puntos internos)
  const handleUpdateFieldVertexElevation = useCallback((vertexId: string, elevationM: number) => {
    setSlopeConfig((prev) => {
      const current = prev.fieldCalibration ?? EMPTY_FIELD_CALIBRATION;
      return {
        ...prev,
        sourceId: 'manual',
        mode: 'manual',
        manualSubMode: 'field',
        fieldCalibration: {
          ...current,
          vertexElevationsM: {
            ...current.vertexElevationsM,
            [vertexId]: Number(elevationM.toFixed(2)),
          },
        },
      };
    });
  }, []);

  const handleAddFieldInternalPoint = useCallback(() => {
    setSlopeConfig((prev) => {
      const current = prev.fieldCalibration ?? EMPTY_FIELD_CALIBRATION;
      const seq = current.internalPoints.length + 1;
      const offset = ((seq - 1) % 3) * 1.2;
      const nextPt: FieldLevelPoint = {
        id: `N${seq}`,
        label: `Nivel interno ${seq}`,
        pos: {
          x: Number((metrics.centroid.x + offset).toFixed(2)),
          y: Number((metrics.centroid.y + offset * 0.5).toFixed(2)),
        },
        elevationM: 0,
      };
      return {
        ...prev,
        sourceId: 'manual',
        mode: 'manual',
        manualSubMode: 'field',
        fieldCalibration: {
          ...current,
          internalPoints: [...current.internalPoints, nextPt],
        },
      };
    });
  }, [metrics.centroid.x, metrics.centroid.y]);

  const handleUpdateFieldInternalPoint = useCallback(
    (id: string, patch: Partial<FieldLevelPoint>) => {
      setSlopeConfig((prev) => {
        const current = prev.fieldCalibration ?? EMPTY_FIELD_CALIBRATION;
        return {
          ...prev,
          fieldCalibration: {
            ...current,
            internalPoints: current.internalPoints.map((ip) =>
              ip.id === id ? { ...ip, ...patch } : ip,
            ),
          },
        };
      });
    },
    [],
  );

  const handleRemoveFieldInternalPoint = useCallback((id: string) => {
    setSlopeConfig((prev) => {
      const current = prev.fieldCalibration ?? EMPTY_FIELD_CALIBRATION;
      return {
        ...prev,
        fieldCalibration: {
          ...current,
          internalPoints: current.internalPoints.filter((ip) => ip.id !== id),
        },
      };
    });
  }, []);

  const handleSelectElevationSource = useCallback(
    (sourceId: ElevationSourceId) => {
      setDemError(null);
      setDemDownloadFallbackUrl(null);
      if (sourceId === 'flat') {
        demAbortRef.current?.abort();
        setDemLoading(false);
        setSlopeConfig((prev) => ({
          ...prev,
          mode: 'manual',
          sourceId: 'flat',
          slopeDeg: 0,
        }));
        return;
      }

      if (sourceId === 'manual') {
        demAbortRef.current?.abort();
        setDemLoading(false);
        setSlopeConfig((prev) => ({
          ...prev,
          mode: 'manual',
          sourceId: 'manual',
        }));
        return;
      }

      // Fuente satelital (AWS Terrarium / MapTiler RGB / Open-Meteo):
      // Evita re-descargar si el polígono y la fuente ya están cargados en memoria
      const targetKey = `${sourceId}:|${polygonGpsSignature}`;
      if (
        lastFetchedDemKeyRef.current === targetKey &&
        slopeConfig.demGrid &&
        slopeConfig.demGrid.sourceId === sourceId
      ) {
        setSlopeConfig((prev) => ({
          ...prev,
          mode: 'dem',
          sourceId,
        }));
        return;
      }

      setSlopeConfig((prev) => ({
        ...prev,
        mode: 'dem',
        sourceId,
      }));
      void runElevationFetch(sourceId, slopeConfig.demSmoothing ?? 0);
    },
    [polygonGpsSignature, runElevationFetch, slopeConfig.demGrid, slopeConfig.demSmoothing],
  );

  // Suavizado DEM instantáneo en memoria (CERO peticiones de red)
  const handleChangeDemSmoothing = useCallback(
    (smoothing: number) => {
      setSlopeConfig((prev) => {
        if (!prev.demGrid) {
          return { ...prev, demSmoothing: smoothing };
        }
        return {
          ...prev,
          demSmoothing: smoothing,
          demGrid: resmoothDemGrid(prev.demGrid, smoothing, metrics.centroid, frame),
        };
      });
    },
    [frame, metrics.centroid],
  );

  // Si el usuario mueve un vértice del polígono mientras tiene activo un motor satelital automático
  // (AWS Terrarium o MapTiler RGB), re-muestrea suavemente con debounce de 350ms y AbortController.
  // NUNCA dispara consultas automáticas para fuentes bajo demanda (OpenTopography / USGS 3DEP)
  // ni al mover sliders de plantas, postes, sombras o suavizado DEM.
  const activeElevationSource = resolveElevationSourceId(slopeConfig);
  useEffect(() => {
    if (
      !isSatelliteElevationSource(activeElevationSource) ||
      isOnDemandElevationSource(activeElevationSource)
    ) {
      return;
    }
    const expectedKey = `${activeElevationSource}:|${polygonGpsSignature}`;
    if (lastFetchedDemKeyRef.current === expectedKey) return;

    const timer = window.setTimeout(() => {
      void runElevationFetch(activeElevationSource, demSmoothingRef.current);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeElevationSource, polygonGpsSignature, runElevationFetch]);

  // Limpiar cualquier descarga DEM, radar o clima en curso al desmontar
  useEffect(() => {
    return () => {
      demAbortRef.current?.abort();
      radarAbortRef.current?.abort();
      climateAbortRef.current?.abort();
    };
  }, []);

  // Radar de Cobertura y Precisión en segundo plano (debounce 800 ms, caché espacial por zona ~110 m).
  // Cambiar sliders de plantas, postes, sombras o suavizado DEM genera CERO peticiones.
  const plotCentroidGps = useMemo(
    () => localToGps(metrics.centroid, frame),
    [frame, metrics.centroid],
  );
  const plotGeoBbox = useMemo<GeoBbox>(() => {
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const v of vertices) {
      if (v.gps.lat < minLat) minLat = v.gps.lat;
      if (v.gps.lat > maxLat) maxLat = v.gps.lat;
      if (v.gps.lng < minLng) minLng = v.gps.lng;
      if (v.gps.lng > maxLng) maxLng = v.gps.lng;
    }
    return {
      minLat: Number.isFinite(minLat) ? minLat : plotCentroidGps.lat,
      maxLat: Number.isFinite(maxLat) ? maxLat : plotCentroidGps.lat,
      minLng: Number.isFinite(minLng) ? minLng : plotCentroidGps.lng,
      maxLng: Number.isFinite(maxLng) ? maxLng : plotCentroidGps.lng,
    };
  }, [plotCentroidGps.lat, plotCentroidGps.lng, vertices]);

  const radarZoneKey = useMemo(
    () => buildRadarZoneKey(plotCentroidGps.lat, plotCentroidGps.lng),
    [plotCentroidGps.lat, plotCentroidGps.lng],
  );
  const plotGeoBboxRef = useRef<GeoBbox>(plotGeoBbox);
  plotGeoBboxRef.current = plotGeoBbox;
  const plotCentroidGpsRef = useRef<GpsCoord>(plotCentroidGps);
  plotCentroidGpsRef.current = plotCentroidGps;

  const triggerRadarScan = useCallback(async (forceRefresh = false) => {
    radarAbortRef.current?.abort();
    const controller = new AbortController();
    radarAbortRef.current = controller;
    setRadarScanning(true);
    try {
      const report = await scanCoverageRadar(plotCentroidGpsRef.current, plotGeoBboxRef.current, {
        signal: controller.signal,
        forceRefresh,
      });
      if (!controller.signal.aborted) {
        setRadarReport(report);
      }
    } catch {
      // Cancelación normal por AbortController o fallo aislado
    } finally {
      if (radarAbortRef.current === controller) {
        setRadarScanning(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void triggerRadarScan(false);
    }, 800);
    return () => {
      window.clearTimeout(timer);
      radarAbortRef.current?.abort();
    };
  }, [radarZoneKey, triggerRadarScan]);

  // =========================================================================
  // BLOQUE 6: Motor Hidrológico (memoizado) + Motor Climático Open-Meteo ($0)
  // =========================================================================
  const handleChangeWaterLayers = useCallback((patch: Partial<WaterLayerVisibility>) => {
    setWaterLayers((prev) => ({ ...prev, ...patch }));
  }, []);

  // Grilla hidrológica recalculada SOLO cuando cambia la malla topográfica o el polígono
  const hydroGrid = useMemo(
    () =>
      buildActiveHydroElevationGrid(
        effectiveLocalPoints,
        metrics.centroid,
        frame,
        resolvedSlopeConfig,
      ),
    [effectiveLocalPoints, frame, metrics.centroid, resolvedSlopeConfig],
  );

  // Curvas de nivel Marching Squares recalculadas SOLO cuando cambia la grilla o el intervalo
  const contourAnalysis = useMemo(
    () => generateContours(hydroGrid, waterLayers.contourIntervalM, frame),
    [frame, hydroGrid, waterLayers.contourIntervalM],
  );

  // Escorrentía D8, TWI, encharcamiento, zanjas y auditoría por planta (memoizado)
  const flowAnalysis = useMemo(
    () => analyzeHydrologyFlow(hydroGrid, plantingLayout.plants, frame),
    [frame, hydroGrid, plantingLayout.plants],
  );

  const rowAlignment = useMemo(
    () => evaluateRowContourAlignment(plantingLayout.resolved.rowAngleDeg, contourAnalysis),
    [contourAnalysis, plantingLayout.resolved.rowAngleDeg],
  );

  // Clima Open-Meteo con debounce 900 ms, AbortController y clave redondeada a 2 decimales
  // (mover sliders, plantas o sombras genera CERO peticiones extra)
  const climateZoneKey = useMemo(
    () => buildClimateZoneKey(plotCentroidGps.lat, plotCentroidGps.lng),
    [plotCentroidGps.lat, plotCentroidGps.lng],
  );

  const triggerClimateFetch = useCallback(async (forceRefresh = false) => {
    climateAbortRef.current?.abort();
    const controller = new AbortController();
    climateAbortRef.current = controller;
    setClimateLoading(true);
    try {
      const result = await fetchOpenMeteoClimateForLocation(
        plotCentroidGpsRef.current.lat,
        plotCentroidGpsRef.current.lng,
        { signal: controller.signal, forceRefresh },
      );
      if (!controller.signal.aborted) {
        setClimateData(result);
      }
    } catch {
      // Cancelación normal por AbortController
    } finally {
      if (climateAbortRef.current === controller) {
        setClimateLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void triggerClimateFetch(false);
    }, 900);
    return () => {
      window.clearTimeout(timer);
      climateAbortRef.current?.abort();
    };
  }, [climateZoneKey, triggerClimateFetch]);

  const activeDemElevationMsnm =
    isSatelliteElevationSource(activeElevationSource) && resolvedSlopeConfig.demGrid
      ? resolvedSlopeConfig.demGrid.refElevationMsnm
      : null;

  const suitabilityReport = useMemo(
    () =>
      evaluatePlotCropSuitability({
        activeCropProfileId: plantingConfig.cropProfileId,
        activeCropZoneMode: plantingConfig.cropZoneMode,
        demElevationMsnm: activeDemElevationMsnm,
        climate: climateData,
        waterloggingAreaPct: flowAnalysis.isFlatTerrain ? 0 : flowAnalysis.waterloggingAreaPct,
      }),
    [
      activeDemElevationMsnm,
      climateData,
      flowAnalysis.isFlatTerrain,
      flowAnalysis.waterloggingAreaPct,
      plantingConfig.cropProfileId,
      plantingConfig.cropZoneMode,
    ],
  );

  // =========================================================================
  // BLOQUE 7: Motor Hidráulico de Riego + Ingeniería Estructural Avanzada
  // =========================================================================
  const handleChangeIrrigationConfig = useCallback((patch: Partial<IrrigationConfig>) => {
    setIrrigationConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleChangeEngineeringConfig = useCallback(
    (patch: Partial<StructuralEngineeringConfig>) => {
      if (patch.windSpeedKmh !== undefined) {
        setHasManualWindOverride(true);
      }
      setEngineeringConfig((prev) => ({ ...prev, ...patch }));
    },
    [],
  );

  // Sincronizar velocidad de viento con ráfaga histórica del Bloque 6 si el usuario no la modificó manualmente
  useEffect(() => {
    const histWind = climateData?.historical?.maxHistoricalWindKmh;
    if (hasManualWindOverride || !histWind || histWind <= 0) return;
    setEngineeringConfig((prev) => ({
      ...prev,
      windSpeedKmh: Math.min(90, Math.max(15, Math.round(histWind))),
    }));
  }, [climateData?.historical?.maxHistoricalWindKmh, hasManualWindOverride]);

  const handleApplyCropIrrigationPreset = useCallback(() => {
    const preset = getRecommendedCropIrrigationPreset(
      plantingConfig.cropProfileId,
      climateData?.historical?.annualAvgTempC,
      climateData?.historical?.annualPrecipMm,
    );
    setIrrigationConfig((prev) => ({
      ...prev,
      litersPerPlantDay: preset.litersPerPlantDay,
      emittersPerPlant: preset.emittersPerPlant,
      emitterFlowLph: preset.emitterFlowLph,
    }));
  }, [
    climateData?.historical?.annualAvgTempC,
    climateData?.historical?.annualPrecipMm,
    plantingConfig.cropProfileId,
  ]);

  const handlePlaceTankAt = useCallback((pos: Point2D) => {
    setIrrigationConfig((prev) => ({ ...prev, waterSourcePos: pos }));
    setShowIrrigationNetwork(true);
    setIsPlacingTank(false);
  }, []);

  const irrigationDesign = useMemo(
    () =>
      computeIrrigationDesign(
        irrigationConfig,
        vertices,
        metrics.centroid,
        frame,
        plantingLayout,
        resolvedSlopeConfig,
      ),
    [frame, irrigationConfig, metrics.centroid, plantingLayout, resolvedSlopeConfig, vertices],
  );

  const structuralEngineering = useMemo(
    () => computeStructuralEngineering(structure, engineeringConfig),
    [engineeringConfig, structure],
  );

  // =========================================================================
  // BLOQUE 8: Crecimiento Fenológico 3D (Mes 0–24), Flujo de Caja / ROI y .ics
  // =========================================================================
  const activeGrowthCropId = useMemo(
    () =>
      resolveGrowthCropId(
        plantingConfig.cropProfileId,
        plantingConfig.cropZoneMode,
        suitabilityReport.altitudeMsnm,
      ),
    [plantingConfig.cropProfileId, plantingConfig.cropZoneMode, suitabilityReport.altitudeMsnm],
  );

  const suggestedClimateDelayPercent = useMemo(() => {
    const ev = suitabilityReport.activeEvaluation;
    const hasColdFinding = ev.findings.some(
      (f) =>
        (f.factor === 'altitude' || f.factor === 'temperature') &&
        (f.severity === 'danger' || f.severity === 'warning') &&
        (f.title.toLowerCase().includes('fría') ||
          f.title.toLowerCase().includes('fresca') ||
          f.title.toLowerCase().includes('límite') ||
          f.title.toLowerCase().includes('fuera de piso')),
    );
    if (ev.level === 'high-risk' && hasColdFinding) return 20;
    if (hasColdFinding) return 15;
    return 0;
  }, [suitabilityReport.activeEvaluation]);

  const effectiveClimateDelayPercent = climateDelayOverride ?? suggestedClimateDelayPercent;

  const growthState = useMemo(
    () => evaluateCropGrowthAtMonth(activeGrowthCropId, growthMonth, effectiveClimateDelayPercent),
    [activeGrowthCropId, effectiveClimateDelayPercent, growthMonth],
  );

  const activePlantPositions = useMemo(
    () => plantingLayout.plants.filter((p) => p.active).map((p) => p.pos),
    [plantingLayout.plants],
  );

  const canopyAudit = useMemo(
    () =>
      auditCanopyClosureAtMonth(
        activeGrowthCropId,
        growthMonth,
        activePlantPositions,
        plantingLayout.config.canopyRadiusM,
        metrics.areaM2,
        effectiveClimateDelayPercent,
      ),
    [
      activeGrowthCropId,
      activePlantPositions,
      effectiveClimateDelayPercent,
      growthMonth,
      metrics.areaM2,
      plantingLayout.config.canopyRadiusM,
    ],
  );

  const handleChangeCashFlowConfig = useCallback((patch: Partial<CashFlowConfig>) => {
    setCashFlowConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  // CAPEX conectado automáticamente al BOM real + presupuesto de riego en la moneda elegida
  const liveCapexBreakdown = useMemo(() => {
    const bom = computeBillOfMaterials(plantingLayout, structure);
    const cur = cashFlowConfig.currency;
    const baseBudget = computeProjectBudget(
      bom,
      metrics.areaM2,
      cur,
      cur === 'COP' ? DEFAULT_UNIT_PRICES_COP : DEFAULT_UNIT_PRICES_USD,
    );
    const irBudget = computeIrrigationBudget(
      irrigationDesign.bom,
      cur,
      cur === 'COP' ? DEFAULT_IRRIGATION_PRICES_COP : DEFAULT_IRRIGATION_PRICES_USD,
    );
    const totalCapex =
      baseBudget.totalCost + (cashFlowConfig.includeIrrigationInCapex ? irBudget.totalCost : 0);
    return {
      structureCapex: baseBudget.totalCost,
      irrigationCapex: irBudget.totalCost,
      totalCapex,
    };
  }, [
    cashFlowConfig.currency,
    cashFlowConfig.includeIrrigationInCapex,
    irrigationDesign.bom,
    metrics.areaM2,
    plantingLayout,
    structure,
  ]);

  const cashFlowReport = useMemo(
    () =>
      computeCashFlowProjection({
        cropId: activeGrowthCropId,
        activePlantsCount: plantingLayout.stats.activeCount,
        initialCapex: liveCapexBreakdown.totalCapex,
        config: cashFlowConfig,
        climateDelayPercent: effectiveClimateDelayPercent,
      }),
    [
      activeGrowthCropId,
      cashFlowConfig,
      effectiveClimateDelayPercent,
      liveCapexBreakdown.totalCapex,
      plantingLayout.stats.activeCount,
    ],
  );

  const isSmallPlot = useMemo(
    () => isSmallPlotForDem(metrics.bounds, metrics.areaM2),
    [metrics.areaM2, metrics.bounds],
  );

  // Sincronización automática del avance de obra (AR / 2D / Replanteo) en localStorage por lote
  const plotProgressFingerprint = useMemo(
    () => buildPlotProgressFingerprint(vertices),
    [vertices],
  );

  useEffect(() => {
    setFieldProgress(loadFieldProgress(plotProgressFingerprint));
  }, [plotProgressFingerprint]);

  const handleSetFieldWorkStatus = useCallback(
    (id: string, status: FieldWorkStatus, note?: string) => {
      setFieldProgress((prev) => {
        const next = updateFieldWorkEntry(prev, id, status, note);
        saveFieldProgress(plotProgressFingerprint, next);
        return next;
      });
    },
    [plotProgressFingerprint],
  );

  const handleAlignRowsToContour = useCallback((recommendedAngleDeg: number) => {
    setPlantingConfig((prev) => ({
      ...prev,
      rowAngleDeg: recommendedAngleDeg,
    }));
  }, []);

  const handleTogglePlantActive = useCallback((slotKey: string) => {
    setPlantOverrides((prev) => {
      const curr = prev[slotKey];
      const nextActive = !(curr?.active ?? true);
      return {
        ...prev,
        [slotKey]: { ...curr, active: nextActive },
      };
    });
  }, []);

  const handleMovePlantTo = useCallback(
    (slotKey: string, nextPos: Point2D) => {
      const plant = plantingLayout.plants.find((p) => p.slotKey === slotKey);
      if (!plant) return;
      const offsetX = Number((nextPos.x - plant.basePos.x).toFixed(3));
      const offsetY = Number((nextPos.y - plant.basePos.y).toFixed(3));
      setPlantOverrides((prev) => ({
        ...prev,
        [slotKey]: { ...prev[slotKey], offsetX, offsetY },
      }));
    },
    [plantingLayout.plants],
  );

  const handleNudgePlant = useCallback((slotKey: string, dxM: number, dyM: number) => {
    setPlantOverrides((prev) => {
      const curr = prev[slotKey];
      return {
        ...prev,
        [slotKey]: {
          ...curr,
          offsetX: Number(((curr?.offsetX ?? 0) + dxM).toFixed(3)),
          offsetY: Number(((curr?.offsetY ?? 0) + dyM).toFixed(3)),
        },
      };
    });
  }, []);

  const handleResetPlantOverride = useCallback((slotKey: string) => {
    setPlantOverrides((prev) => {
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
  }, []);

  const handleResetAllPlantOverrides = useCallback(() => {
    setPlantOverrides({});
  }, []);

  const handleSelectPlant = useCallback((slotKey: string | null) => {
    setSelectedPlantKey(slotKey);
    if (slotKey !== null) {
      setSelectedPostId(null);
      setSidebarTab('layout');
    }
  }, []);

  const handleSelectPost = useCallback((postId: string | null) => {
    setSelectedPostId(postId);
    if (postId !== null) {
      setSelectedPlantKey(null);
      setSidebarTab('structure');
    }
  }, []);

  const handleChangeStructureConfig = useCallback((patch: Partial<StructureConfig>) => {
    setStructureConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  // Handlers de realismo (Paso 5)
  const handleChangeSlopeConfig = useCallback((patch: Partial<TerrainSlopeConfig>) => {
    setSlopeConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleChangeSolarConfig = useCallback((patch: Partial<SolarConfig>) => {
    setSolarConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handlePlaceObstacleAt = useCallback(
    (pos: Point2D) => {
      if (!placingObstacleKind) return;
      setObstacles((prev) => [...prev, createObstacleRecord(placingObstacleKind, pos, prev.length)]);
      setPlacingObstacleKind(null);
    },
    [placingObstacleKind],
  );

  const handleQuickAddObstacle = useCallback(
    (kind: ObstacleKind) => {
      // Colocar ligeramente desplazado del centroide para no apilar obstáculos repetidos
      setObstacles((prev) => {
        const offset = (prev.length % 4) * 1.4 - 1.5;
        const pos = { x: metrics.centroid.x + offset, y: metrics.centroid.y + offset * 0.5 };
        return [...prev, createObstacleRecord(kind, pos, prev.length)];
      });
      setPlacingObstacleKind(null);
    },
    [metrics.centroid.x, metrics.centroid.y],
  );

  const handleMoveObstacleTo = useCallback((id: string, pos: Point2D) => {
    setObstacles((prev) => prev.map((o) => (o.id === id ? { ...o, pos } : o)));
  }, []);

  const handleUpdateObstacleRadius = useCallback((id: string, radiusM: number) => {
    setObstacles((prev) => prev.map((o) => (o.id === id ? { ...o, radiusM } : o)));
  }, []);

  const handleRemoveObstacle = useCallback((id: string) => {
    setObstacles((prev) => prev.filter((o) => o.id !== id));
  }, []);

  const handleResetAll = useCallback(() => {
    const fresh = createInitialGeoState();
    setPlotName(fresh.plotName);
    setIsSotaraExample(fresh.isSotaraExample);
    setVertexSeeds(fresh.vertexSeeds);
    setFrame(fresh.frame);
    setBaseLocalPoints(fresh.baseLocalPoints);
    setP4SouthOffsetM(fresh.p4SouthOffsetM);
    setIsTapeCalibrated(false);
    setPlantingConfig(DEFAULT_PLANTING_CONFIG);
    setPlantOverrides({});
    setStructureConfig(DEFAULT_STRUCTURE_CONFIG);
    setSlopeConfig(DEFAULT_SLOPE_CONFIG);
    demAbortRef.current?.abort();
    lastFetchedDemKeyRef.current = null;
    setDemLoading(false);
    setDemError(null);
    setDemDownloadFallbackUrl(null);
    setObstacles([]);
    setPlacingObstacleKind(null);
    setSolarConfig(DEFAULT_SOLAR_CONFIG);
    setIsSunPlaying(false);
    setSatAlignment(DEFAULT_SATELLITE_ALIGNMENT);
    setSelectedVertexIndex(null);
    setSelectedPlantKey(null);
    setSelectedPostId(null);
    setIoFeedback(null);
  }, []);

  const handleSaveConfigJson = useCallback(() => {
    const bom = computeBillOfMaterials(plantingLayout, structure);
    const payload: SavedProjectConfig & { summary: unknown } = {
      schemaVersion: 4,
      project: plotName,
      exportedAt: new Date().toISOString(),
      state: {
        plotName,
        isSotaraExample,
        vertexSeeds,
        frame,
        baseLocalPoints,
        p4SouthOffsetM,
        plantingConfig,
        plantOverrides,
        structureConfig,
        slopeConfig,
        obstacles,
        solarConfig,
        isTapeCalibrated,
        satAlignment,
        fieldProgress,
        irrigationConfig,
        engineeringConfig,
        cashFlowConfig,
        plantingDateIso,
      },
      summary: {
        areaM2: Number(metrics.areaM2.toFixed(2)),
        perimeterM: Number(metrics.perimeterM.toFixed(2)),
        activePlants: plantingLayout.stats.activeCount,
        totalPosts: structure.stats.totalPosts,
        bom,
        irrigation: {
          hydraulics: irrigationDesign.hydraulics,
          bom: irrigationDesign.bom,
        },
        structuralEngineering: {
          wireSpec: structuralEngineering.wireSpec.label,
          maxTensionKgf: structuralEngineering.maxTensionKgf,
          maxSagCm: structuralEngineering.maxSagCm,
          minSafetyFactor: structuralEngineering.minSafetyFactor,
          cuttingStock: structuralEngineering.cuttingStock,
        },
      },
    };

    void saveOrShareFile(
      `${slugifyFilename(plotName)}-config.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
    );

    setIoFeedback({
      kind: 'success',
      message: `Configuración completa guardada en ${slugifyFilename(plotName)}-config.json.`,
    });
  }, [
    baseLocalPoints,
    cashFlowConfig,
    engineeringConfig,
    fieldProgress,
    frame,
    irrigationConfig,
    isSotaraExample,
    isTapeCalibrated,
    metrics.areaM2,
    metrics.perimeterM,
    obstacles,
    p4SouthOffsetM,
    plantOverrides,
    plantingConfig,
    plantingDateIso,
    plantingLayout,
    plotName,
    satAlignment,
    slopeConfig,
    solarConfig,
    structure,
    structureConfig,
    vertexSeeds,
    irrigationDesign.bom,
    irrigationDesign.hydraulics,
    structuralEngineering.cuttingStock,
    structuralEngineering.maxSagCm,
    structuralEngineering.maxTensionKgf,
    structuralEngineering.minSafetyFactor,
    structuralEngineering.wireSpec.label,
  ]);

  const handleLoadConfigJson = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<SavedProjectConfig>;
        const st = parsed?.state;
        if (
          !st ||
          !st.frame ||
          !Array.isArray(st.baseLocalPoints) ||
          st.baseLocalPoints.length < 3 ||
          typeof st.p4SouthOffsetM !== 'number' ||
          !st.plantingConfig ||
          !st.structureConfig
        ) {
          throw new Error('El archivo no tiene el formato de configuración de Agro Terrain 3D.');
        }

        const loadedSeeds: GpsVertexSeed[] =
          Array.isArray(st.vertexSeeds) && st.vertexSeeds.length === st.baseLocalPoints.length
            ? st.vertexSeeds
            : st.baseLocalPoints.length === 4
              ? SOTARA_DEFAULT_VERTICES.map((v) => ({ ...v, gps: { ...v.gps } }))
              : st.baseLocalPoints.map((pt, idx) => ({
                  id: `P${idx + 1}`,
                  shortLabel: `Vértice ${idx + 1}`,
                  photoRef: `P${idx + 1}`,
                  cardinalHint: `P${idx + 1}`,
                  gps: localToGps(pt, st.frame),
                }));

        setPlotName(st.plotName ?? parsed.project ?? SOTARA_PLOT_METADATA.name);
        setIsSotaraExample(st.isSotaraExample ?? st.baseLocalPoints.length === 4);
        setVertexSeeds(loadedSeeds);
        setFrame(st.frame);
        setBaseLocalPoints(st.baseLocalPoints);
        setP4SouthOffsetM(st.p4SouthOffsetM);
        setPlantingConfig({ ...DEFAULT_PLANTING_CONFIG, ...st.plantingConfig });
        setPlantOverrides(st.plantOverrides ?? {});
        setStructureConfig({ ...DEFAULT_STRUCTURE_CONFIG, ...st.structureConfig });
        setSlopeConfig(st.slopeConfig ? { ...DEFAULT_SLOPE_CONFIG, ...st.slopeConfig } : DEFAULT_SLOPE_CONFIG);
        setObstacles(Array.isArray(st.obstacles) ? st.obstacles : []);
        setSolarConfig(st.solarConfig ? { ...DEFAULT_SOLAR_CONFIG, ...st.solarConfig } : DEFAULT_SOLAR_CONFIG);
        setIsTapeCalibrated(Boolean(st.isTapeCalibrated));
        setSatAlignment(
          st.satAlignment
            ? { ...DEFAULT_SATELLITE_ALIGNMENT, ...st.satAlignment }
            : DEFAULT_SATELLITE_ALIGNMENT,
        );
        if (st.fieldProgress && typeof st.fieldProgress === 'object') {
          setFieldProgress(st.fieldProgress);
        }
        if (st.irrigationConfig) {
          setIrrigationConfig({ ...DEFAULT_IRRIGATION_CONFIG, ...st.irrigationConfig });
        }
        if (st.engineeringConfig) {
          setEngineeringConfig({ ...DEFAULT_ENGINEERING_CONFIG, ...st.engineeringConfig });
        }
        if (st.cashFlowConfig) {
          setCashFlowConfig((prev) => ({ ...prev, ...st.cashFlowConfig }));
        }
        if (typeof st.plantingDateIso === 'string' && st.plantingDateIso.length >= 8) {
          setPlantingDateIso(st.plantingDateIso);
        }
        setSelectedVertexIndex(null);
        setSelectedPlantKey(null);
        setSelectedPostId(null);

        setIoFeedback({
          kind: 'success',
          message: `Configuración "${file.name}" cargada correctamente.`,
        });
      } catch (err) {
        setIoFeedback({
          kind: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'No se pudo leer el archivo JSON de configuración.',
        });
      }
    };
    reader.onerror = () => {
      setIoFeedback({
        kind: 'error',
        message: 'Error al leer el archivo seleccionado.',
      });
    };
    reader.readAsText(file);
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!installPromptEvent) return;
    try {
      await installPromptEvent.prompt();
      await installPromptEvent.userChoice;
    } finally {
      setInstallPromptEvent(null);
    }
  }, [installPromptEvent]);

  const buildCurrentScenarioRecord = useCallback(
    (id: string, name: string): StoredProject => ({
      id,
      name,
      updatedAt: new Date().toISOString(),
      meta: {
        vertexCount: vertices.length,
        areaM2: metrics.areaM2,
        cropName: plantingConfig.cropName ?? 'Maracuyá',
        activePlants: plantingLayout.stats.activeCount,
        totalPosts: structure.stats.totalPosts,
      },
      state: {
        plotName: name,
        isSotaraExample,
        vertexSeeds,
        frame,
        baseLocalPoints,
        p4SouthOffsetM,
        plantingConfig,
        customCrops,
        plantOverrides,
        structureConfig,
        slopeConfig,
        obstacles,
        solarConfig,
        isTapeCalibrated,
        satAlignment,
        fieldProgress,
        irrigationConfig,
        engineeringConfig,
        cashFlowConfig,
        plantingDateIso,
      },
    }),
    [
      baseLocalPoints,
      cashFlowConfig,
      customCrops,
      engineeringConfig,
      fieldProgress,
      frame,
      irrigationConfig,
      isSotaraExample,
      isTapeCalibrated,
      metrics.areaM2,
      obstacles,
      p4SouthOffsetM,
      plantOverrides,
      plantingConfig,
      plantingDateIso,
      plantingLayout.stats.activeCount,
      satAlignment,
      slopeConfig,
      solarConfig,
      structure.stats.totalPosts,
      structureConfig,
      vertexSeeds,
      vertices.length,
    ],
  );

  // Auto-guardado offline con debounce (1.5 s) en IndexedDB / localStorage
  useEffect(() => {
    if (!hasHydratedDbRef.current || !activePlotId) return;
    setAutoSaveStatus('saving');
    const timer = window.setTimeout(() => {
      const record = buildCurrentScenarioRecord(activePlotId, plotName);
      void saveProject(record).then((updated) => {
        setStoredPlots(updated);
        setAutoSaveStatus('saved');
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [activePlotId, buildCurrentScenarioRecord, plotName]);

  const handleSaveOverwritePlot = useCallback(async () => {
    const id = activePlotId ?? `plot-${Date.now()}`;
    const existing = storedPlots.find((p) => p.id === id);
    const name = existing?.name ?? plotName;
    const record = buildCurrentScenarioRecord(id, name);
    const updated = await saveProject(record);
    setStoredPlots(updated);
    setActivePlotId(id);
    setLastActiveProjectId(id);
    setPlotName(name);
    setAutoSaveStatus('saved');
  }, [activePlotId, buildCurrentScenarioRecord, plotName, storedPlots]);

  const handleSaveAsNewPlot = useCallback(
    async (name: string) => {
      const id = `plot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const record = buildCurrentScenarioRecord(id, name);
      const updated = await saveProject(record);
      setStoredPlots(updated);
      setActivePlotId(id);
      setLastActiveProjectId(id);
      setPlotName(name);
      setAutoSaveStatus('saved');
    },
    [buildCurrentScenarioRecord],
  );

  const handleOpenPlot = useCallback(
    (scenario: StoredProject) => {
      applyScenarioState(scenario.state);
      setActivePlotId(scenario.id);
      setLastActiveProjectId(scenario.id);
      setAutoSaveStatus('saved');
      setIoFeedback({ kind: 'success', message: `${t('pmLoadedToast')} (${scenario.name})` });
    },
    [applyScenarioState, t],
  );

  const handleDuplicatePlot = useCallback(async (scenario: StoredProject) => {
    const copyName = `${scenario.name} (Copia)`;
    const copy: StoredProject = {
      ...scenario,
      id: `plot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: copyName,
      updatedAt: new Date().toISOString(),
      state: {
        ...scenario.state,
        plotName: copyName,
      },
    };
    const updated = await saveProject(copy);
    setStoredPlots(updated);
  }, []);

  const handleRenamePlot = useCallback(
    async (id: string, nextName: string) => {
      const target = storedPlots.find((p) => p.id === id);
      if (!target) return;
      const renamed: StoredProject = {
        ...target,
        name: nextName,
        updatedAt: new Date().toISOString(),
        state: {
          ...target.state,
          plotName: nextName,
        },
      };
      const updated = await saveProject(renamed);
      setStoredPlots(updated);
      if (id === activePlotId) {
        setPlotName(nextName);
      }
    },
    [activePlotId, storedPlots],
  );

  const handleDeletePlot = useCallback(
    async (id: string) => {
      const updated = await deleteProject(id);
      setStoredPlots(updated);
      if (activePlotId === id) {
        const nextActive = updated[0]?.id ?? null;
        setActivePlotId(nextActive);
        setLastActiveProjectId(nextActive);
      }
    },
    [activePlotId],
  );

  // =========================================================================
  // BLOQUE 9: Exportadores de Ingeniería Unificados (PDF, DXF, GeoJSON, KML, CSV, ICS)
  // =========================================================================
  const buildEngineeringSnapshot = useCallback(
    (
      plan2dPngDataUrl?: string | null,
      scene3dPngDataUrl?: string | null,
    ): EngineeringProjectSnapshot => {
      const bom = computeBillOfMaterials(plantingLayout, structure);
      const cur = cashFlowConfig.currency;
      const budget = computeProjectBudget(
        bom,
        metrics.areaM2,
        cur,
        cur === 'COP' ? DEFAULT_UNIT_PRICES_COP : DEFAULT_UNIT_PRICES_USD,
      );
      const irBudget = computeIrrigationBudget(
        irrigationDesign.bom,
        cur,
        cur === 'COP' ? DEFAULT_IRRIGATION_PRICES_COP : DEFAULT_IRRIGATION_PRICES_USD,
      );
      const stakingTable = computeStakingTable(vertices, frame, plantingLayout, structure);
      const calendarTasks = generateAgronomicCalendar({
        plantingDateIso,
        cropId: activeGrowthCropId,
        cropName: plantingConfig.cropName ?? growthState.cropName,
        plotName,
        activePlantsCount: plantingLayout.stats.activeCount,
        totalPostsCount: structure.stats.totalPosts,
        hasOverheadStructure: structuralEngineering.hasOverheadStructure,
        includeIrrigation: cashFlowConfig.includeIrrigationInCapex || showIrrigationNetwork,
        climateDelayPercent: effectiveClimateDelayPercent,
        recommendedPruningMonth: canopyAudit.recommendedPruningMonth,
      });

      return {
        plotName,
        exportedAt: new Date().toISOString(),
        lang,
        vertices,
        metrics,
        frame,
        slopeConfig: resolvedSlopeConfig,
        plantingLayout,
        structure,
        bom,
        budget,
        stakingTable,
        fieldProgress,
        contourAnalysis,
        flowAnalysis,
        climate: climateData,
        suitability: suitabilityReport,
        irrigation: irrigationDesign,
        irrigationBudget: irBudget,
        includeIrrigationInBudget: cashFlowConfig.includeIrrigationInCapex,
        showIrrigationInCad: showIrrigationNetwork,
        engineering: structuralEngineering,
        cashFlowReport,
        calendarTasks,
        plan2dPngDataUrl: plan2dPngDataUrl ?? null,
        scene3dPngDataUrl: scene3dPngDataUrl ?? null,
      };
    },
    [
      activeGrowthCropId,
      canopyAudit.recommendedPruningMonth,
      cashFlowConfig.currency,
      cashFlowConfig.includeIrrigationInCapex,
      cashFlowReport,
      climateData,
      contourAnalysis,
      effectiveClimateDelayPercent,
      fieldProgress,
      flowAnalysis,
      frame,
      growthState.cropName,
      irrigationDesign,
      lang,
      metrics,
      plantingConfig.cropName,
      plantingDateIso,
      plantingLayout,
      plotName,
      resolvedSlopeConfig,
      showIrrigationNetwork,
      structuralEngineering,
      structure,
      suitabilityReport,
      vertices,
    ],
  );

  const handleExportPdfReport = useCallback(async () => {
    setIsExportingPdf(true);
    try {
      const { downloadTechnicalPdf, rasterizeSvgElementToPng } = await import(
        './export/pdfReportExporter'
      );
      const svgEl = svg2dGetterRef.current?.() ?? null;
      const plan2dPng = await rasterizeSvgElementToPng(svgEl, 1400, 960);
      const scene3dPng = scene3dCaptureRef.current?.() ?? null;
      const snapshot = buildEngineeringSnapshot(plan2dPng, scene3dPng);
      downloadTechnicalPdf(snapshot);
      setIoFeedback({
        kind: 'success',
        message: `Reporte técnico PDF generado: reporte-tecnico-${slugifyFilename(plotName)}.pdf`,
      });
    } catch (err) {
      setIoFeedback({
        kind: 'error',
        message:
          err instanceof Error ? err.message : 'No se pudo generar el reporte técnico PDF.',
      });
    } finally {
      setIsExportingPdf(false);
    }
  }, [buildEngineeringSnapshot, plotName]);

  const handleExportDxf = useCallback(() => {
    const snapshot = buildEngineeringSnapshot();
    downloadDxfFile(snapshot);
    setIoFeedback({
      kind: 'success',
      message: `Plano CAD exportado: ${slugifyFilename(plotName)}.dxf`,
    });
  }, [buildEngineeringSnapshot, plotName]);

  const handleExportGeoJson = useCallback(() => {
    const snapshot = buildEngineeringSnapshot();
    downloadGeoJsonFile(snapshot);
    setIoFeedback({
      kind: 'success',
      message: `Capa GIS exportada: ${slugifyFilename(plotName)}.geojson`,
    });
  }, [buildEngineeringSnapshot, plotName]);

  const handleExportKml = useCallback(() => {
    const kml = serializePolygonToKml(
      vertices.map((v) => v.gps),
      {
        name: plotName,
        areaM2: metrics.areaM2,
        vertexIds: vertices.map((v) => v.id),
      },
    );
    void saveOrShareFile(
      `${slugifyFilename(plotName)}.kml`,
      kml,
      'application/vnd.google-earth.kml+xml;charset=utf-8',
    );
    setIoFeedback({
      kind: 'success',
      message: `Archivo KML exportado: ${slugifyFilename(plotName)}.kml`,
    });
  }, [metrics.areaM2, plotName, vertices]);

  const handleExportCsv = useCallback(() => {
    const staking = computeStakingTable(vertices, frame, plantingLayout, structure);
    const csv = appendIrrigationAndCuttingToCsv(
      generateStakingCsv(staking.rows),
      irrigationDesign,
      structuralEngineering,
    );
    void saveOrShareFile(
      `${slugifyFilename(plotName)}-replanteo.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    setIoFeedback({
      kind: 'success',
      message: `Tabla de replanteo exportada: ${slugifyFilename(plotName)}-replanteo.csv`,
    });
  }, [frame, irrigationDesign, plantingLayout, plotName, structuralEngineering, structure, vertices]);

  const handleExportIcs = useCallback(() => {
    const tasks = generateAgronomicCalendar({
      plantingDateIso,
      cropId: activeGrowthCropId,
      cropName: plantingConfig.cropName ?? growthState.cropName,
      plotName,
      activePlantsCount: plantingLayout.stats.activeCount,
      totalPostsCount: structure.stats.totalPosts,
      hasOverheadStructure: structuralEngineering.hasOverheadStructure,
      includeIrrigation: cashFlowConfig.includeIrrigationInCapex || showIrrigationNetwork,
      climateDelayPercent: effectiveClimateDelayPercent,
      recommendedPruningMonth: canopyAudit.recommendedPruningMonth,
    });
    const ics = buildIcsCalendar(tasks, plotName);
    void saveOrShareFile(
      `calendario-${activeGrowthCropId}.ics`,
      ics,
      'text/calendar;charset=utf-8',
    );
    setIoFeedback({
      kind: 'success',
      message: `Calendario exportado: calendario-${activeGrowthCropId}.ics`,
    });
  }, [
    activeGrowthCropId,
    canopyAudit.recommendedPruningMonth,
    cashFlowConfig.includeIrrigationInCapex,
    effectiveClimateDelayPercent,
    growthState.cropName,
    plantingConfig.cropName,
    plantingDateIso,
    plantingLayout.stats.activeCount,
    plotName,
    showIrrigationNetwork,
    structuralEngineering.hasOverheadStructure,
    structure.stats.totalPosts,
  ]);

  const handleApplyArCapturedPolygon = useCallback(
    (
      seeds: GpsVertexSeed[],
      vertexElevationsM: Record<string, number>,
      nextName: string,
    ) => {
      handleApplyCustomTerrain(seeds, nextName);
      setSlopeConfig((prev) => ({
        ...prev,
        mode: 'manual',
        sourceId: 'manual',
        manualSubMode: 'field',
        demGrid: null,
        fieldCalibration: {
          vertexElevationsM: { ...vertexElevationsM },
          internalPoints: [],
        },
      }));
    },
    [handleApplyCustomTerrain],
  );

  const handleApplyArMeasuredSlope = useCallback((slopeDeg: number, fallAzimuthDeg: number) => {
    setSlopeConfig((prev) => ({
      ...prev,
      mode: 'manual',
      sourceId: 'manual',
      manualSubMode: 'global',
      slopeDeg,
      fallAzimuthDeg,
      demGrid: null,
    }));
  }, []);

  const engineeringExports = useMemo<EngineeringExportHandlers>(
    () => ({
      onExportPdf: handleExportPdfReport,
      onExportDxf: handleExportDxf,
      onExportGeoJson: handleExportGeoJson,
      onExportKml: handleExportKml,
      onExportCsv: handleExportCsv,
      onExportIcs: handleExportIcs,
      onExportJson: handleSaveConfigJson,
      onImportJson: handleLoadConfigJson,
      isExportingPdf,
    }),
    [
      handleExportCsv,
      handleExportDxf,
      handleExportGeoJson,
      handleExportIcs,
      handleExportKml,
      handleExportPdfReport,
      handleLoadConfigJson,
      handleSaveConfigJson,
      isExportingPdf,
    ],
  );

  return (
    <div
      className={`flex h-[100dvh] flex-col overflow-hidden print:h-auto print:overflow-visible print:bg-white ${
        viewMode === 'ar' ? 'bg-transparent' : 'bg-[var(--bg-app)] text-[var(--text-primary)]'
      }`}
    >
      <HeaderBar
        plotName={plotName}
        vertexCount={vertices.length}
        isSotaraExample={isSotaraExample}
        savedPlotsCount={storedPlots.length}
        autoSaveStatus={autoSaveStatus}
        isOffline={isOffline}
        canInstallPwa={installPromptEvent !== null}
        onInstallPwa={handleInstallPwa}
        onOpenPlotManager={() => setIsPlotManagerOpen(true)}
        onOpenApiKeys={() => setIsApiKeysOpen(true)}
        onOpenDefineTerrain={() => setIsDefineTerrainOpen(true)}
        onOpenFinance={() => {
          setGrowthFinanceTab('finance');
          setIsGrowthFinanceOpen(true);
        }}
        onOpenHydrologyClimate={() => setIsHydrologyClimateOpen(true)}
        onOpenEngineering={() => {
          setEngineeringModalTab('irrigation');
          setIsEngineeringModalOpen(true);
        }}
        onToggleMobileSidebar={() => setIsMobileSidebarOpen((v) => !v)}
        isMobileSidebarOpen={isMobileSidebarOpen}
        isFinanceOpen={isGrowthFinanceOpen}
        radarSlot={
          <CoverageRadarWidget
            report={radarReport}
            isScanning={radarScanning}
            isSmallPlot={isSmallPlot}
            centroidGps={plotCentroidGps}
            activeSatelliteId={activeSatelliteId}
            apiKeyVersion={apiKeyVersion}
            onSelectSatelliteLayer={setActiveSatelliteId}
            onOpenApiKeys={() => setIsApiKeysOpen(true)}
            onRescan={() => void triggerRadarScan(true)}
          />
        }
        climateSlot={
          <ClimateHeaderPill
            climate={climateData}
            climateLoading={climateLoading}
            suitability={suitabilityReport}
            atRiskPlantsCount={flowAnalysis.atRiskPlantIds.length}
            onClick={() => setIsHydrologyClimateOpen(true)}
          />
        }
        engineeringSlot={
          <EngineeringHeaderPill
            irrigation={irrigationDesign}
            engineering={structuralEngineering}
            showIrrigationNetwork={showIrrigationNetwork}
            onClick={() => {
              setEngineeringModalTab('irrigation');
              setIsEngineeringModalOpen(true);
            }}
          />
        }
        financeSlot={
          <FinanceHeaderPill
            report={cashFlowReport}
            onClick={() => {
              setGrowthFinanceTab('finance');
              setIsGrowthFinanceOpen(true);
            }}
          />
        }
        onLoadSotaraExample={handleResetAll}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((v) => !v)}
        showDiagonals={showDiagonals}
        onToggleDiagonals={() => setShowDiagonals((v) => !v)}
        showGpsReference={showGpsReference}
        onToggleGpsReference={() => setShowGpsReference((v) => !v)}
        showPlants={showPlants}
        onTogglePlants={() => setShowPlants((v) => !v)}
        showCanopies={showCanopies}
        onToggleCanopies={() => setShowCanopies((v) => !v)}
        showStructure={showStructure}
        onToggleStructure={() => setShowStructure((v) => !v)}
        snapStepM={snapStepM}
        onChangeSnapStep={setSnapStepM}
        onResetAll={handleResetAll}
        onExportJson={handleSaveConfigJson}
        engineeringExports={engineeringExports}
      />

      {viewMode === 'ar' ? (
        <main className="min-h-0 flex-1">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center bg-[#111312] text-xs font-medium text-[#ECEEEB]">
                Iniciando módulo AR...
              </div>
            }
          >
            <ArFieldView
              plotName={plotName}
              vertices={vertices}
              metrics={metrics}
              frame={frame}
              plantingLayout={plantingLayout}
              structure={structure}
              slopeConfig={resolvedSlopeConfig}
              fieldProgress={fieldProgress}
              onSetFieldWorkStatus={(id, status) => handleSetFieldWorkStatus(id, status)}
              onApplyCapturedPolygon={handleApplyArCapturedPolygon}
              onApplyMeasuredSlope={handleApplyArMeasuredSlope}
              onExitArView={() =>
                setViewMode(typeof window !== 'undefined' && window.innerWidth < 768 ? '2d' : 'split')
              }
            />
          </Suspense>
        </main>
      ) : viewMode === 'staking' ? (
        <main className="min-h-0 flex-1 print:block">
          <StakingAndBomView
            vertices={vertices}
            metrics={metrics}
            frame={frame}
            plantingLayout={plantingLayout}
            structure={structure}
            irrigation={irrigationDesign}
            engineering={structuralEngineering}
            fieldProgress={fieldProgress}
            onSetFieldWorkStatus={(id, status) => handleSetFieldWorkStatus(id, status)}
            onSaveConfigJson={handleSaveConfigJson}
            onLoadConfigJson={handleLoadConfigJson}
            ioFeedback={ioFeedback}
          />
        </main>
      ) : (
        <main className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
          <ControlSidebar
            isMobileOpen={isMobileSidebarOpen}
            onCloseMobile={() => setIsMobileSidebarOpen(false)}
            activeTab={sidebarTab}
            onChangeTab={setSidebarTab}
            isSotaraExample={isSotaraExample}
            onOpenDefineTerrain={() => setIsDefineTerrainOpen(true)}
            onLoadSotaraExample={handleResetAll}
            vertices={vertices}
            metrics={metrics}
            rawAreaM2={rawAreaM2}
            p4SouthOffsetM={p4SouthOffsetM}
            onChangeP4SouthOffset={setP4SouthOffsetM}
            selectedVertexIndex={selectedVertexIndex}
            onSelectVertex={setSelectedVertexIndex}
            onEditVertexLocal={handleUpdateVertexLocal}
            onEditVertexGps={handleUpdateVertexGps}
            onEditEdgeLength={handleEditEdgeLength}
            onApplyTriangulation={handleApplyTriangulation}
            isFrameAlignedToP1P2={isFrameAlignedToP1P2}
            onRealignFrameToP1P2={handleRealignFrameToP1P2}
            plantingConfig={plantingConfig}
            plantingLayout={plantingLayout}
            selectedPlant={selectedPlant}
            customCrops={customCrops}
            onSelectCropProfile={handleSelectCropProfile}
            onAddCustomCrop={handleAddCustomCrop}
            onChangePlantingConfig={handleChangePlantingConfig}
            onTogglePlantActive={handleTogglePlantActive}
            onNudgePlant={handleNudgePlant}
            onResetPlantOverride={handleResetPlantOverride}
            onResetAllPlantOverrides={handleResetAllPlantOverrides}
            structureConfig={structureConfig}
            structure={structure}
            selectedPostId={selectedPostId}
            onSelectPost={handleSelectPost}
            onChangeStructureConfig={handleChangeStructureConfig}
            slopeConfig={resolvedSlopeConfig}
            onChangeSlopeConfig={handleChangeSlopeConfig}
            onSelectElevationSource={handleSelectElevationSource}
            onChangeDemSmoothing={handleChangeDemSmoothing}
            onOpenApiKeys={() => setIsApiKeysOpen(true)}
            demLoading={demLoading}
            demError={demError}
            erosion={erosion}
            onAlignRowsToContour={handleAlignRowsToContour}
            obstacles={obstacles}
            placingObstacleKind={placingObstacleKind}
            onChangePlacingObstacleKind={setPlacingObstacleKind}
            onQuickAddObstacle={handleQuickAddObstacle}
            onUpdateObstacleRadius={handleUpdateObstacleRadius}
            onRemoveObstacle={handleRemoveObstacle}
            solarConfig={solarConfig}
            onChangeSolarConfig={handleChangeSolarConfig}
            solarPos={solarPos}
            solarExposure={solarExposure}
            isSunPlaying={isSunPlaying}
            onToggleSunPlaying={() => setIsSunPlaying((v) => !v)}
            isTapeCalibrated={isTapeCalibrated}
            contourAnalysis={contourAnalysis}
            flowAnalysis={flowAnalysis}
            rowAlignment={rowAlignment}
            waterLayers={waterLayers}
            onChangeWaterLayers={handleChangeWaterLayers}
            onOpenHydrologyClimate={() => setIsHydrologyClimateOpen(true)}
            engineering={structuralEngineering}
            onOpenEngineeringModal={() => {
              setEngineeringModalTab('structure');
              setIsEngineeringModalOpen(true);
            }}
          />

          <section className="flex min-h-0 min-w-0 flex-1 flex-col xl:flex-row">
            {viewMode !== '3d' && (
              <div
                className={`flex min-h-0 min-w-0 flex-1 flex-col ${
                  viewMode === 'split'
                    ? 'border-b border-[var(--border-hairline)] xl:border-r xl:border-b-0'
                    : ''
                }`}
              >
                {/* Barra GIS superior del panel 2D en escritorio (>=768px); en móvil el selector flotante de Capas siempre está visible */}
                <div className="hidden shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 md:flex">
                  <div className="flex items-center gap-2">
                    <div className="flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px] font-medium">
                      <button
                        type="button"
                        onClick={() => setMode2D('cad')}
                        className={`rounded-[4px] px-2.5 py-0.5 transition ${
                          mode2D === 'cad'
                            ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-float)]'
                            : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t('cadPlan')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode2D('satellite')}
                        className={`rounded-[4px] px-2.5 py-0.5 transition ${
                          mode2D === 'satellite'
                            ? 'border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-semibold text-[var(--text-primary)] shadow-[var(--shadow-float)]'
                            : 'border border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t('satelliteMap')}
                      </button>
                    </div>

                    {/* Toggles de capas CAD/GIS agrupados en la barra del lienzo */}
                    <div className="hidden items-center gap-1 border-l border-[var(--border-hairline)] pl-2 md:flex">
                      <button
                        type="button"
                        onClick={() => setShowStructure((v) => !v)}
                        title="Postes, tensores y cables"
                        className="inline-flex h-7 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium transition"
                        style={
                          showStructure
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
                        <Construction size={13} strokeWidth={1.65} />
                        <span className="hidden 2xl:inline">Estructura</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPlants((v) => !v)}
                        title="Plantas numeradas"
                        className="inline-flex h-7 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium transition"
                        style={
                          showPlants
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
                        <Sprout size={13} strokeWidth={1.65} />
                        <span className="hidden 2xl:inline">Plantas</span>
                      </button>
                      <button
                        type="button"
                        disabled={!showPlants}
                        onClick={() => setShowCanopies((v) => !v)}
                        title="Radios de copa adulta"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border transition disabled:opacity-40"
                        style={
                          showPlants && showCanopies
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
                        <CircleDot size={13} strokeWidth={1.65} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowGrid((v) => !v)}
                        title="Cuadrícula de 1 metro"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border transition"
                        style={
                          showGrid
                            ? {
                                borderColor: 'var(--border-strong)',
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-primary)',
                              }
                            : {
                                borderColor: 'var(--border-hairline)',
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--text-secondary)',
                              }
                        }
                      >
                        <Grid size={13} strokeWidth={1.65} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowGpsReference((v) => !v)}
                        title="Referencia GPS original"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border transition"
                        style={
                          showGpsReference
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
                        <span className="h-2.5 w-2.5 rounded-full border border-dashed border-current" />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <WaterLayersToolbar
                      compact
                      layers={waterLayers}
                      onChangeLayers={handleChangeWaterLayers}
                      contourAnalysis={contourAnalysis}
                      rowAlignment={rowAlignment}
                      onAlignRowsToContour={handleAlignRowsToContour}
                      atRiskPlantsCount={flowAnalysis.atRiskPlantIds.length}
                    />
                    <button
                      type="button"
                      onClick={() => setShowIrrigationNetwork((v) => !v)}
                      title="Mostrar/ocultar Red de Riego por Goteo en 2D y 3D"
                      className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
                      style={
                        showIrrigationNetwork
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
                      <Droplets size={13} strokeWidth={1.65} />
                      <span>Riego</span>
                    </button>
                    {showIrrigationNetwork && (
                      <button
                        type="button"
                        onClick={() => setIsPlacingTank((v) => !v)}
                        title="Haz clic en el mapa para mover la ubicación del tanque / toma de agua"
                        className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition"
                        style={
                          isPlacingTank
                            ? {
                                borderColor: 'var(--text-primary)',
                                backgroundColor: 'var(--text-primary)',
                                color: 'var(--bg-surface)',
                              }
                            : {
                                borderColor: 'var(--accent-water)',
                                backgroundColor: 'var(--bg-surface)',
                                color: 'var(--accent-water)',
                              }
                        }
                      >
                        <MapPin size={13} strokeWidth={1.65} />
                        <span>{isPlacingTank ? 'Cancelar' : 'Ubicar tanque'}</span>
                      </button>
                    )}
                  </div>

                  <span className="font-data hidden text-[11px] text-[var(--text-secondary)] 2xl:inline">
                    {metrics.areaM2.toFixed(1)} m² · {plantingLayout.stats.activeCount} pl. ·{' '}
                    {structure.stats.totalPosts} postes
                  </span>
                </div>

                <div className="relative flex min-h-0 h-full w-full flex-1">
                  {mode2D === 'satellite' ? (
                    <SatelliteMap2D
                      plotName={plotName}
                      vertices={vertices}
                      metrics={metrics}
                      frame={frame}
                      plantingLayout={plantingLayout}
                      structure={structure}
                      obstacles={obstacles}
                      satAlignment={satAlignment}
                      onChangeSatAlignment={setSatAlignment}
                      activeSatelliteId={activeSatelliteId}
                      onChangeSatelliteId={(id) => {
                        setActiveSatelliteId(id);
                        setActiveMapBaseLayerId(id);
                      }}
                      activeBaseLayerId={activeMapBaseLayerId}
                      onChangeBaseLayerId={setActiveMapBaseLayerId}
                      onSwitchToCad={() => setMode2D('cad')}
                      onOpenApiKeys={() => setIsApiKeysOpen(true)}
                      apiKeyVersion={apiKeyVersion}
                      onEditVertexGps={handleUpdateVertexGps}
                      onAppendVertexGps={handleAppendVertexGps}
                      showPlants={showPlants}
                      showCanopies={showCanopies}
                      showStructure={showStructure}
                      contourAnalysis={contourAnalysis}
                      flowAnalysis={flowAnalysis}
                      waterLayers={waterLayers}
                      onChangeWaterLayers={handleChangeWaterLayers}
                      irrigation={irrigationDesign}
                      showIrrigationNetwork={showIrrigationNetwork}
                      onToggleIrrigationNetwork={() => setShowIrrigationNetwork((v) => !v)}
                      isPlacingTank={isPlacingTank}
                      onPlaceTankAt={handlePlaceTankAt}
                      unsafeSpanIds={structuralEngineering.unsafeSpanIds}
                      invalidateNonce={mapInvalidateNonce}
                    />
                  ) : (
                    <PlotCanvas2D
                      vertices={vertices}
                      rawGpsLocalPoints={rawGpsLocalPoints}
                      metrics={metrics}
                      frame={frame}
                      p4SouthOffsetM={p4SouthOffsetM}
                      selectedVertexIndex={selectedVertexIndex}
                      onSelectVertex={setSelectedVertexIndex}
                      onDragVertex={handleUpdateVertexLocal}
                      plantingLayout={plantingLayout}
                      selectedPlantKey={selectedPlantKey}
                      onSelectPlant={handleSelectPlant}
                      onTogglePlantActive={handleTogglePlantActive}
                      onMovePlantTo={handleMovePlantTo}
                      onResetPlantOverride={handleResetPlantOverride}
                      structure={structure}
                      selectedPostId={selectedPostId}
                      onSelectPost={handleSelectPost}
                      slopeConfig={resolvedSlopeConfig}
                      obstacles={obstacles}
                      placingObstacleKind={placingObstacleKind}
                      onPlaceObstacleAt={handlePlaceObstacleAt}
                      onMoveObstacleTo={handleMoveObstacleTo}
                      showGrid={showGrid}
                      showDiagonals={showDiagonals}
                      showGpsReference={showGpsReference}
                      showPlants={showPlants}
                      showCanopies={showCanopies}
                      showStructure={showStructure}
                      snapStepM={snapStepM}
                      fieldProgress={fieldProgress}
                      contourAnalysis={contourAnalysis}
                      flowAnalysis={flowAnalysis}
                      waterLayers={waterLayers}
                      irrigation={irrigationDesign}
                      showIrrigationNetwork={showIrrigationNetwork}
                      isPlacingTank={isPlacingTank}
                      onPlaceTankAt={handlePlaceTankAt}
                      unsafeSpanIds={structuralEngineering.unsafeSpanIds}
                      unsafePostIds={structuralEngineering.unsafePostIds}
                      apiKeyVersion={apiKeyVersion}
                      onSelectMapBase={handleSelectUnifiedMapBase}
                      onOpenApiKeys={() => setIsApiKeysOpen(true)}
                      onChangeWaterLayers={handleChangeWaterLayers}
                      onToggleIrrigationNetwork={() => setShowIrrigationNetwork((v) => !v)}
                      onRegisterSvgGetter={(getter) => {
                        svg2dGetterRef.current = getter;
                      }}
                    />
                  )}
                </div>
              </div>
            )}

            {viewMode !== '2d' && (
              <div className="relative min-h-0 flex-1">
                <TrellisScene3D
                  vertices={vertices}
                  metrics={metrics}
                  frame={frame}
                  plantingLayout={plantingLayout}
                  structure={structure}
                  slopeConfig={resolvedSlopeConfig}
                  onSelectElevationSource={handleSelectElevationSource}
                  onChangeSlopeConfig={handleChangeSlopeConfig}
                  onChangeDemSmoothing={handleChangeDemSmoothing}
                  onFetchOpenTopoDem={handleFetchOpenTopoDem}
                  onFetchUsgs3depDem={handleFetchUsgs3depDem}
                  onUpdateFieldVertexElevation={handleUpdateFieldVertexElevation}
                  onAddFieldInternalPoint={handleAddFieldInternalPoint}
                  onUpdateFieldInternalPoint={handleUpdateFieldInternalPoint}
                  onRemoveFieldInternalPoint={handleRemoveFieldInternalPoint}
                  localImport={localImport}
                  localImportProgress={localImportProgress}
                  onImportLocalFile={(file) => void handleImportLocalFile(file)}
                  onChangeLocalCrs={(code) => void handleChangeLocalCrs(code)}
                  onToggleLidarGroundOnly={handleToggleLidarGroundOnly}
                  onToggleLidarFilterOutliers={handleToggleLidarFilterOutliers}
                  onClearLocalFile={handleClearLocalFile}
                  onDownloadSampleXyz={handleDownloadSampleXyz}
                  onOpenApiKeys={() => setIsApiKeysOpen(true)}
                  demLoading={demLoading}
                  demError={demError}
                  demDownloadFallbackUrl={demDownloadFallbackUrl}
                  apiKeyVersion={apiKeyVersion}
                  openTopoQuotaVersion={openTopoQuotaVersion}
                  obstacles={obstacles}
                  solarConfig={solarConfig}
                  solarPos={solarPos}
                  satAlignment={satAlignment}
                  activeSatelliteId={activeSatelliteId}
                  onChangeSatelliteId={setActiveSatelliteId}
                  selectedPostId={selectedPostId}
                  onSelectPost={handleSelectPost}
                  isComputingWorker={isComputing}
                  lastComputeMs={lastComputeMs}
                  contourAnalysis={contourAnalysis}
                  flowAnalysis={flowAnalysis}
                  rowAlignment={rowAlignment}
                  waterLayers={waterLayers}
                  onChangeWaterLayers={handleChangeWaterLayers}
                  onAlignRowsToContour={handleAlignRowsToContour}
                  irrigation={irrigationDesign}
                  showIrrigationNetwork={showIrrigationNetwork}
                  onToggleIrrigationNetwork={() => setShowIrrigationNetwork((v) => !v)}
                  unsafeSpanIds={structuralEngineering.unsafeSpanIds}
                  unsafePostIds={structuralEngineering.unsafePostIds}
                  growthMonth={growthMonth}
                  onChangeGrowthMonth={setGrowthMonth}
                  growthState={growthState}
                  canopyAudit={canopyAudit}
                  onRegisterSnapshotCapture={(fn) => {
                    scene3dCaptureRef.current = fn;
                  }}
                />
              </div>
            )}
          </section>
        </main>
      )}
      <MobileBottomNav
        viewMode={viewMode}
        isFinanceOpen={isGrowthFinanceOpen}
        onChangeViewMode={(next) => {
          setIsGrowthFinanceOpen(false);
          setViewMode(next);
        }}
        onOpenFinance={() => {
          setGrowthFinanceTab('finance');
          setIsGrowthFinanceOpen(true);
        }}
      />
      <DefineTerrainModal
        isOpen={isDefineTerrainOpen}
        onClose={() => setIsDefineTerrainOpen(false)}
        currentVertices={vertices}
        currentPlotName={plotName}
        currentAreaM2={metrics.areaM2}
        activePlantsCount={plantingLayout.stats.activeCount}
        totalPostsCount={structure.stats.totalPosts}
        onApplyTerrain={handleApplyCustomTerrain}
        onLoadSotaraExample={handleResetAll}
      />
      <PlotManagerModal
        isOpen={isPlotManagerOpen}
        onClose={() => setIsPlotManagerOpen(false)}
        plots={storedPlots}
        activePlotId={activePlotId}
        currentPlotName={plotName}
        autoSaveStatus={autoSaveStatus}
        onSaveOverwriteCurrent={handleSaveOverwritePlot}
        onSaveAsNew={handleSaveAsNewPlot}
        onNewPlot={() => setIsDefineTerrainOpen(true)}
        onOpenPlot={handleOpenPlot}
        onDuplicatePlot={handleDuplicatePlot}
        onRenamePlot={handleRenamePlot}
        onDeletePlot={handleDeletePlot}
        exports={engineeringExports}
      />
      <ApiKeysModal
        isOpen={isApiKeysOpen}
        onClose={() => setIsApiKeysOpen(false)}
        onKeysChanged={() => {
          setApiKeyVersion((v) => v + 1);
          // Si MapTiler estaba activo (posiblemente en fallback), invalidar clave para refrescar
          if (resolveElevationSourceId(slopeConfig) === 'maptiler-rgb') {
            lastFetchedDemKeyRef.current = null;
            void runElevationFetch('maptiler-rgb', slopeConfig.demSmoothing ?? 0);
          }
        }}
      />
      <HydrologyClimateModal
        isOpen={isHydrologyClimateOpen}
        onClose={() => setIsHydrologyClimateOpen(false)}
        plotName={plotName}
        centroidGps={plotCentroidGps}
        contourAnalysis={contourAnalysis}
        flowAnalysis={flowAnalysis}
        rowAlignment={rowAlignment}
        waterLayers={waterLayers}
        onChangeWaterLayers={handleChangeWaterLayers}
        onAlignRowsToContour={handleAlignRowsToContour}
        climate={climateData}
        climateLoading={climateLoading}
        onRefreshClimate={() => void triggerClimateFetch(true)}
        suitability={suitabilityReport}
        onSelectCropProfile={handleSelectCropProfile}
      />
      <IrrigationEngineeringModal
        isOpen={isEngineeringModalOpen}
        initialTab={engineeringModalTab}
        onClose={() => setIsEngineeringModalOpen(false)}
        plotName={plotName}
        cropName={plantingConfig.cropName ?? 'Maracuyá'}
        irrigationConfig={irrigationConfig}
        onChangeIrrigationConfig={handleChangeIrrigationConfig}
        irrigation={irrigationDesign}
        showIrrigationNetwork={showIrrigationNetwork}
        onToggleIrrigationNetwork={() => setShowIrrigationNetwork((v) => !v)}
        onStartPlaceTankOnMap={() => {
          setShowIrrigationNetwork(true);
          setIsPlacingTank(true);
          if (viewMode === '3d') setViewMode('split');
        }}
        onApplyCropIrrigationPreset={handleApplyCropIrrigationPreset}
        engineeringConfig={engineeringConfig}
        onChangeEngineeringConfig={handleChangeEngineeringConfig}
        engineering={structuralEngineering}
        historicalMaxWindKmh={climateData?.historical?.maxHistoricalWindKmh ?? null}
      />
      <GrowthFinanceModal
        isOpen={isGrowthFinanceOpen}
        initialTab={growthFinanceTab}
        onClose={() => setIsGrowthFinanceOpen(false)}
        plotName={plotName}
        cropId={activeGrowthCropId}
        cropName={plantingConfig.cropName ?? growthState.cropName}
        activePlantsCount={plantingLayout.stats.activeCount}
        totalPostsCount={structure.stats.totalPosts}
        hasOverheadStructure={structuralEngineering.hasOverheadStructure}
        cashFlowConfig={cashFlowConfig}
        onChangeCashFlowConfig={handleChangeCashFlowConfig}
        cashFlowReport={cashFlowReport}
        structureCapex={liveCapexBreakdown.structureCapex}
        irrigationCapex={liveCapexBreakdown.irrigationCapex}
        suggestedClimateDelayPercent={suggestedClimateDelayPercent}
        climateDelayPercent={effectiveClimateDelayPercent}
        onChangeClimateDelayPercent={setClimateDelayOverride}
        canopyAudit={canopyAudit}
        plantingDateIso={plantingDateIso}
        onChangePlantingDateIso={setPlantingDateIso}
      />
      {nativeBackHint && (
        <div className="ui-floating fixed bottom-6 left-1/2 z-[2000] -translate-x-1/2 rounded-md px-3 py-1.5 text-xs font-medium">
          {nativeBackHint}
        </div>
      )}
    </div>
  );
}

export default App;

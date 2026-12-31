import { useCallback, useMemo, useState } from 'react';
import {
  ControlSidebar,
  HeaderBar,
  PlotCanvas2D,
  StakingAndBomView,
  TrellisScene3D,
  type SidebarTab,
  type SnapStepM,
  type ViewMode,
} from './components';
import {
  SOTARA_DEFAULT_VERTICES,
  SOTARA_PLOT_METADATA,
  adjustEdgeLength,
  computePolygonMetrics,
  createLocalFrame,
  gpsToLocal,
  localToGps,
  polygonArea,
  reconstructQuadFromSidesAndDiagonal,
  type GpsCoord,
  type LocalFrame,
  type PlotVertex,
  type Point2D,
  type TriangulationInput,
} from './geo';
import {
  DEFAULT_PLANTING_CONFIG,
  computePlantingLayout,
  type PlantOverrideMap,
  type PlantingConfig,
} from './layout';
import {
  DEFAULT_STRUCTURE_CONFIG,
  computeBillOfMaterials,
  computeTrellisStructure,
  type StructureConfig,
} from './structure';

interface SavedProjectConfig {
  schemaVersion: number;
  project: string;
  exportedAt: string;
  state: {
    frame: LocalFrame;
    baseLocalPoints: Point2D[];
    p4SouthOffsetM: number;
    plantingConfig: PlantingConfig;
    plantOverrides: PlantOverrideMap;
    structureConfig: StructureConfig;
  };
}

function createInitialGeoState(): {
  frame: LocalFrame;
  baseLocalPoints: Point2D[];
  p4SouthOffsetM: number;
} {
  const frame = createLocalFrame(
    SOTARA_DEFAULT_VERTICES[0].gps,
    SOTARA_DEFAULT_VERTICES[1].gps,
  );
  const baseLocalPoints = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
  return {
    frame,
    baseLocalPoints,
    p4SouthOffsetM: SOTARA_PLOT_METADATA.defaultP4SouthOffsetM,
  };
}

export function App() {
  const initial = useMemo(() => createInitialGeoState(), []);

  // Estado geográfico (Paso 1)
  const [frame, setFrame] = useState<LocalFrame>(initial.frame);
  const [baseLocalPoints, setBaseLocalPoints] = useState<Point2D[]>(initial.baseLocalPoints);
  const [p4SouthOffsetM, setP4SouthOffsetM] = useState<number>(initial.p4SouthOffsetM);
  const [selectedVertexIndex, setSelectedVertexIndex] = useState<number | null>(null);

  // Estado de distribución agronómica (Paso 2)
  const [plantingConfig, setPlantingConfig] = useState<PlantingConfig>(DEFAULT_PLANTING_CONFIG);
  const [plantOverrides, setPlantOverrides] = useState<PlantOverrideMap>({});
  const [selectedPlantKey, setSelectedPlantKey] = useState<string | null>(null);

  // Estado estructural y vistas (Paso 3 y 4)
  const [structureConfig, setStructureConfig] = useState<StructureConfig>(DEFAULT_STRUCTURE_CONFIG);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('structure');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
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

  const rawGpsLocalPoints = useMemo(
    () => SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame)),
    [frame],
  );
  const rawAreaM2 = useMemo(() => polygonArea(rawGpsLocalPoints), [rawGpsLocalPoints]);

  const effectiveLocalPoints = useMemo(
    () =>
      baseLocalPoints.map((pt, idx) =>
        idx === 3 ? { x: pt.x, y: pt.y + p4SouthOffsetM } : pt,
      ),
    [baseLocalPoints, p4SouthOffsetM],
  );

  const vertices: PlotVertex[] = useMemo(
    () =>
      SOTARA_DEFAULT_VERTICES.map((seed, idx) => {
        const pos = effectiveLocalPoints[idx];
        return {
          id: seed.id,
          shortLabel: seed.shortLabel,
          photoRef: seed.photoRef,
          cardinalHint: seed.cardinalHint,
          pos,
          gps: localToGps(pos, frame),
        };
      }),
    [effectiveLocalPoints, frame],
  );

  const metrics = useMemo(
    () =>
      computePolygonMetrics(
        effectiveLocalPoints,
        SOTARA_DEFAULT_VERTICES.map((v) => v.id),
        frame,
      ),
    [effectiveLocalPoints, frame],
  );

  const plantingLayout = useMemo(
    () => computePlantingLayout(effectiveLocalPoints, plantingConfig, plantOverrides),
    [effectiveLocalPoints, plantingConfig, plantOverrides],
  );

  const structure = useMemo(
    () => computeTrellisStructure(effectiveLocalPoints, plantingLayout, structureConfig),
    [effectiveLocalPoints, plantingLayout, structureConfig],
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
          if (idx === 3) {
            return { x: nextPos.x, y: nextPos.y - p4SouthOffsetM };
          }
          return nextPos;
        }),
      );
    },
    [p4SouthOffsetM],
  );

  const handleUpdateVertexGps = useCallback(
    (idx: number, nextGps: GpsCoord) => {
      const localPos = gpsToLocal(nextGps, frame);
      handleUpdateVertexLocal(idx, localPos);
    },
    [frame, handleUpdateVertexLocal],
  );

  const handleEditEdgeLength = useCallback(
    (edgeIdx: number, lengthM: number) => {
      const updatedEffective = adjustEdgeLength(effectiveLocalPoints, edgeIdx, lengthM);
      setBaseLocalPoints(
        updatedEffective.map((pt, idx) =>
          idx === 3 ? { x: pt.x, y: pt.y - p4SouthOffsetM } : pt,
        ),
      );
    },
    [effectiveLocalPoints, p4SouthOffsetM],
  );

  const handleApplyTriangulation = useCallback(
    (input: TriangulationInput): { ok: boolean; error?: string } => {
      const result = reconstructQuadFromSidesAndDiagonal(input);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      setP4SouthOffsetM(0);
      setBaseLocalPoints(result.points);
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

  // Handlers de siembra (Paso 2)
  const handleChangePlantingConfig = useCallback((patch: Partial<PlantingConfig>) => {
    setPlantingConfig((prev) => ({ ...prev, ...patch }));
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

  const handleResetAll = useCallback(() => {
    const fresh = createInitialGeoState();
    setFrame(fresh.frame);
    setBaseLocalPoints(fresh.baseLocalPoints);
    setP4SouthOffsetM(fresh.p4SouthOffsetM);
    setPlantingConfig(DEFAULT_PLANTING_CONFIG);
    setPlantOverrides({});
    setStructureConfig(DEFAULT_STRUCTURE_CONFIG);
    setSelectedVertexIndex(null);
    setSelectedPlantKey(null);
    setSelectedPostId(null);
    setIoFeedback(null);
  }, []);

  // Guardar configuración completa + resumen en JSON local
  const handleSaveConfigJson = useCallback(() => {
    const bom = computeBillOfMaterials(plantingLayout, structure);
    const payload: SavedProjectConfig & { summary: unknown } = {
      schemaVersion: 1,
      project: SOTARA_PLOT_METADATA.name,
      exportedAt: new Date().toISOString(),
      state: {
        frame,
        baseLocalPoints,
        p4SouthOffsetM,
        plantingConfig,
        plantOverrides,
        structureConfig,
      },
      summary: {
        areaM2: Number(metrics.areaM2.toFixed(2)),
        perimeterM: Number(metrics.perimeterM.toFixed(2)),
        activePlants: plantingLayout.stats.activeCount,
        totalPosts: structure.stats.totalPosts,
        bom,
      },
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'agro-terrain-sotara-config.json';
    a.click();
    URL.revokeObjectURL(url);

    setIoFeedback({
      kind: 'success',
      message: 'Configuración completa guardada en agro-terrain-sotara-config.json.',
    });
  }, [
    baseLocalPoints,
    frame,
    metrics.areaM2,
    metrics.perimeterM,
    p4SouthOffsetM,
    plantOverrides,
    plantingConfig,
    plantingLayout,
    structure,
    structureConfig,
  ]);

  // Cargar configuración completa desde archivo JSON local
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
          st.baseLocalPoints.length !== 4 ||
          typeof st.p4SouthOffsetM !== 'number' ||
          !st.plantingConfig ||
          !st.structureConfig
        ) {
          throw new Error('El archivo no tiene el formato de configuración de Agro Terrain 3D.');
        }

        setFrame(st.frame);
        setBaseLocalPoints(st.baseLocalPoints);
        setP4SouthOffsetM(st.p4SouthOffsetM);
        setPlantingConfig({ ...DEFAULT_PLANTING_CONFIG, ...st.plantingConfig });
        setPlantOverrides(st.plantOverrides ?? {});
        setStructureConfig({ ...DEFAULT_STRUCTURE_CONFIG, ...st.structureConfig });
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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f4f6f4] print:h-auto print:overflow-visible print:bg-white">
      <HeaderBar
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
      />

      {viewMode === 'staking' ? (
        <main className="min-h-0 flex-1 print:block">
          <StakingAndBomView
            vertices={vertices}
            metrics={metrics}
            frame={frame}
            plantingLayout={plantingLayout}
            structure={structure}
            onSaveConfigJson={handleSaveConfigJson}
            onLoadConfigJson={handleLoadConfigJson}
            ioFeedback={ioFeedback}
          />
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <ControlSidebar
            activeTab={sidebarTab}
            onChangeTab={setSidebarTab}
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
          />

          <section className="flex min-h-[420px] min-w-0 flex-1 flex-col xl:flex-row">
            {viewMode !== '3d' && (
              <div
                className={`relative min-h-0 min-w-0 flex-1 ${
                  viewMode === 'split'
                    ? 'border-b border-slate-200 xl:border-r xl:border-b-0'
                    : ''
                }`}
              >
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
                  showGrid={showGrid}
                  showDiagonals={showDiagonals}
                  showGpsReference={showGpsReference}
                  showPlants={showPlants}
                  showCanopies={showCanopies}
                  showStructure={showStructure}
                  snapStepM={snapStepM}
                />
              </div>
            )}

            {viewMode !== '2d' && (
              <div className="relative min-h-[340px] min-w-0 flex-1">
                <TrellisScene3D
                  vertices={vertices}
                  metrics={metrics}
                  plantingLayout={plantingLayout}
                  structure={structure}
                  selectedPostId={selectedPostId}
                  onSelectPost={handleSelectPost}
                />
              </div>
            )}
          </section>
        </main>
      )}
    </div>
  );
}

export default App;

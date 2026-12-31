import { useCallback, useMemo, useState } from 'react';
import {
  ControlSidebar,
  HeaderBar,
  PlotCanvas2D,
  type SidebarTab,
  type SnapStepM,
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
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('layout');
  const [plantingConfig, setPlantingConfig] = useState<PlantingConfig>(DEFAULT_PLANTING_CONFIG);
  const [plantOverrides, setPlantOverrides] = useState<PlantOverrideMap>({});
  const [selectedPlantKey, setSelectedPlantKey] = useState<string | null>(null);

  // Capas del lienzo 2D
  const [showGrid, setShowGrid] = useState(true);
  const [showDiagonals, setShowDiagonals] = useState(false);
  const [showGpsReference, setShowGpsReference] = useState(true);
  const [showPlants, setShowPlants] = useState(true);
  const [showCanopies, setShowCanopies] = useState(true);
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

  // Distribución automática de plantas dentro del polígono
  const plantingLayout = useMemo(
    () => computePlantingLayout(effectiveLocalPoints, plantingConfig, plantOverrides),
    [effectiveLocalPoints, plantingConfig, plantOverrides],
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
      setSidebarTab('layout');
    }
  }, []);

  const handleSelectVertex = useCallback((idx: number | null) => {
    setSelectedVertexIndex(idx);
  }, []);

  const handleResetAll = useCallback(() => {
    const fresh = createInitialGeoState();
    setFrame(fresh.frame);
    setBaseLocalPoints(fresh.baseLocalPoints);
    setP4SouthOffsetM(fresh.p4SouthOffsetM);
    setPlantingConfig(DEFAULT_PLANTING_CONFIG);
    setPlantOverrides({});
    setSelectedVertexIndex(null);
    setSelectedPlantKey(null);
  }, []);

  const handleExportJson = useCallback(() => {
    const payload = {
      project: SOTARA_PLOT_METADATA.name,
      crop: SOTARA_PLOT_METADATA.crop,
      exportedAt: new Date().toISOString(),
      p4SouthOffsetM,
      baselineAzimuthDeg: Number(frame.baselineAzimuthDeg.toFixed(2)),
      areaM2: Number(metrics.areaM2.toFixed(2)),
      perimeterM: Number(metrics.perimeterM.toFixed(2)),
      vertices: vertices.map((v, idx) => ({
        id: v.id,
        label: v.shortLabel,
        photoRef: v.photoRef,
        localMeters: { x: Number(v.pos.x.toFixed(3)), y: Number(v.pos.y.toFixed(3)) },
        gps: { lat: Number(v.gps.lat.toFixed(7)), lng: Number(v.gps.lng.toFixed(7)) },
        internalAngleDeg: Number((metrics.angles[idx]?.angleDeg ?? 0).toFixed(2)),
      })),
      planting: {
        preset: plantingConfig.preset,
        cropZoneMode: plantingConfig.cropZoneMode,
        resolvedParams: plantingLayout.resolved,
        stats: plantingLayout.stats,
        plants: plantingLayout.plants.map((p) => {
          const gps = localToGps(p.pos, frame);
          return {
            code: p.code,
            species: p.species,
            row: p.rowIndex + 1,
            col: p.colIndex + 1,
            active: p.active,
            localMeters: { x: Number(p.pos.x.toFixed(3)), y: Number(p.pos.y.toFixed(3)) },
            gps: { lat: Number(gps.lat.toFixed(7)), lng: Number(gps.lng.toFixed(7)) },
            manualShiftCm: p.manualShiftCm,
            nearestNeighborDistM:
              p.nearestNeighborDistM !== null ? Number(p.nearestNeighborDistM.toFixed(3)) : null,
          };
        }),
      },
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lote-sotara-siembra-2d.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [
    frame,
    metrics,
    p4SouthOffsetM,
    plantingConfig.cropZoneMode,
    plantingConfig.preset,
    plantingLayout.plants,
    plantingLayout.resolved,
    plantingLayout.stats,
    vertices,
  ]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f4f6f4]">
      <HeaderBar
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
        snapStepM={snapStepM}
        onChangeSnapStep={setSnapStepM}
        onResetAll={handleResetAll}
        onExportJson={handleExportJson}
      />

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
          onSelectVertex={handleSelectVertex}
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
        />

        <section className="relative min-h-[420px] flex-1">
          <PlotCanvas2D
            vertices={vertices}
            rawGpsLocalPoints={rawGpsLocalPoints}
            metrics={metrics}
            frame={frame}
            p4SouthOffsetM={p4SouthOffsetM}
            selectedVertexIndex={selectedVertexIndex}
            onSelectVertex={handleSelectVertex}
            onDragVertex={handleUpdateVertexLocal}
            plantingLayout={plantingLayout}
            selectedPlantKey={selectedPlantKey}
            onSelectPlant={handleSelectPlant}
            onTogglePlantActive={handleTogglePlantActive}
            onMovePlantTo={handleMovePlantTo}
            onResetPlantOverride={handleResetPlantOverride}
            showGrid={showGrid}
            showDiagonals={showDiagonals}
            showGpsReference={showGpsReference}
            showPlants={showPlants}
            showCanopies={showCanopies}
            snapStepM={snapStepM}
          />
        </section>
      </main>
    </div>
  );
}

export default App;

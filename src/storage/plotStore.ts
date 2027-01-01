import {
  DEFAULT_SATELLITE_ALIGNMENT,
  DEFAULT_SLOPE_CONFIG,
  DEFAULT_SOLAR_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  SOTARA_PLOT_METADATA,
  createLocalFrame,
  gpsToLocal,
  type GpsVertexSeed,
  type LocalFrame,
  type Point2D,
  type SatelliteAlignmentOffset,
  type SolarConfig,
  type TerrainObstacle,
  type TerrainSlopeConfig,
} from '../geo';
import {
  BUILTIN_CROP_CATALOG,
  DEFAULT_PLANTING_CONFIG,
  type CropProfile,
  type PlantOverrideMap,
  type PlantingConfig,
} from '../layout';
import {
  DEFAULT_STRUCTURE_CONFIG,
  type StructuralEngineeringConfig,
  type StructureConfig,
} from '../structure';
import type { IrrigationConfig } from '../irrigation';
import type { CashFlowConfig } from '../economics';
import type { FieldProgressMap } from '../ar';

export interface PlotScenarioState {
  plotName: string;
  isSotaraExample: boolean;
  vertexSeeds: GpsVertexSeed[];
  frame: LocalFrame;
  baseLocalPoints: Point2D[];
  p4SouthOffsetM: number;
  plantingConfig: PlantingConfig;
  customCrops: CropProfile[];
  plantOverrides: PlantOverrideMap;
  structureConfig: StructureConfig;
  slopeConfig: TerrainSlopeConfig;
  obstacles: TerrainObstacle[];
  solarConfig: SolarConfig;
  isTapeCalibrated: boolean;
  satAlignment: SatelliteAlignmentOffset;
  fieldProgress?: FieldProgressMap;
  /** Campos extendidos Bloque 7–9 (retrocompatibles) */
  irrigationConfig?: IrrigationConfig;
  engineeringConfig?: StructuralEngineeringConfig;
  cashFlowConfig?: CashFlowConfig;
  plantingDateIso?: string;
}

export interface StoredPlotScenario {
  id: string;
  name: string;
  updatedAt: string;
  meta: {
    vertexCount: number;
    areaM2: number;
    cropName: string;
    activePlants: number;
    totalPosts: number;
  };
  state: PlotScenarioState;
}

const DB_NAME = 'agro-terrain-3d-db';
const DB_VERSION = 1;
const STORE_NAME = 'plots';
const FALLBACK_LS_KEY = 'agro-terrain-3d:plots:v1';
const ACTIVE_ID_LS_KEY = 'agro-terrain-3d:activePlotId';

function openPlotsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFallbackLocalStorage(): StoredPlotScenario[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredPlotScenario[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackLocalStorage(list: StoredPlotScenario[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export async function listStoredPlots(): Promise<StoredPlotScenario[]> {
  const db = await openPlotsDb();
  if (!db) {
    return readFallbackLocalStorage().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredPlotScenario[]) ?? [];
        items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        db.close();
        resolve(items);
      };
      req.onerror = () => {
        db.close();
        resolve(readFallbackLocalStorage());
      };
    } catch {
      db.close();
      resolve(readFallbackLocalStorage());
    }
  });
}

export async function saveStoredPlot(scenario: StoredPlotScenario): Promise<StoredPlotScenario[]> {
  const db = await openPlotsDb();
  if (!db) {
    const existing = readFallbackLocalStorage().filter((p) => p.id !== scenario.id);
    const next = [scenario, ...existing].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    writeFallbackLocalStorage(next);
    return next;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(scenario);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });

  // Mantener también respaldo ligero en localStorage para recuperación offline instantánea
  const all = await listStoredPlots();
  writeFallbackLocalStorage(all);
  return all;
}

export async function deleteStoredPlot(id: string): Promise<StoredPlotScenario[]> {
  const db = await openPlotsDb();
  if (!db) {
    const next = readFallbackLocalStorage().filter((p) => p.id !== id);
    writeFallbackLocalStorage(next);
    return next;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });

  const all = await listStoredPlots();
  writeFallbackLocalStorage(all);
  return all;
}

export function getLastActivePlotId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_ID_LS_KEY);
  } catch {
    return null;
  }
}

export function setLastActivePlotId(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_ID_LS_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_ID_LS_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Crea 2 escenarios de ejemplo iniciales (Lote Casa Maracuyá y Lote Alto Granadilla)
 * para que cualquier visitante pueda probar el Gestor de Lotes de inmediato.
 */
export function buildDefaultSeedScenarios(): StoredPlotScenario[] {
  const seeds: GpsVertexSeed[] = SOTARA_DEFAULT_VERTICES.map((v) => ({
    ...v,
    gps: { ...v.gps },
  }));
  const frame = createLocalFrame(seeds[0].gps, seeds[1].gps);
  const baseLocal = seeds.map((s) => gpsToLocal(s.gps, frame));
  const granadilla = BUILTIN_CROP_CATALOG.find((c) => c.id === 'granadilla')!;
  const now = new Date().toISOString();

  return [
    {
      id: 'seed-lote-casa-maracuya',
      name: 'Lote Casa Maracuyá (Sotará)',
      updatedAt: now,
      meta: {
        vertexCount: 4,
        areaM2: 312.7,
        cropName: 'Maracuyá',
        activePlants: 39,
        totalPosts: 44,
      },
      state: {
        plotName: 'Lote Casa Maracuyá (Sotará)',
        isSotaraExample: true,
        vertexSeeds: seeds,
        frame,
        baseLocalPoints: baseLocal,
        p4SouthOffsetM: SOTARA_PLOT_METADATA.defaultP4SouthOffsetM,
        plantingConfig: { ...DEFAULT_PLANTING_CONFIG },
        customCrops: [],
        plantOverrides: {},
        structureConfig: { ...DEFAULT_STRUCTURE_CONFIG },
        slopeConfig: { ...DEFAULT_SLOPE_CONFIG },
        obstacles: [],
        solarConfig: { ...DEFAULT_SOLAR_CONFIG },
        isTapeCalibrated: false,
        satAlignment: { ...DEFAULT_SATELLITE_ALIGNMENT },
      },
    },
    {
      id: 'seed-lote-alto-granadilla',
      name: 'Lote Alto Granadilla (12°)',
      updatedAt: new Date(Date.now() - 1000).toISOString(),
      meta: {
        vertexCount: 4,
        areaM2: 312.7,
        cropName: 'Granadilla',
        activePlants: 18,
        totalPosts: 36,
      },
      state: {
        plotName: 'Lote Alto Granadilla (12°)',
        isSotaraExample: true,
        vertexSeeds: seeds,
        frame,
        baseLocalPoints: baseLocal,
        p4SouthOffsetM: SOTARA_PLOT_METADATA.defaultP4SouthOffsetM,
        plantingConfig: {
          ...DEFAULT_PLANTING_CONFIG,
          cropProfileId: granadilla.id,
          cropName: granadilla.name,
          codePrefix: granadilla.codePrefix,
          supportSystem: granadilla.supportSystem,
          plantHeightM: granadilla.plantHeightM,
          overlapThresholdM: granadilla.overlapAlertThresholdM,
          cropColorHex: granadilla.colorHex,
          fruitColorHex: granadilla.fruitColorHex,
          canopyRadiusM: granadilla.canopyRadiusM,
          preset: 'custom',
          plantSpacingM: granadilla.defaultPlantSpacingM,
          rowSpacingM: granadilla.defaultRowSpacingM,
          pattern: granadilla.defaultPattern,
          borderMarginM: granadilla.defaultBorderMarginM,
          cropZoneMode: 'granadilla_only',
        },
        customCrops: [],
        plantOverrides: {},
        structureConfig: {
          ...DEFAULT_STRUCTURE_CONFIG,
          supportSystem: 'trellis',
          plantWeightKg: granadilla.defaultWeightKg,
          canopyHeightM: 2.2,
          interiorMaxSpanM: 4.5,
        },
        slopeConfig: {
          ...DEFAULT_SLOPE_CONFIG,
          mode: 'manual',
          sourceId: 'manual',
          slopeDeg: 12,
          fallAzimuthDeg: 205,
        },
        obstacles: [],
        solarConfig: { ...DEFAULT_SOLAR_CONFIG },
        isTapeCalibrated: false,
        satAlignment: { ...DEFAULT_SATELLITE_ALIGNMENT },
      },
    },
  ];
}

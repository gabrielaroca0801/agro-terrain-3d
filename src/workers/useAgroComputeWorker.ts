import { useEffect, useRef, useState } from 'react';
import {
  computeSolarExposureSummary,
  type LocalFrame,
  type Point2D,
  type SolarExposureSummary,
  type SolarSeasonId,
  type TerrainObstacle,
  type TerrainSlopeConfig,
} from '../geo';
import {
  computePlantingLayout,
  type PlantOverrideMap,
  type PlantingConfig,
  type PlantingLayoutResult,
} from '../layout';
import {
  computeTrellisStructure,
  type StructureConfig,
  type TrellisStructureSummary,
} from '../structure';
import type { AgroComputeRequest, AgroComputeResponse } from './agroCompute.worker';

interface UseAgroComputeParams {
  polygon: Point2D[];
  centroid: Point2D;
  frame: LocalFrame;
  plantingConfig: PlantingConfig;
  plantOverrides: PlantOverrideMap;
  structureConfig: StructureConfig;
  obstacles: TerrainObstacle[];
  slopeConfig: TerrainSlopeConfig;
  season: SolarSeasonId;
}

export interface AgroComputeState {
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  solarExposure: SolarExposureSummary;
  isComputing: boolean;
  lastComputeMs: number;
}

function runSyncCompute(params: UseAgroComputeParams): AgroComputeState {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const plantingLayout = computePlantingLayout(
    params.polygon,
    params.plantingConfig,
    params.plantOverrides,
    params.obstacles,
    params.frame,
  );
  const structure = computeTrellisStructure(params.polygon, plantingLayout, params.structureConfig, {
    obstacles: params.obstacles,
    slope: params.slopeConfig,
    frame: params.frame,
  });
  const solarExposure = computeSolarExposureSummary(
    params.polygon,
    params.centroid,
    params.frame,
    params.slopeConfig,
    params.obstacles,
    params.season,
  );
  const elapsed = typeof performance !== 'undefined' ? Number((performance.now() - t0).toFixed(1)) : 0;

  return {
    plantingLayout,
    structure,
    solarExposure,
    isComputing: false,
    lastComputeMs: elapsed,
  };
}

/**
 * Ejecuta los cálculos de distribución de plantas, postes, cargas y exposición solar en un
 * Web Worker con debounce adaptativo (para no congelar sliders incluso con >10.000 plantas)
 * y cancelación de resultados obsoletos mediante `requestId`.
 */
export function useAgroComputeWorker(params: UseAgroComputeParams): AgroComputeState {
  const [state, setState] = useState<AgroComputeState>(() => runSyncCompute(params));
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const isFirstRenderRef = useRef(true);
  const lastPlantCountRef = useRef(state.plantingLayout.stats.activeCount);

  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./agroCompute.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<AgroComputeResponse>) => {
        const res = event.data;
        // Ignorar respuestas viejas si ya se disparó un cálculo más reciente
        if (res.requestId !== reqIdRef.current) return;
        lastPlantCountRef.current = res.plantingLayout.stats.activeCount;
        setState({
          plantingLayout: res.plantingLayout,
          structure: res.structure,
          solarExposure: res.solarExposure,
          isComputing: false,
          lastComputeMs: res.computeMs,
        });
      };
      workerRef.current = worker;
    } catch {
      workerRef.current = null;
    }

    return () => {
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    // Debounce adaptativo: 40 ms para lotes pequeños, 150 ms en lotes grandes (> 300 plantas)
    const debounceMs = lastPlantCountRef.current > 300 ? 150 : 40;
    const nextRequestId = ++reqIdRef.current;

    const timer = window.setTimeout(() => {
      const worker = workerRef.current;
      if (worker) {
        setState((prev) => (prev.isComputing ? prev : { ...prev, isComputing: true }));
        const payload: AgroComputeRequest = {
          requestId: nextRequestId,
          polygon: params.polygon,
          centroid: params.centroid,
          frame: params.frame,
          plantingConfig: params.plantingConfig,
          plantOverrides: params.plantOverrides,
          structureConfig: params.structureConfig,
          obstacles: params.obstacles,
          slopeConfig: params.slopeConfig,
          season: params.season,
        };
        worker.postMessage(payload);
      } else {
        const syncRes = runSyncCompute(params);
        lastPlantCountRef.current = syncRes.plantingLayout.stats.activeCount;
        setState(syncRes);
      }
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    params.centroid,
    params.frame,
    params.obstacles,
    params.plantOverrides,
    params.plantingConfig,
    params.polygon,
    params.season,
    params.slopeConfig,
    params.structureConfig,
  ]);

  return state;
}

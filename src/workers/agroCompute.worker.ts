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

export interface AgroComputeRequest {
  requestId: number;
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

export interface AgroComputeResponse {
  requestId: number;
  computeMs: number;
  plantingLayout: PlantingLayoutResult;
  structure: TrellisStructureSummary;
  solarExposure: SolarExposureSummary;
}

self.onmessage = (event: MessageEvent<AgroComputeRequest>) => {
  const req = event.data;
  const t0 = performance.now();

  const plantingLayout = computePlantingLayout(
    req.polygon,
    req.plantingConfig,
    req.plantOverrides,
    req.obstacles,
    req.frame,
  );
  const structure = computeTrellisStructure(req.polygon, plantingLayout, req.structureConfig, {
    obstacles: req.obstacles,
    slope: req.slopeConfig,
    frame: req.frame,
  });
  const solarExposure = computeSolarExposureSummary(
    req.polygon,
    req.centroid,
    req.frame,
    req.slopeConfig,
    req.obstacles,
    req.season,
  );

  const response: AgroComputeResponse = {
    requestId: req.requestId,
    computeMs: Number((performance.now() - t0).toFixed(1)),
    plantingLayout,
    structure,
    solarExposure,
  };
  self.postMessage(response);
};

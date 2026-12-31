import type { Point2D } from '../geo';
import type { PlantingConfig, PlantingLayoutResult } from './types';

export * from './types';

/**
 * Marcador de interfaz para el Paso 2 (motor de distribución de plantas).
 * Se implementará sobre el polígono local generado por `src/geo/`.
 */
export function computePlantingLayout(
  _polygon: Point2D[],
  config: PlantingConfig,
): PlantingLayoutResult {
  return {
    config,
    plants: [],
    densityPlantsPerHa: 0,
  };
}

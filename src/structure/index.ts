import type { Point2D } from '../geo';
import type { TrellisStructureSummary } from './types';

export * from './types';

/**
 * Marcador de interfaz para el Paso 2/3 (cálculo de postes, tensores, alambres y cargas).
 */
export function computeTrellisStructure(_polygon: Point2D[]): TrellisStructureSummary {
  return {
    posts: [],
    anchors: [],
    wires: [],
    estimatedCanopyLoadKg: 0,
  };
}

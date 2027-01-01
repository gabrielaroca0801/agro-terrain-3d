import type { ElevationProvider, ElevationResult } from './types';

/**
 * Proveedor instantáneo y 100% offline: Terreno Plano 0%.
 * Recomendado por defecto para lotes pequeños (< 60 m o < 2500 m²) o terrazas niveladas.
 */
export const flatElevationProvider: ElevationProvider = {
  id: 'flat',
  name: 'Terreno Plano 0%',
  resolutionLabel: '0% (Plano)',
  attribution: 'Modelo plano local (0%)',
  requiresApiKey: false,
  isAvailable: () => true,
  async sampleGrid(points): Promise<ElevationResult> {
    return {
      elevations: points.map(() => 0),
      minElevation: 0,
      maxElevation: 0,
      deltaElevation: 0,
      avgSlopePercent: 0,
      sourceId: 'flat',
      sourceName: 'Terreno Plano 0%',
      resolutionLabel: '0% (Plano)',
      attribution: 'Modelo plano local (0%)',
    };
  },
};

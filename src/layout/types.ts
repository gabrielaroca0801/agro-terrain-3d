import type { Point2D } from '../geo';

/**
 * Tipos base para el Paso 2: algoritmos de distribución agronómica de plantas
 * de maracuyá / granadilla dentro del polígono proyectado.
 */
export type CropSpecies = 'maracuya' | 'granadilla';

export interface PlantingConfig {
  species: CropSpecies;
  /** Distancia entre surcos (m), típico 3.0 - 4.0 m en emparrado */
  rowSpacingM: number;
  /** Distancia entre plantas en el surco (m), típico 3.0 - 5.0 m */
  plantSpacingM: number;
  /** Retiro perimetral interno respecto al borde del lote (m) */
  borderMarginM: number;
  /** Ángulo de orientación de los surcos respecto al eje +X (grados) */
  rowAngleDeg: number;
}

export interface PlantNode {
  id: string;
  rowIndex: number;
  colIndex: number;
  pos: Point2D;
}

export interface PlantingLayoutResult {
  config: PlantingConfig;
  plants: PlantNode[];
  densityPlantsPerHa: number;
}

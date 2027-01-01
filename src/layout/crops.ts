import type { PlantingPattern } from './types';

export type SupportSystemType = 'trellis' | 'espaldera' | 'open_field' | 'orchard_none';

export interface CropProfile {
  id: string;
  name: string;
  shortName: string;
  /** Prefijo para numerar plantas en plano y replanteo (ej. "M", "G", "A", "U", "C") */
  codePrefix: string;
  supportSystem: SupportSystemType;
  supportLabel: string;
  defaultPlantSpacingM: number;
  defaultRowSpacingM: number;
  defaultPattern: PlantingPattern;
  defaultBorderMarginM: number;
  /** Peso adulto sobre el techo/espaldera (0 kg si no usa alambre) */
  defaultWeightKg: number;
  /** Radio visual de copa adulta en 2D y 3D (m) */
  canopyRadiusM: number;
  /** Altura visual de la planta/estructura (m) */
  plantHeightM: number;
  /** Distancia mínima recomendada antes de alertar sombra/hongos (m) */
  overlapAlertThresholdM: number;
  /** Color principal de follaje/etiqueta */
  colorHex: string;
  /** Color de fruto o acento en 3D */
  fruitColorHex: string;
  /** Costo estimado por plántula de vivero en COP */
  defaultSeedlingCostCop: number;
  isCustom?: boolean;
}

export const BUILTIN_CROP_CATALOG: readonly CropProfile[] = [
  {
    id: 'maracuya',
    name: 'Maracuyá',
    shortName: 'Maracuyá',
    codePrefix: 'M',
    supportSystem: 'trellis',
    supportLabel: 'Emparrado / techado',
    defaultPlantSpacingM: 3.0,
    defaultRowSpacingM: 3.0,
    defaultPattern: 'grid',
    defaultBorderMarginM: 1.2,
    defaultWeightKg: 50,
    canopyRadiusM: 1.2,
    plantHeightM: 2.1,
    overlapAlertThresholdM: 2.3,
    colorHex: '#228b3b',
    fruitColorHex: '#facc15',
    defaultSeedlingCostCop: 3500,
  },
  {
    id: 'granadilla',
    name: 'Granadilla',
    shortName: 'Granadilla',
    codePrefix: 'G',
    supportSystem: 'trellis',
    supportLabel: 'Emparrado fuerte',
    defaultPlantSpacingM: 4.0,
    defaultRowSpacingM: 4.0,
    defaultPattern: 'grid',
    defaultBorderMarginM: 1.4,
    defaultWeightKg: 75,
    canopyRadiusM: 1.6,
    plantHeightM: 2.2,
    overlapAlertThresholdM: 3.0,
    colorHex: '#6d4c9f',
    fruitColorHex: '#fb923c',
    defaultSeedlingCostCop: 4500,
  },
  {
    id: 'aji_pique',
    name: 'Ají pique',
    shortName: 'Ají pique',
    codePrefix: 'A',
    supportSystem: 'open_field',
    supportLabel: 'Surcos sin techo',
    defaultPlantSpacingM: 0.75,
    defaultRowSpacingM: 1.0,
    defaultPattern: 'grid',
    defaultBorderMarginM: 0.8,
    defaultWeightKg: 0,
    canopyRadiusM: 0.35,
    plantHeightM: 0.85,
    overlapAlertThresholdM: 0.65,
    colorHex: '#16a34a',
    fruitColorHex: '#ef4444',
    defaultSeedlingCostCop: 600,
  },
  {
    id: 'mora_uchuva',
    name: 'Mora / Uchuva',
    shortName: 'Mora / Uchuva',
    codePrefix: 'U',
    supportSystem: 'espaldera',
    supportLabel: 'Espaldera por surco',
    defaultPlantSpacingM: 2.0,
    defaultRowSpacingM: 2.5,
    defaultPattern: 'grid',
    defaultBorderMarginM: 1.0,
    defaultWeightKg: 25,
    canopyRadiusM: 0.85,
    plantHeightM: 1.8,
    overlapAlertThresholdM: 1.6,
    colorHex: '#7e22ce',
    fruitColorHex: '#f59e0b',
    defaultSeedlingCostCop: 3000,
  },
  {
    id: 'cafe_frutales',
    name: 'Café / Aguacate / Cítricos',
    shortName: 'Café / Frutales',
    codePrefix: 'C',
    supportSystem: 'orchard_none',
    supportLabel: 'Sin alambre · Tresbolillo / curvas',
    defaultPlantSpacingM: 2.5,
    defaultRowSpacingM: 2.17,
    defaultPattern: 'staggered',
    defaultBorderMarginM: 1.2,
    defaultWeightKg: 0,
    canopyRadiusM: 1.05,
    plantHeightM: 2.2,
    overlapAlertThresholdM: 1.9,
    colorHex: '#15803d',
    fruitColorHex: '#dc2626',
    defaultSeedlingCostCop: 2800,
  },
] as const;

export function findCropProfile(
  cropId: string,
  customCrops: CropProfile[] = [],
): CropProfile {
  return (
    customCrops.find((c) => c.id === cropId) ??
    BUILTIN_CROP_CATALOG.find((c) => c.id === cropId) ??
    BUILTIN_CROP_CATALOG[0]
  );
}

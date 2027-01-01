import { sampleDemRelativeElevation } from './elevationDem';
import {
  EMPTY_FIELD_CALIBRATION,
  interpolateIdwElevation,
} from './elevation/fieldCalibrationProvider';
import type { ElevationSourceId } from './elevation/types';
import type {
  LocalFrame,
  Point2D,
  SolarConfig,
  SolarExposureSummary,
  SolarPositionResult,
  SolarSeasonId,
  SolarZoneExposure,
  TerrainObstacle,
  TerrainSlopeConfig,
} from './types';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const DEFAULT_SLOPE_CONFIG: TerrainSlopeConfig = {
  mode: 'manual',
  sourceId: 'flat',
  manualSubMode: 'global',
  fieldCalibration: EMPTY_FIELD_CALIBRATION,
  fieldControlPoints: [],
  openTopoDataset: 'COP30',
  demSmoothing: 0,
  slopeDeg: 0,
  fallAzimuthDeg: 180, // Caída hacia el Sur por defecto
  roofMode: 'parallel',
  demGrid: null,
};

export function isFieldCalibrationActive(slope: TerrainSlopeConfig): boolean {
  return (
    resolveElevationSourceId(slope) === 'manual' &&
    slope.manualSubMode === 'field' &&
    Array.isArray(slope.fieldControlPoints) &&
    slope.fieldControlPoints.length > 0
  );
}

/**
 * Resuelve el motor topográfico activo garantizando compatibilidad retroactiva
 * con escenarios guardados antes del Bloque 1.
 */
export function resolveElevationSourceId(slope: TerrainSlopeConfig): ElevationSourceId {
  if (slope.sourceId) {
    if (slope.sourceId === 'flat' && slope.slopeDeg > 0.01) {
      return 'manual';
    }
    return slope.sourceId;
  }
  if (slope.mode === 'dem' && slope.demGrid) {
    return slope.demGrid.sourceId ?? 'aws-terrarium';
  }
  return slope.slopeDeg > 0.01 ? 'manual' : 'flat';
}

export function isSatelliteElevationSource(sourceId: ElevationSourceId): boolean {
  return sourceId !== 'flat' && sourceId !== 'manual';
}

export function isOnDemandElevationSource(sourceId: ElevationSourceId): boolean {
  return (
    sourceId === 'opentopo-dem' ||
    sourceId === 'usgs-3dep' ||
    sourceId === 'local-geotiff' ||
    sourceId === 'local-lidar'
  );
}

export const DEFAULT_SOLAR_CONFIG: SolarConfig = {
  hourOfDay: 10.0,
  season: 'equinox_mar',
};

export const SOLAR_SEASON_META: Record<
  SolarSeasonId,
  { label: string; shortLabel: string; dayOfYear: number; declinationDeg: number }
> = {
  equinox_mar: {
    label: 'Equinoccio Marzo (21 Mar)',
    shortLabel: 'Mar (Eq.)',
    dayOfYear: 80,
    declinationDeg: 0.0,
  },
  solstice_jun: {
    label: 'Solsticio Junio (21 Jun · Sol Norte)',
    shortLabel: 'Jun (N)',
    dayOfYear: 172,
    declinationDeg: 23.44,
  },
  equinox_sep: {
    label: 'Equinoccio Septiembre (22 Sep)',
    shortLabel: 'Sep (Eq.)',
    dayOfYear: 265,
    declinationDeg: 0.0,
  },
  solstice_dec: {
    label: 'Solsticio Diciembre (21 Dic · Sol Sur)',
    shortLabel: 'Dic (S)',
    dayOfYear: 355,
    declinationDeg: -23.44,
  },
};

/**
 * Devuelve el vector unitario de caída del agua (cuesta abajo) en coordenadas locales 2D.
 */
export function getDownhillVectorLocal(fallAzimuthDeg: number, frame: LocalFrame): Point2D {
  const azRad = fallAzimuthDeg * DEG_TO_RAD;
  const east = Math.sin(azRad);
  const north = Math.cos(azRad);
  return {
    x: east * frame.xAxisEnu.east + north * frame.xAxisEnu.north,
    y: east * frame.yAxisEnu.east + north * frame.yAxisEnu.north,
  };
}

/**
 * Devuelve la pendiente efectiva (grados) y azimut de caída del agua según modo DEM o Manual.
 */
export function getEffectiveSlopeStats(slope: TerrainSlopeConfig): {
  slopeDeg: number;
  fallAzimuthDeg: number;
  isDemActive: boolean;
} {
  const src = resolveElevationSourceId(slope);
  if (src === 'flat') {
    return {
      slopeDeg: 0,
      fallAzimuthDeg: slope.fallAzimuthDeg,
      isDemActive: false,
    };
  }
  if (isFieldCalibrationActive(slope) && slope.fieldStats) {
    return {
      slopeDeg: slope.fieldStats.avgSlopeDeg,
      fallAzimuthDeg: slope.fieldStats.fallAzimuthDeg,
      isDemActive: false,
    };
  }
  if ((src !== 'manual' || slope.mode === 'dem') && slope.demGrid) {
    return {
      slopeDeg: slope.demGrid.estimatedSlopeDeg,
      fallAzimuthDeg: slope.demGrid.estimatedFallAzimuthDeg,
      isDemActive: true,
    };
  }
  return {
    slopeDeg: slope.slopeDeg,
    fallAzimuthDeg: slope.fallAzimuthDeg,
    isDemActive: false,
  };
}

/**
 * Elevación del terreno en metros (Y arriba en 3D, escala estricta 1:1) respecto a `refPoint` (centroide).
 * - 'flat': siempre 0 m.
 * - 'manual' + 'field': interpolación IDW (p = 2) sobre cotas medidas en campo (P1..Pn + puntos internos).
 * - Fuentes DEM ('aws-terrarium', 'maptiler-rgb', 'opentopo-dem', 'usgs-3dep', 'open-meteo'): interpolación bilineal 1:1.
 * - 'manual' + 'global': plano inclinado exacto según slopeDeg y fallAzimuthDeg.
 */
export function getTerrainElevation(
  point: Point2D,
  refPoint: Point2D,
  frame: LocalFrame,
  slope: TerrainSlopeConfig,
): number {
  const src = resolveElevationSourceId(slope);
  if (src === 'flat') return 0;
  if (isFieldCalibrationActive(slope)) {
    return interpolateIdwElevation(point, slope.fieldControlPoints!, 2);
  }
  if (src !== 'manual') {
    return slope.demGrid ? sampleDemRelativeElevation(point, slope.demGrid) : 0;
  }
  if (slope.slopeDeg <= 0.01) return 0;
  const down = getDownhillVectorLocal(slope.fallAzimuthDeg, frame);
  const projDownhill = (point.x - refPoint.x) * down.x + (point.y - refPoint.y) * down.y;
  return -projDownhill * Math.tan(slope.slopeDeg * DEG_TO_RAD);
}

/**
 * Elevación máxima del terreno entre todos los vértices del polígono (y puntos de control IDW).
 */
export function getMaxTerrainElevation(
  polygon: Point2D[],
  refPoint: Point2D,
  frame: LocalFrame,
  slope: TerrainSlopeConfig,
): number {
  const src = resolveElevationSourceId(slope);
  if (src === 'flat' || polygon.length === 0) return 0;
  if (isFieldCalibrationActive(slope)) {
    let maxY = -Infinity;
    for (const cp of slope.fieldControlPoints!) {
      if (cp.elevationM > maxY) maxY = cp.elevationM;
    }
    for (const pt of polygon) {
      const y = getTerrainElevation(pt, refPoint, frame, slope);
      if (y > maxY) maxY = y;
    }
    return maxY === -Infinity ? 0 : maxY;
  }
  const isDem = src !== 'manual' && Boolean(slope.demGrid);
  if (!isDem && slope.slopeDeg <= 0.01) return 0;
  let maxY = -Infinity;
  for (const pt of polygon) {
    const y = getTerrainElevation(pt, refPoint, frame, slope);
    if (y > maxY) maxY = y;
  }
  return maxY === -Infinity ? 0 : maxY;
}

/**
 * Elevación del techo de alambre en un punto dado según modo paralelo a pendiente o nivelado.
 */
export function getRoofElevation(
  point: Point2D,
  refPoint: Point2D,
  maxGroundY: number,
  frame: LocalFrame,
  slope: TerrainSlopeConfig,
  canopyHeightM: number,
): number {
  const src = resolveElevationSourceId(slope);
  if (src === 'flat') return canopyHeightM;
  const isField = isFieldCalibrationActive(slope);
  const isDem = src !== 'manual' && Boolean(slope.demGrid);
  if (!isField && !isDem && slope.slopeDeg <= 0.01) return canopyHeightM;
  if (slope.roofMode === 'level') {
    return maxGroundY + canopyHeightM;
  }
  return getTerrainElevation(point, refPoint, frame, slope) + canopyHeightM;
}

export interface ErosionAssessment {
  hasRisk: boolean;
  severity: 'none' | 'warning' | 'danger';
  /** Ángulo entre la dirección de los surcos y la dirección de caída del agua (0° = a favor pendiente, 90° = curva a nivel) */
  angleToFallDeg: number;
  /** Ángulo de rotación recomendado para los surcos (en [-90°, 90°]) para ir atravesados a la pendiente */
  recommendedContourRowAngleDeg: number;
  message: string;
}

/**
 * Evalúa si el trazado actual de surcos queda a favor de la pendiente (riesgo de erosión)
 * o atravesado a la pendiente (curvas a nivel).
 */
export function assessRowErosionRisk(
  rowAngleDeg: number,
  frame: LocalFrame,
  slope: TerrainSlopeConfig,
): ErosionAssessment {
  const eff = getEffectiveSlopeStats(slope);
  const down = getDownhillVectorLocal(eff.fallAzimuthDeg, frame);
  let contourDeg = Math.atan2(down.x, -down.y) * RAD_TO_DEG;
  while (contourDeg > 90) contourDeg -= 180;
  while (contourDeg < -90) contourDeg += 180;
  const recommendedContourRowAngleDeg = Math.round(contourDeg);

  if (eff.slopeDeg < 6) {
    return {
      hasRisk: false,
      severity: 'none',
      angleToFallDeg: 90,
      recommendedContourRowAngleDeg,
      message: 'Pendiente suave (< 6°): bajo riesgo de erosión por orientación de surcos.',
    };
  }

  const rowRad = rowAngleDeg * DEG_TO_RAD;
  const rowUx = Math.cos(rowRad);
  const rowUy = Math.sin(rowRad);
  const dot = Math.min(1, Math.abs(rowUx * down.x + rowUy * down.y));
  const angleToFallDeg = Math.acos(dot) * RAD_TO_DEG;

  if (angleToFallDeg < 35) {
    return {
      hasRisk: true,
      severity: 'danger',
      angleToFallDeg,
      recommendedContourRowAngleDeg,
      message: `Surcos casi a favor de la pendiente (${angleToFallDeg.toFixed(0)}° vs caída del agua): alto riesgo de escorrentía y erosión. Gira los surcos a ${recommendedContourRowAngleDeg}° (atravesados a la pendiente).`,
    };
  }

  if (angleToFallDeg < 55) {
    return {
      hasRisk: true,
      severity: 'warning',
      angleToFallDeg,
      recommendedContourRowAngleDeg,
      message: `Surcos diagonales a la pendiente (${angleToFallDeg.toFixed(0)}°): riesgo moderado de erosión. Ideal trazarlos a ${recommendedContourRowAngleDeg}° (curva a nivel).`,
    };
  }

  return {
    hasRisk: false,
    severity: 'none',
    angleToFallDeg,
    recommendedContourRowAngleDeg,
    message: `Buen trazado conservacionista: surcos atravesados a la pendiente (${angleToFallDeg.toFixed(0)}° respecto a la caída del agua).`,
  };
}

/**
 * Calcula la posición solar astronómica real para Sotará, Cauca (latitud 2.19° N)
 * y la proyecta al sistema 3D/2D local del lote.
 */
export function computeSolarPosition(
  solar: SolarConfig,
  frame: LocalFrame,
  latitudeDeg = frame.originGps.lat,
): SolarPositionResult {
  const latRad = latitudeDeg * DEG_TO_RAD;
  const decRad = SOLAR_SEASON_META[solar.season].declinationDeg * DEG_TO_RAD;
  const hourAngleRad = (solar.hourOfDay - 12) * 15 * DEG_TO_RAD;

  const sinAlt =
    Math.sin(latRad) * Math.sin(decRad) +
    Math.cos(latRad) * Math.cos(decRad) * Math.cos(hourAngleRad);
  const clampedSinAlt = Math.max(-1, Math.min(1, sinAlt));
  const altRad = Math.asin(clampedSinAlt);
  const cosAlt = Math.max(1e-5, Math.cos(altRad));

  const sinAz = (-Math.cos(decRad) * Math.sin(hourAngleRad)) / cosAlt;
  const cosAz = (Math.sin(decRad) - clampedSinAlt * Math.sin(latRad)) / (cosAlt * Math.cos(latRad));
  const azRad = Math.atan2(sinAz, cosAz);
  const azimuthDeg = ((azRad * RAD_TO_DEG) % 360 + 360) % 360;
  const altitudeDeg = altRad * RAD_TO_DEG;

  // Vector solar unitario en ENU (Este, Norte, Arriba)
  const east = Math.cos(altRad) * Math.sin(azRad);
  const north = Math.cos(altRad) * Math.cos(azRad);
  const up = Math.sin(altRad);

  // Proyectar al plano local (X = eje +X, Y = arriba 3D, Z = eje +Y local)
  const sunX = east * frame.xAxisEnu.east + north * frame.xAxisEnu.north;
  const sunZ = east * frame.yAxisEnu.east + north * frame.yAxisEnu.north;
  const horizLen = Math.hypot(sunX, sunZ) || 1;

  return {
    altitudeDeg,
    azimuthDeg,
    sunDir3D: { x: sunX, y: up, z: sunZ },
    sunDir2D: { x: sunX / horizLen, y: sunZ / horizLen },
    isDaylight: altitudeDeg > 1.5,
  };
}

/**
 * Estima las horas de sol directo por cuadrante del lote considerando latitud (2.19° N),
 * época del año, auto-sombreado por pendiente del terreno y sombras de obstáculos tipo árbol.
 */
export function computeSolarExposureSummary(
  polygon: Point2D[],
  centroid: Point2D,
  frame: LocalFrame,
  slope: TerrainSlopeConfig,
  obstacles: TerrainObstacle[],
  season: SolarSeasonId,
): SolarExposureSummary {
  const zoneDefs: { id: string; label: string; sample: Point2D }[] = [
    {
      id: 'P1',
      label: 'Sector P1 (Noroeste)',
      sample: polygon[0]
        ? { x: (polygon[0].x + centroid.x) * 0.5, y: (polygon[0].y + centroid.y) * 0.5 }
        : centroid,
    },
    {
      id: 'P2',
      label: 'Sector P2 (Noreste)',
      sample: polygon[1]
        ? { x: (polygon[1].x + centroid.x) * 0.5, y: (polygon[1].y + centroid.y) * 0.5 }
        : centroid,
    },
    {
      id: 'P3',
      label: 'Sector P3 (Sureste)',
      sample: polygon[2]
        ? { x: (polygon[2].x + centroid.x) * 0.5, y: (polygon[2].y + centroid.y) * 0.5 }
        : centroid,
    },
    {
      id: 'P4',
      label: 'Sector P4 (Suroeste)',
      sample: polygon[3]
        ? { x: (polygon[3].x + centroid.x) * 0.5, y: (polygon[3].y + centroid.y) * 0.5 }
        : centroid,
    },
  ];

  // Normal unitaria del terreno inclinado (Y arriba en 3D)
  const eff = getEffectiveSlopeStats(slope);
  const down = getDownhillVectorLocal(eff.fallAzimuthDeg, frame);
  const tanSlope = Math.tan(eff.slopeDeg * DEG_TO_RAD);
  const nLen = Math.hypot(down.x * tanSlope, 1, down.y * tanSlope) || 1;
  const terrainNormal = {
    x: (down.x * tanSlope) / nLen,
    y: 1 / nLen,
    z: (down.y * tanSlope) / nLen,
  };

  const trees = obstacles.filter((o) => o.kind === 'tree');
  const stepHours = 0.5;
  const zones: SolarZoneExposure[] = [];

  for (const z of zoneDefs) {
    let hours = 0;
    const sampleY = getTerrainElevation(z.sample, centroid, frame, slope) + 2.0;

    for (let h = 6.25; h <= 17.75; h += stepHours) {
      const sun = computeSolarPosition({ hourOfDay: h, season }, frame);
      if (sun.altitudeDeg < 8) continue;

      // 1. Verificar incidencia sobre la ladera inclinada (auto-sombreado de montaña)
      const incidence =
        sun.sunDir3D.x * terrainNormal.x +
        sun.sunDir3D.y * terrainNormal.y +
        sun.sunDir3D.z * terrainNormal.z;
      if (incidence <= 0.05) continue;

      // 2. Verificar si algún árbol existente proyecta sombra sobre el punto de muestreo
      let shadedByTree = false;
      for (const tree of trees) {
        const treeBaseY = getTerrainElevation(tree.pos, centroid, frame, slope);
        const treeTopY = treeBaseY + tree.heightM;
        if (treeTopY <= sampleY) continue;

        const dY = treeTopY - sampleY;
        const tRay = dY / Math.max(0.08, sun.sunDir3D.y);
        // Punto del rayo solar a la altura de la copa del árbol
        const rayX = z.sample.x + sun.sunDir3D.x * tRay;
        const rayZ = z.sample.y + sun.sunDir3D.z * tRay;
        const distToCrown = Math.hypot(rayX - tree.pos.x, rayZ - tree.pos.y);
        if (distToCrown <= tree.radiusM * 1.15) {
          shadedByTree = true;
          break;
        }
      }

      if (!shadedByTree) {
        hours += stepHours;
      }
    }

    zones.push({
      id: z.id,
      label: z.label,
      directSunHours: Number(hours.toFixed(1)),
    });
  }

  const averageHours = Number(
    (zones.reduce((acc, z) => acc + z.directSunHours, 0) / Math.max(1, zones.length)).toFixed(1),
  );
  const bestZone = [...zones].sort((a, b) => b.directSunHours - a.directSunHours)[0] ?? {
    id: 'P1',
    label: 'Lote',
    directSunHours: averageHours,
  };

  return {
    averageHours,
    bestZone,
    zones,
  };
}

export function formatSolarHour(hourOfDay: number): string {
  const h = Math.floor(hourOfDay);
  const m = Math.round((hourOfDay - h) * 60);
  const hh = String(h).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Matemática pura de Calibración de Campo AR, Clinómetro Topográfico y Constructor de Polígono N Esquinas.
 * CERO imports de React, Leaflet o Three.js.
 */

import {
  createLocalFrame,
  enuToGps,
  gpsToLocal,
  isPolygonSelfIntersecting,
  polygonArea,
  polygonCentroid,
  polygonPerimeter,
  type GpsCoord,
  type GpsVertexSeed,
  type Point2D,
} from '../geo';

export const DEFAULT_CAMERA_HEIGHT_M = 1.6;
export const MIN_CAMERA_HEIGHT_M = 1.0;
export const MAX_CAMERA_HEIGHT_M = 2.2;

const CAMERA_HEIGHT_STORAGE_KEY = 'agro_terrain_ar_camera_height_v1';

const DEG_TO_RAD = Math.PI / 180;

export function clampCameraHeightMeters(h: number): number {
  if (!Number.isFinite(h)) return DEFAULT_CAMERA_HEIGHT_M;
  return Number(Math.max(MIN_CAMERA_HEIGHT_M, Math.min(MAX_CAMERA_HEIGHT_M, h)).toFixed(2));
}

export function loadCameraHeightMeters(): number {
  if (typeof window === 'undefined') return DEFAULT_CAMERA_HEIGHT_M;
  try {
    const raw = window.localStorage.getItem(CAMERA_HEIGHT_STORAGE_KEY);
    if (!raw) return DEFAULT_CAMERA_HEIGHT_M;
    return clampCameraHeightMeters(Number(raw));
  } catch {
    return DEFAULT_CAMERA_HEIGHT_M;
  }
}

export function saveCameraHeightMeters(heightMeters: number): number {
  const clamped = clampCameraHeightMeters(heightMeters);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CAMERA_HEIGHT_STORAGE_KEY, String(clamped));
    } catch {
      // Modo privado / sin cuota
    }
  }
  return clamped;
}

/**
 * Calcula el desnivel real del suelo (ΔY en metros) en un punto lejano apuntado con la cámara
 * respecto a los pies del usuario usando la fórmula geométrica exacta del clinómetro:
 *   deltaY = cameraHeightMeters + horizontalDistanceMeters * tan(pitchRad)
 *
 * Convención de ángulo `pitchDegrees`:
 * - Positivo (+): mirando hacia arriba (cuesta arriba)
 * - Cero (0°): horizontal perfecta (el suelo apuntado está a +cameraHeightMeters sobre tus pies)
 * - Negativo (-): mirando hacia abajo (en terreno plano a 10 m, tan(θ) = -0.16 => ΔY = 0.00 m)
 */
export function computeCornerDeltaYFromPitch(
  horizontalDistanceMeters: number,
  pitchDegrees: number,
  cameraHeightMeters = DEFAULT_CAMERA_HEIGHT_M,
): number {
  const safeDist = Math.max(0, Number.isFinite(horizontalDistanceMeters) ? horizontalDistanceMeters : 0);
  const clampedPitch = Math.max(-75, Math.min(75, Number.isFinite(pitchDegrees) ? pitchDegrees : 0));
  const safeHeight = clampCameraHeightMeters(cameraHeightMeters);
  const pitchRad = clampedPitch * DEG_TO_RAD;
  const deltaY = safeHeight + safeDist * Math.tan(pitchRad);
  return Number(deltaY.toFixed(3));
}

/**
 * Estima la distancia horizontal al suelo (m) en terreno aproximadamente plano
 * a partir del ángulo vertical mirando hacia abajo (`pitchDegrees < -3°`):
 *   D = h / tan(-pitchRad)
 */
export function estimateGroundDistanceFromPitch(
  pitchDegrees: number,
  cameraHeightMeters = DEFAULT_CAMERA_HEIGHT_M,
): number | null {
  if (!Number.isFinite(pitchDegrees) || pitchDegrees >= -3) {
    return null;
  }
  const safeHeight = clampCameraHeightMeters(cameraHeightMeters);
  const clampedPitch = Math.max(-75, pitchDegrees);
  const dist = safeHeight / Math.tan(-clampedPitch * DEG_TO_RAD);
  if (!Number.isFinite(dist) || dist <= 0) return null;
  return Number(Math.max(0.5, Math.min(60, dist)).toFixed(2));
}

/**
 * Pendiente porcentual correspondiente a un ángulo vertical en grados (`tan(θ) * 100`).
 */
export function computeSlopePercentFromPitch(pitchDegrees: number): number {
  const clamped = Math.max(-75, Math.min(75, Number.isFinite(pitchDegrees) ? pitchDegrees : 0));
  return Number((Math.tan(clamped * DEG_TO_RAD) * 100).toFixed(1));
}

export type CapturedCornerSource = 'gps' | 'camera-manual' | 'arcore';

export interface CapturedCorner {
  id: string;
  index: number;
  gps?: { lat: number; lng: number; accuracy?: number };
  localXZ?: { x: number; z: number };
  /** Elevación relativa en metros respecto a los pies del usuario o respecto a P1 */
  deltaY: number;
  source: CapturedCornerSource;
}

export type BuildPolygonResult =
  | {
      ok: true;
      verticesGps: GpsCoord[];
      vertexSeeds: GpsVertexSeed[];
      localPoints: Point2D[];
      areaM2: number;
      perimeterM: number;
      /** Mapa de elevaciones relativas (P1 = 0.00 m) listo para `fieldCalibrationProvider` (IDW) */
      vertexElevationsM: Record<string, number>;
      minDeltaYM: number;
      maxDeltaYM: number;
      reliefM: number;
    }
  | {
      ok: false;
      error: string;
    };

function offsetGpsByHeadingMeters(
  origin: GpsCoord,
  eastM: number,
  northM: number,
): GpsCoord {
  return enuToGps({ east: eastM, north: northM }, origin);
}

/**
 * Construye un polígono topográfico completo (georreferenciado + alturas relativas IDW)
 * a partir de una lista ordenada de N >= 3 esquinas capturadas en campo.
 */
export function buildPolygonFromCapturedCorners(
  corners: CapturedCorner[],
  options?: {
    fallbackP1Gps?: GpsCoord;
    /** Azimut en grados (0° Norte, 90° Este) del eje +X local cuando las esquinas son locales */
    compassHeadingDeg?: number;
  },
): BuildPolygonResult {
  if (!Array.isArray(corners) || corners.length < 3) {
    return {
      ok: false,
      error: 'Se requieren al menos 3 esquinas capturadas para cerrar un polígono válido.',
    };
  }

  const ordered = [...corners].sort((a, b) => a.index - b.index);
  const p1Gps: GpsCoord =
    ordered[0].gps !== undefined
      ? { lat: ordered[0].gps.lat, lng: ordered[0].gps.lng }
      : options?.fallbackP1Gps ?? { lat: 2.1929, lng: -76.6342 };

  const headingRad = ((options?.compassHeadingDeg ?? 90) * DEG_TO_RAD);
  // Eje +X apunta al azimut `compassHeadingDeg`; eje +Z (+Y local) gira +90° horario (Este->Sur)
  const uxEast = Math.sin(headingRad);
  const uxNorth = Math.cos(headingRad);
  const uzEast = Math.sin(headingRad + Math.PI / 2);
  const uzNorth = Math.cos(headingRad + Math.PI / 2);

  const verticesGps: GpsCoord[] = ordered.map((corner, idx) => {
    if (corner.gps && Number.isFinite(corner.gps.lat) && Number.isFinite(corner.gps.lng)) {
      return { lat: corner.gps.lat, lng: corner.gps.lng };
    }
    const lx = corner.localXZ?.x ?? 0;
    const lz = corner.localXZ?.z ?? 0;
    if (idx === 0 && Math.hypot(lx, lz) < 1e-6) {
      return { ...p1Gps };
    }
    const eastM = lx * uxEast + lz * uzEast;
    const northM = lx * uxNorth + lz * uzNorth;
    return offsetGpsByHeadingMeters(p1Gps, eastM, northM);
  });

  // Verificar que P1 y P2 no sean idénticos
  const frame = createLocalFrame(verticesGps[0], verticesGps[1]);
  const localPoints = verticesGps.map((g) => gpsToLocal(g, frame));

  if (Math.hypot(localPoints[1].x - localPoints[0].x, localPoints[1].y - localPoints[0].y) < 0.25) {
    return {
      ok: false,
      error: 'Las esquinas P1 y P2 están demasiado cerca (< 0.25 m). Captura vértices separados.',
    };
  }

  if (isPolygonSelfIntersecting(localPoints)) {
    return {
      ok: false,
      error:
        'El polígono se auto-cruza. Captura las esquinas siguiendo el perímetro en orden continuo (horario o antihorario).',
    };
  }

  const areaM2 = polygonArea(localPoints);
  const perimeterM = polygonPerimeter(localPoints);
  if (!Number.isFinite(areaM2) || areaM2 < 1.0) {
    return {
      ok: false,
      error: 'El área del polígono es demasiado pequeña (< 1 m²). Verifica las esquinas.',
    };
  }

  // Normalizar elevaciones relativas dejando P1 = 0.00 m para compatibilidad directa con IDW
  const baseY = Number.isFinite(ordered[0].deltaY) ? ordered[0].deltaY : 0;
  const vertexElevationsM: Record<string, number> = {};
  let minDeltaYM = 0;
  let maxDeltaYM = 0;

  const vertexSeeds: GpsVertexSeed[] = ordered.map((corner, idx) => {
    const id = corner.id || `P${idx + 1}`;
    const relY = idx === 0 ? 0 : Number(((corner.deltaY ?? 0) - baseY).toFixed(2));
    vertexElevationsM[id] = relY;
    if (relY < minDeltaYM) minDeltaYM = relY;
    if (relY > maxDeltaYM) maxDeltaYM = relY;

    return {
      id,
      shortLabel: `Esquina ${idx + 1}`,
      photoRef: id,
      cardinalHint: idx === 0 ? 'Origen (0,0)' : idx === 1 ? 'Eje +X' : `Esquina ${idx + 1}`,
      gps: verticesGps[idx],
    };
  });

  // Garantizar que P1 esté explícitamente presente en el mapa de elevaciones
  const p1Id = vertexSeeds[0]?.id ?? 'P1';
  vertexElevationsM[p1Id] = 0;

  return {
    ok: true,
    verticesGps,
    vertexSeeds,
    localPoints,
    areaM2: Number(areaM2.toFixed(2)),
    perimeterM: Number(perimeterM.toFixed(2)),
    vertexElevationsM,
    minDeltaYM: Number(minDeltaYM.toFixed(2)),
    maxDeltaYM: Number(maxDeltaYM.toFixed(2)),
    reliefM: Number((maxDeltaYM - minDeltaYM).toFixed(2)),
  };
}

export interface GpsAutoAnchorInput {
  userLat: number;
  userLng: number;
  accuracyM?: number;
  headingDeg: number;
  p1Gps: GpsCoord;
  p2Gps: GpsCoord;
  plotVerticesGps?: GpsCoord[];
}

export interface GpsAutoAnchorResult {
  /** Posición local del usuario respecto a P1 (en metros: X = a lo largo de P1→P2, Z = perpendicular) */
  localX: number;
  localZ: number;
  /** Distancia directa desde el usuario hasta P1 (m) */
  distanceToP1M: number;
  /** Distancia directa desde el usuario hasta el centroide del lote (m) */
  distanceToCenterM: number;
  /** Azimut real del eje P1→P2 del lote (grados respecto al Norte) */
  baselineAzimuthDeg: number;
  /** Offset inicial sugerido de orientación de brújula (grados, rango [-180, 180]) */
  initialHeadingOffsetDeg: number;
  /** Precisión reportada del GPS (m) */
  accuracyM: number;
  /** Advertencia clara si el usuario está > 50 m del terreno o si accuracy > 8 m */
  warnings: string[];
  isFarFromPlot: boolean;
  isLowAccuracy: boolean;
}

function normalizeSignedDeg(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  return Number(a.toFixed(1));
}

/**
 * Calcula el pre-posicionamiento automático del usuario sobre el lote usando GPS + Brújula.
 */
export function computeGpsAutoAnchor(input: GpsAutoAnchorInput): GpsAutoAnchorResult {
  const frame = createLocalFrame(input.p1Gps, input.p2Gps);
  const userLocal = gpsToLocal({ lat: input.userLat, lng: input.userLng }, frame);
  const localX = Number(userLocal.x.toFixed(3));
  const localZ = Number(userLocal.y.toFixed(3));
  const distanceToP1M = Number(Math.hypot(localX, localZ).toFixed(2));

  let centerLocal: Point2D = { x: 0, y: 0 };
  if (input.plotVerticesGps && input.plotVerticesGps.length >= 3) {
    const polyLocal = input.plotVerticesGps.map((g) => gpsToLocal(g, frame));
    centerLocal = polygonCentroid(polyLocal);
  } else {
    const p2Local = gpsToLocal(input.p2Gps, frame);
    centerLocal = { x: p2Local.x * 0.5, y: p2Local.y * 0.5 };
  }

  const distanceToCenterM = Number(
    Math.hypot(localX - centerLocal.x, localZ - centerLocal.y).toFixed(2),
  );
  const accuracyM = Number((input.accuracyM ?? 5).toFixed(1));
  const isFarFromPlot = distanceToCenterM > 50;
  const isLowAccuracy = accuracyM > 8;

  const warnings: string[] = [];
  if (isFarFromPlot) {
    warnings.push(
      `Estás a ${distanceToCenterM.toFixed(0)} m del centro del lote (> 50 m). Acércate al terreno o usa calibración manual P1→P2.`,
    );
  }
  if (isLowAccuracy) {
    warnings.push(
      `Precisión GPS baja (±${accuracyM.toFixed(1)} m > 8 m). Aléjate de árboles/techos o ajusta finamente en N/S/E/O.`,
    );
  }

  const initialHeadingOffsetDeg = normalizeSignedDeg(
    frame.baselineAzimuthDeg - (Number.isFinite(input.headingDeg) ? input.headingDeg : 0),
  );

  return {
    localX,
    localZ,
    distanceToP1M,
    distanceToCenterM,
    baselineAzimuthDeg: Number(frame.baselineAzimuthDeg.toFixed(1)),
    initialHeadingOffsetDeg,
    accuracyM,
    warnings,
    isFarFromPlot,
    isLowAccuracy,
  };
}

/**
 * Calcula una nueva esquina local relativa a una posición de referencia `(originX, originZ)`
 * usando distancia horizontal medida con cinta/pasos y rumbo relativo en grados.
 */
export function projectCornerFromBearingAndDistance(
  originX: number,
  originZ: number,
  horizontalDistanceM: number,
  relativeBearingDeg: number,
): { x: number; z: number } {
  const rad = relativeBearingDeg * DEG_TO_RAD;
  return {
    x: Number((originX + Math.cos(rad) * horizontalDistanceM).toFixed(3)),
    z: Number((originZ + Math.sin(rad) * horizontalDistanceM).toFixed(3)),
  };
}

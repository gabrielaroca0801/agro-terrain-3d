import type { EnuPoint, GpsCoord, LocalFrame, Point2D } from './types';

// Parámetros del elipsoide WGS84
const WGS84_A = 6378137.0; // Semieje mayor (m)
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Calcula los factores de escala local (metros por grado de latitud y longitud)
 * usando los radios de curvatura meridional (M) y vertical primo (N) del elipsoide WGS84.
 * Esto equivale a una proyección tangente local equirectangular con precisión submilimétrica
 * en parcelas agrícolas.
 */
export function getWgs84LocalScales(originLatDeg: number): {
  metersPerDegLat: number;
  metersPerDegLng: number;
} {
  const latRad = originLatDeg * DEG_TO_RAD;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const denom = Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);

  const primeVerticalN = WGS84_A / denom;
  const meridionalM = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom);

  return {
    metersPerDegLat: meridionalM * DEG_TO_RAD,
    metersPerDegLng: primeVerticalN * cosLat * DEG_TO_RAD,
  };
}

/**
 * Convierte una coordenada GPS (lat, lng) a plano tangente Este-Norte (ENU) en metros
 * respecto al origen.
 */
export function gpsToEnu(
  coord: GpsCoord,
  origin: GpsCoord,
  scales = getWgs84LocalScales(origin.lat),
): EnuPoint {
  return {
    east: (coord.lng - origin.lng) * scales.metersPerDegLng,
    north: (coord.lat - origin.lat) * scales.metersPerDegLat,
  };
}

/**
 * Proyección inversa: convierte coordenadas ENU (metros) a GPS (lat, lng).
 */
export function enuToGps(
  enu: EnuPoint,
  origin: GpsCoord,
  scales = getWgs84LocalScales(origin.lat),
): GpsCoord {
  return {
    lat: origin.lat + enu.north / scales.metersPerDegLat,
    lng: origin.lng + enu.east / scales.metersPerDegLng,
  };
}

/**
 * Crea un marco cartesiano local con origen (0, 0) en p1Gps y eje +X alineado hacia p2Gps.
 * El eje +Y queda perpendicular a la derecha del vector P1 -> P2 (hacia el interior del lote
 * para polígonos definidos en sentido horario).
 */
export function createLocalFrame(p1Gps: GpsCoord, p2Gps: GpsCoord): LocalFrame {
  const scales = getWgs84LocalScales(p1Gps.lat);
  const p2Enu = gpsToEnu(p2Gps, p1Gps, scales);
  const len = Math.hypot(p2Enu.east, p2Enu.north);

  const xAxisEnu: EnuPoint =
    len > 1e-9 ? { east: p2Enu.east / len, north: p2Enu.north / len } : { east: 1, north: 0 };

  // Rotación horaria de 90° en ENU: (E, N) -> (N, -E)
  // Si +X apunta al Este (1, 0), +Y apunta al Sur (0, -1), es decir hacia abajo en el plano 2D.
  const yAxisEnu: EnuPoint = {
    east: xAxisEnu.north,
    north: -xAxisEnu.east,
  };

  // Azimut geográfico (0° = Norte, 90° = Este, 180° = Sur, 270° = Oeste)
  const rawAzimuth = Math.atan2(xAxisEnu.east, xAxisEnu.north) * RAD_TO_DEG;
  const baselineAzimuthDeg = ((rawAzimuth % 360) + 360) % 360;

  return {
    originGps: { ...p1Gps },
    metersPerDegLat: scales.metersPerDegLat,
    metersPerDegLng: scales.metersPerDegLng,
    xAxisEnu,
    yAxisEnu,
    baselineAzimuthDeg,
  };
}

/**
 * Proyecta una coordenada GPS al plano cartesiano local (metros).
 */
export function gpsToLocal(coord: GpsCoord, frame: LocalFrame): Point2D {
  const enu = gpsToEnu(coord, frame.originGps, {
    metersPerDegLat: frame.metersPerDegLat,
    metersPerDegLng: frame.metersPerDegLng,
  });

  return {
    x: enu.east * frame.xAxisEnu.east + enu.north * frame.xAxisEnu.north,
    y: enu.east * frame.yAxisEnu.east + enu.north * frame.yAxisEnu.north,
  };
}

/**
 * Proyección inversa: convierte un punto local (x, y) en metros a GPS (lat, lng).
 */
export function localToGps(point: Point2D, frame: LocalFrame): GpsCoord {
  const enu: EnuPoint = {
    east: point.x * frame.xAxisEnu.east + point.y * frame.yAxisEnu.east,
    north: point.x * frame.xAxisEnu.north + point.y * frame.yAxisEnu.north,
  };

  return enuToGps(enu, frame.originGps, {
    metersPerDegLat: frame.metersPerDegLat,
    metersPerDegLng: frame.metersPerDegLng,
  });
}

/**
 * Devuelve el vector unitario del Norte Geográfico real expresado en el plano 2D local (Y hacia abajo).
 */
export function getTrueNorthVector(frame: LocalFrame): Point2D {
  return {
    x: frame.xAxisEnu.north,
    y: frame.yAxisEnu.north,
  };
}

/**
 * Calcula el azimut geográfico (grados desde el Norte real) de un segmento dirigido en el plano local.
 */
export function getLocalVectorAzimuthDeg(dx: number, dy: number, frame: LocalFrame): number {
  const east = dx * frame.xAxisEnu.east + dy * frame.yAxisEnu.east;
  const north = dx * frame.xAxisEnu.north + dy * frame.yAxisEnu.north;
  const deg = Math.atan2(east, north) * RAD_TO_DEG;
  return ((deg % 360) + 360) % 360;
}

/**
 * Devuelve el rumbo cardinal abreviado (N, NNE, NE, ..., NNO) para un azimut dado.
 */
export function formatCardinalFromAzimuth(azimuthDeg: number): string {
  const dirs = [
    'N',
    'NNE',
    'NE',
    'ENE',
    'E',
    'ESE',
    'SE',
    'SSE',
    'S',
    'SSO',
    'SO',
    'OSO',
    'O',
    'ONO',
    'NO',
    'NNO',
  ];
  const idx = Math.round((((azimuthDeg % 360) + 360) % 360) / 22.5) % 16;
  return dirs[idx];
}

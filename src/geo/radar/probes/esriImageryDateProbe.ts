import { ProbeTimeoutError, fetchJsonWithTimeout, isCallerAbortError } from '../http';
import type { EsriImageryDateResult, GeoBbox } from '../types';

const MONTHS_ES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

/**
 * Convierte el formato Esri `SRC_DATE2` (YYYYMMDD o YYYY-MM-DD) en etiqueta legible (ej. "Ago 2024")
 * y fecha JS para calcular antigüedad exacta.
 */
export function parseEsriCaptureDate(raw: unknown): {
  rawStr: string;
  label: string;
  date: Date;
} | null {
  if (raw === null || raw === undefined) return null;

  // ArcGIS REST suele devolver SRC_DATE / SRC_DATE2 como timestamp epoch en milisegundos
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && asNum > 600_000_000_000 && asNum < 4_102_444_800_000) {
    const date = new Date(asNum);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    if (year >= 1990 && year <= 2100) {
      const rawStr = `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
      return {
        rawStr,
        label: `${MONTHS_ES[month - 1]} ${year}`,
        date,
      };
    }
  }

  const digits = String(raw).replace(/\D/g, '');
  if (digits.length < 6) return null;

  const year = Number(digits.slice(0, 4));
  const month = Number(digits.slice(4, 6));
  const day = digits.length >= 8 ? Number(digits.slice(6, 8)) : 15;
  if (!Number.isFinite(year) || year < 1990 || year > 2100 || month < 1 || month > 12) {
    return null;
  }
  const safeDay = Number.isFinite(day) && day >= 1 && day <= 31 ? day : 15;
  const date = new Date(Date.UTC(year, month - 1, safeDay));
  return {
    rawStr: digits.slice(0, 8),
    label: `${MONTHS_ES[month - 1]} ${year}`,
    date,
  };
}

interface EsriIdentifyFeature {
  attributes?: Record<string, unknown>;
}

interface EsriIdentifyResponse {
  results?: EsriIdentifyFeature[];
}

function getAttr(attrs: Record<string, unknown>, ...keys: string[]): unknown {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(attrs)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = lowerMap.get(key.toLowerCase());
    if (val !== undefined && val !== null && String(val).trim() !== '' && String(val) !== 'Null') {
      return val;
    }
  }
  return undefined;
}

/**
 * Selecciona el registro de mayor detalle devuelto por World_Imagery/MapServer/identify
 * (menor `SRC_RES` numérico válido o mayor `MIN_MAP_LEVEL`).
 */
export function selectBestEsriImageryRecord(
  results: EsriIdentifyFeature[],
  now = new Date(),
): EsriImageryDateResult {
  const candidates = results
    .map((r) => r.attributes ?? {})
    .map((attrs) => {
      const resRaw = getAttr(attrs, 'SRC_RES', 'Resolution', 'RESOLUTION');
      const resNum = resRaw !== undefined ? Number(resRaw) : NaN;
      const minLvlRaw = getAttr(attrs, 'MIN_MAP_LEVEL', 'MinMapLevel');
      const minLvl = minLvlRaw !== undefined ? Number(minLvlRaw) : -1;
      const dateRaw = getAttr(attrs, 'SRC_DATE2', 'SRC_DATE', 'DATE');
      const parsedDate = parseEsriCaptureDate(dateRaw);
      const niceName = getAttr(attrs, 'NICE_NAME', 'SRC_DESC', 'SOURCE_INFO');

      return {
        resNum: Number.isFinite(resNum) && resNum > 0 ? resNum : Infinity,
        minLvl: Number.isFinite(minLvl) ? minLvl : -1,
        parsedDate,
        provider: niceName ? String(niceName).trim() : undefined,
      };
    })
    .filter((c) => c.parsedDate !== null || Number.isFinite(c.resNum) || Boolean(c.provider));

  if (candidates.length === 0) {
    return {
      status: 'none-found',
      isOutdated: false,
      message: 'Esri no devolvió metadatos de fecha para esta ubicación.',
    };
  }

  candidates.sort((a, b) => {
    if (a.resNum !== b.resNum) return a.resNum - b.resNum;
    if (Boolean(a.parsedDate) !== Boolean(b.parsedDate)) {
      return a.parsedDate ? -1 : 1;
    }
    return b.minLvl - a.minLvl;
  });

  const best = candidates[0];
  let ageYears: number | undefined;
  let isOutdated = false;
  if (best.parsedDate) {
    const diffMs = Math.max(0, now.getTime() - best.parsedDate.date.getTime());
    ageYears = Number((diffMs / (1000 * 60 * 60 * 24 * 365.25)).toFixed(1));
    isOutdated = ageYears > 3;
  }

  const resolutionM = Number.isFinite(best.resNum) ? Number(best.resNum.toFixed(2)) : undefined;

  return {
    status: 'ok',
    captureDateRaw: best.parsedDate?.rawStr,
    captureDateLabel: best.parsedDate?.label ?? 'Fecha no disp.',
    resolutionM,
    resolutionLabel: resolutionM !== undefined ? `${resolutionM.toFixed(2)} m/px` : 'HD',
    provider: best.provider ?? 'Esri World Imagery',
    ageYears,
    isOutdated,
  };
}

/**
 * Sonda 1: Auditor automático de fecha de captura, resolución y proveedor de Esri World Imagery.
 */
export async function probeEsriImageryDate(
  centroid: { lat: number; lng: number },
  bbox: GeoBbox,
  signal?: AbortSignal,
): Promise<EsriImageryDateResult> {
  // Asegurar un mapExtent no degenerado para que ArcGIS Identify consulte el nivel de máximo detalle
  const padLng = Math.max(0.0015, (bbox.maxLng - bbox.minLng) * 1.5);
  const padLat = Math.max(0.0015, (bbox.maxLat - bbox.minLat) * 1.5);
  const minLng = (centroid.lng - padLng).toFixed(6);
  const maxLng = (centroid.lng + padLng).toFixed(6);
  const minLat = (centroid.lat - padLat).toFixed(6);
  const maxLat = (centroid.lat + padLat).toFixed(6);

  const url =
    `https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/identify` +
    `?geometry=${centroid.lng.toFixed(6)},${centroid.lat.toFixed(6)}` +
    `&geometryType=esriGeometryPoint&sr=4326&layers=all&tolerance=2` +
    `&mapExtent=${minLng},${minLat},${maxLng},${maxLat}` +
    `&imageDisplay=600,600,96&returnGeometry=false&f=json`;

  try {
    const json = await fetchJsonWithTimeout<EsriIdentifyResponse>(url, signal);
    return selectBestEsriImageryRecord(Array.isArray(json.results) ? json.results : []);
  } catch (err) {
    if (isCallerAbortError(err, signal)) throw err;
    if (err instanceof ProbeTimeoutError) {
      return {
        status: 'timeout',
        isOutdated: false,
        message: 'Tiempo agotado consultando metadatos de Esri World Imagery.',
      };
    }
    return {
      status: 'error',
      isOutdated: false,
      message: 'No se pudo consultar la fecha de captura de Esri.',
    };
  }
}

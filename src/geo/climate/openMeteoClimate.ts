/**
 * Cliente climático $0 (sin API Key, no bloqueante) vía Open-Meteo Archive + Forecast.
 * Incluye caché en localStorage por zona redondeada a 2 decimales (TTL 24h),
 * timeout estricto de 7 s con AbortController y degradación limpia offline.
 * CERO imports de React, Leaflet o Three.js.
 */

import type {
  ClimateAnalysisData,
  ClimateForecastSummary,
  ClimateHistoricalSummary,
  ForecastDayStat,
  MonthlyClimateStat,
  TransplantWindowRating,
} from './types';

export const CLIMATE_TIMEOUT_MS = 7000;
export const CLIMATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas
const CACHE_STORAGE_PREFIX = 'agro-terrain:climate:v1:';

const MONTH_LABELS_ES = [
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
] as const;

const DAY_LABELS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;

interface CachedClimateEnvelope {
  savedAtMs: number;
  data: ClimateAnalysisData;
}

// Caché en memoria como respaldo cuando localStorage no está disponible (Node / privado)
const memoryCache = new Map<string, CachedClimateEnvelope>();

/**
 * Genera la clave espacial redondeada a 2 decimales (~1.1 km) para evitar consultas repetidas
 * al mover vértices unos metros, plantas o sliders.
 */
export function buildClimateZoneKey(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

function readCachedClimate(
  zoneKey: string,
  allowExpired = false,
  nowMs = Date.now(),
): ClimateAnalysisData | null {
  const checkEnvelope = (env: CachedClimateEnvelope | null): ClimateAnalysisData | null => {
    if (!env || !env.data) return null;
    const isFresh = nowMs - env.savedAtMs <= CLIMATE_CACHE_TTL_MS;
    if (!isFresh && !allowExpired) return null;
    return {
      ...env.data,
      fromCache: true,
    };
  };

  const mem = memoryCache.get(zoneKey) ?? null;
  const fromMem = checkEnvelope(mem);
  if (fromMem) return fromMem;

  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${CACHE_STORAGE_PREFIX}${zoneKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedClimateEnvelope;
    if (parsed && parsed.data) {
      memoryCache.set(zoneKey, parsed);
    }
    return checkEnvelope(parsed);
  } catch {
    return null;
  }
}

function writeCachedClimate(zoneKey: string, data: ClimateAnalysisData, nowMs = Date.now()): void {
  const env: CachedClimateEnvelope = { savedAtMs: nowMs, data };
  memoryCache.set(zoneKey, env);
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${CACHE_STORAGE_PREFIX}${zoneKey}`, JSON.stringify(env));
  } catch {
    // Cuota de localStorage llena o modo restringido: ignorar silenciosamente
  }
}

export function clearClimateCache(): void {
  memoryCache.clear();
  if (typeof localStorage === 'undefined') return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_STORAGE_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {
    // Ignorar
  }
}

function formatIsoDateUtc(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Calcula los últimos 12 meses calendario completos garantizando al menos 6 días de margen
 * respecto a hoy (Open-Meteo Archive tiene ~5 días de latencia de reanálisis ERA5).
 */
export function computeLast12CompleteMonthsRange(now: Date = new Date()): {
  startDate: string;
  endDate: string;
} {
  // Retrocedemos al menos 6 días desde hoy para determinar el último mes completo disponible
  const safeAnchor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6));
  // Último día del mes anterior al mes de safeAnchor
  const endObj = new Date(Date.UTC(safeAnchor.getUTCFullYear(), safeAnchor.getUTCMonth(), 0));
  // Primer día 11 meses antes del mes de endObj (total = 12 meses calendario completos)
  const startObj = new Date(Date.UTC(endObj.getUTCFullYear(), endObj.getUTCMonth() - 11, 1));
  return {
    startDate: formatIsoDateUtc(startObj),
    endDate: formatIsoDateUtc(endObj),
  };
}

async function fetchJsonWithAbortTimeout<T>(
  url: string,
  parentSignal?: AbortSignal,
  timeoutMs = CLIMATE_TIMEOUT_MS,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw Object.assign(new Error('Consulta climática cancelada'), { name: 'AbortError' });
  }

  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(url, { mode: 'cors', signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Open-Meteo HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (timedOut && !parentSignal?.aborted) {
      throw new Error(`Timeout clima (${timeoutMs} ms)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

interface OpenMeteoArchiveResponse {
  elevation?: number;
  daily?: {
    time?: string[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    precipitation_sum?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
    shortwave_radiation_sum?: (number | null)[];
  };
}

interface OpenMeteoForecastResponse {
  elevation?: number;
  daily?: {
    time?: string[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    precipitation_sum?: (number | null)[];
    precipitation_probability_max?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
  };
}

/**
 * Procesa la serie diaria de 12 meses de Open-Meteo Archive en estadísticas mensuales y anuales.
 */
export function aggregateArchiveResponse(
  raw: OpenMeteoArchiveResponse,
  startDate: string,
  endDate: string,
): { summary: ClimateHistoricalSummary; elevationMsnm: number | null } | null {
  const daily = raw?.daily;
  const times = daily?.time;
  if (!Array.isArray(times) || times.length === 0) return null;

  const tmaxArr = daily?.temperature_2m_max ?? [];
  const tminArr = daily?.temperature_2m_min ?? [];
  const precipArr = daily?.precipitation_sum ?? [];
  const windArr = daily?.wind_speed_10m_max ?? [];
  const radArr = daily?.shortwave_radiation_sum ?? [];

  interface Bucket {
    tmaxSum: number;
    tmaxN: number;
    tminSum: number;
    tminN: number;
    precipSum: number;
    radSum: number;
    radN: number;
    maxWind: number;
    frostDays: number;
  }

  const buckets: Bucket[] = Array.from({ length: 12 }, () => ({
    tmaxSum: 0,
    tmaxN: 0,
    tminSum: 0,
    tminN: 0,
    precipSum: 0,
    radSum: 0,
    radN: 0,
    maxWind: 0,
    frostDays: 0,
  }));

  let totalTmax = 0;
  let totalTmaxN = 0;
  let totalTmin = 0;
  let totalTminN = 0;
  let totalPrecip = 0;
  let totalRad = 0;
  let totalRadN = 0;
  let maxWindAll = 0;
  let frostDaysCount = 0;

  for (let i = 0; i < times.length; i++) {
    const iso = times[i];
    if (!iso || iso.length < 7) continue;
    const monthNum = Number(iso.slice(5, 7));
    if (!Number.isFinite(monthNum) || monthNum < 1 || monthNum > 12) continue;
    const b = buckets[monthNum - 1];

    const tmax = tmaxArr[i];
    if (typeof tmax === 'number' && Number.isFinite(tmax)) {
      b.tmaxSum += tmax;
      b.tmaxN++;
      totalTmax += tmax;
      totalTmaxN++;
    }

    const tmin = tminArr[i];
    if (typeof tmin === 'number' && Number.isFinite(tmin)) {
      b.tminSum += tmin;
      b.tminN++;
      totalTmin += tmin;
      totalTminN++;
      if (tmin <= 2.0) {
        b.frostDays++;
        frostDaysCount++;
      }
    }

    const pr = precipArr[i];
    if (typeof pr === 'number' && Number.isFinite(pr) && pr >= 0) {
      b.precipSum += pr;
      totalPrecip += pr;
    }

    const wind = windArr[i];
    if (typeof wind === 'number' && Number.isFinite(wind)) {
      if (wind > b.maxWind) b.maxWind = wind;
      if (wind > maxWindAll) maxWindAll = wind;
    }

    const rad = radArr[i];
    if (typeof rad === 'number' && Number.isFinite(rad) && rad >= 0) {
      b.radSum += rad;
      b.radN++;
      totalRad += rad;
      totalRadN++;
    }
  }

  const annualAvgTempMaxC = totalTmaxN > 0 ? Number((totalTmax / totalTmaxN).toFixed(1)) : 20;
  const annualAvgTempMinC = totalTminN > 0 ? Number((totalTmin / totalTminN).toFixed(1)) : 12;
  const annualAvgTempC = Number(((annualAvgTempMaxC + annualAvgTempMinC) * 0.5).toFixed(1));

  const monthly: MonthlyClimateStat[] = buckets.map((b, idx) => {
    const avgMax = b.tmaxN > 0 ? Number((b.tmaxSum / b.tmaxN).toFixed(1)) : annualAvgTempMaxC;
    const avgMin = b.tminN > 0 ? Number((b.tminSum / b.tminN).toFixed(1)) : annualAvgTempMinC;
    return {
      monthIndex: idx,
      monthLabel: MONTH_LABELS_ES[idx],
      avgTempMaxC: avgMax,
      avgTempMinC: avgMin,
      avgTempMeanC: Number(((avgMax + avgMin) * 0.5).toFixed(1)),
      totalPrecipMm: Number(b.precipSum.toFixed(1)),
      avgRadiationMjM2: b.radN > 0 ? Number((b.radSum / b.radN).toFixed(1)) : 0,
      maxWindKmh: Number(b.maxWind.toFixed(1)),
      frostDays: b.frostDays,
    };
  });

  const elevationMsnm =
    typeof raw.elevation === 'number' && Number.isFinite(raw.elevation)
      ? Math.round(raw.elevation)
      : null;

  return {
    elevationMsnm,
    summary: {
      startDate,
      endDate,
      monthly,
      annualAvgTempC,
      annualAvgTempMaxC,
      annualAvgTempMinC,
      annualPrecipMm: Math.round(totalPrecip),
      maxHistoricalWindKmh: Number(maxWindAll.toFixed(1)),
      avgSolarRadiationMjM2: totalRadN > 0 ? Number((totalRad / totalRadN).toFixed(1)) : 0,
      frostDaysCount,
    },
  };
}

/**
 * Evalúa si un día del pronóstico es ideal para trasplante (llovizna moderada/nublado
 * sin tormenta, viento extremo, helada ni golpe de calor seco).
 */
export function evaluateTransplantDay(day: {
  tempMaxC: number;
  tempMinC: number;
  precipMm: number;
  precipProbPct: number;
  maxWindKmh: number;
}): { rating: TransplantWindowRating; reason: string } {
  if (day.tempMinC <= 2.0) {
    return { rating: 'avoid', reason: 'Riesgo de helada nocturna' };
  }
  if (day.precipMm >= 25) {
    return { rating: 'avoid', reason: 'Lluvia intensa / tormenta' };
  }
  if (day.maxWindKmh >= 40) {
    return { rating: 'avoid', reason: 'Viento fuerte (>40 km/h)' };
  }
  if (day.tempMaxC >= 35 && day.precipMm < 1) {
    return { rating: 'avoid', reason: 'Calor seco excesivo (estrés hídrico)' };
  }

  // Día ideal: humedad/llovizna suave (1–18 mm) o nublado con probabilidad >= 35%, viento moderado
  const mildMoisture =
    (day.precipMm >= 1 && day.precipMm <= 18) ||
    (day.precipProbPct >= 35 && day.precipMm <= 18);
  const mildTemp = day.tempMaxC <= 32 && day.tempMinC >= 5;
  const calmWind = day.maxWindKmh < 32;

  if (mildMoisture && mildTemp && calmWind) {
    return { rating: 'ideal', reason: 'Llovizna suave / nublado · ideal para trasplante' };
  }

  return {
    rating: 'acceptable',
    reason:
      day.precipMm < 1
        ? 'Día seco moderado · trasplantar en tarde con riego'
        : 'Condición intermedia · vigilar drenaje',
  };
}

export function parseForecastResponse(
  raw: OpenMeteoForecastResponse,
): { summary: ClimateForecastSummary; elevationMsnm: number | null } | null {
  const daily = raw?.daily;
  const times = daily?.time;
  if (!Array.isArray(times) || times.length === 0) return null;

  const tmaxArr = daily?.temperature_2m_max ?? [];
  const tminArr = daily?.temperature_2m_min ?? [];
  const precipArr = daily?.precipitation_sum ?? [];
  const probArr = daily?.precipitation_probability_max ?? [];
  const windArr = daily?.wind_speed_10m_max ?? [];

  const days: ForecastDayStat[] = [];
  for (let i = 0; i < Math.min(7, times.length); i++) {
    const date = times[i];
    const parsedDate = new Date(`${date}T12:00:00Z`);
    const dayOfWeek = Number.isNaN(parsedDate.getTime())
      ? ''
      : DAY_LABELS_ES[parsedDate.getUTCDay()];
    const dayNum = date.slice(8, 10);
    const dayLabel = dayOfWeek ? `${dayOfWeek} ${dayNum}` : date;

    const tempMaxC = Number((tmaxArr[i] ?? 22).toFixed(1));
    const tempMinC = Number((tminArr[i] ?? 12).toFixed(1));
    const precipMm = Number(Math.max(0, precipArr[i] ?? 0).toFixed(1));
    const precipProbPct = Math.round(Math.max(0, Math.min(100, probArr[i] ?? 0)));
    const maxWindKmh = Number(Math.max(0, windArr[i] ?? 0).toFixed(1));

    const { rating, reason } = evaluateTransplantDay({
      tempMaxC,
      tempMinC,
      precipMm,
      precipProbPct,
      maxWindKmh,
    });

    days.push({
      date,
      dayLabel,
      tempMaxC,
      tempMinC,
      precipMm,
      precipProbPct,
      maxWindKmh,
      rating,
      reason,
    });
  }

  const idealDays = days.filter((d) => d.rating === 'ideal');
  const summaryText =
    idealDays.length > 0
      ? `${idealDays.length} ${idealDays.length === 1 ? 'día ideal' : 'días ideales'} para trasplante (${idealDays.map((d) => d.dayLabel).join(', ')}).`
      : days.some((d) => d.rating === 'acceptable')
        ? 'Sin llovizna óptima esta semana: trasplantar al final de la tarde con riego de establecimiento.'
        : 'Semana adversa (tormentas, viento fuerte o frío extremo): posponer trasplante en campo.';

  const elevationMsnm =
    typeof raw.elevation === 'number' && Number.isFinite(raw.elevation)
      ? Math.round(raw.elevation)
      : null;

  return {
    elevationMsnm,
    summary: {
      days,
      idealDaysCount: idealDays.length,
      summaryText,
    },
  };
}

/**
 * Consulta histórica (12 meses completos) + pronóstico 7 días en paralelo vía Open-Meteo ($0).
 * Usa caché localStorage de 24 h por zona redondeada a 2 decimales y fallback limpio offline.
 */
export async function fetchOpenMeteoClimateForLocation(
  lat: number,
  lng: number,
  options?: {
    signal?: AbortSignal;
    forceRefresh?: boolean;
    now?: Date;
  },
): Promise<ClimateAnalysisData> {
  const zoneKey = buildClimateZoneKey(lat, lng);
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();

  if (!options?.forceRefresh) {
    const freshCached = readCachedClimate(zoneKey, false, nowMs);
    if (freshCached) {
      return freshCached;
    }
  }

  const { startDate, endDate } = computeLast12CompleteMonthsRange(now);
  const latStr = lat.toFixed(4);
  const lngStr = lng.toFixed(4);

  const archiveUrl =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${latStr}&longitude=${lngStr}` +
    `&start_date=${startDate}&end_date=${endDate}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max,shortwave_radiation_sum&timezone=auto`;

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${latStr}&longitude=${lngStr}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=7`;

  const [archiveRes, forecastRes] = await Promise.allSettled([
    fetchJsonWithAbortTimeout<OpenMeteoArchiveResponse>(archiveUrl, options?.signal, CLIMATE_TIMEOUT_MS),
    fetchJsonWithAbortTimeout<OpenMeteoForecastResponse>(forecastUrl, options?.signal, CLIMATE_TIMEOUT_MS),
  ]);

  if (options?.signal?.aborted) {
    throw Object.assign(new Error('Consulta climática cancelada'), { name: 'AbortError' });
  }

  const parsedArchive =
    archiveRes.status === 'fulfilled'
      ? aggregateArchiveResponse(archiveRes.value, startDate, endDate)
      : null;
  const parsedForecast =
    forecastRes.status === 'fulfilled' ? parseForecastResponse(forecastRes.value) : null;

  if (!parsedArchive && !parsedForecast) {
    // Modo offline: intentar servir los últimos datos cacheados aunque hayan vencido las 24 h
    const staleCached = readCachedClimate(zoneKey, true, nowMs);
    if (staleCached) {
      return {
        ...staleCached,
        fromCache: true,
        isOfflineFallback: true,
        offlineMessage: 'Sin conexión: mostrando último registro climático en caché.',
      };
    }
    return {
      status: 'offline',
      zoneKey,
      lat,
      lng,
      elevationMsnm: null,
      fetchedAt: now.toISOString(),
      fromCache: false,
      isOfflineFallback: true,
      offlineMessage: 'Sin conexión: clima no disponible',
      historical: null,
      forecast: null,
    };
  }

  const data: ClimateAnalysisData = {
    status: parsedArchive && parsedForecast ? 'ready' : 'partial',
    zoneKey,
    lat,
    lng,
    elevationMsnm: parsedArchive?.elevationMsnm ?? parsedForecast?.elevationMsnm ?? null,
    fetchedAt: now.toISOString(),
    fromCache: false,
    isOfflineFallback: false,
    historical: parsedArchive?.summary ?? null,
    forecast: parsedForecast?.summary ?? null,
  };

  writeCachedClimate(zoneKey, data, nowMs);
  return data;
}

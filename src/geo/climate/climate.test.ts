import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aggregateArchiveResponse,
  buildClimateZoneKey,
  clearClimateCache,
  computeLast12CompleteMonthsRange,
  evaluatePlotCropSuitability,
  evaluateTransplantDay,
  fetchOpenMeteoClimateForLocation,
  parseForecastResponse,
  type ClimateAnalysisData,
} from './index';

afterEach(() => {
  clearClimateCache();
  vi.restoreAllMocks();
});

describe('Bloque 6 — Motor Climático (Open-Meteo) y Aptitud Agronómica', () => {
  it('calcula exactamente 12 meses calendario completos respetando latencia de Open-Meteo Archive', () => {
    const { startDate, endDate } = computeLast12CompleteMonthsRange(new Date('2027-01-01T12:00:00Z'));
    // 6 días antes de 2027-01-01 es 2026-12-26 => último mes completo anterior es Nov 2026
    expect(startDate).toBe('2025-12-01');
    expect(endDate).toBe('2026-11-30');

    const midMonth = computeLast12CompleteMonthsRange(new Date('2026-07-15T12:00:00Z'));
    expect(midMonth.startDate).toBe('2025-07-01');
    expect(midMonth.endDate).toBe('2026-06-30');
  });

  it('agrega serie histórica de 12 meses y pronóstico de ventana de trasplante 7 días', () => {
    const times: string[] = [];
    const tmax: number[] = [];
    const tmin: number[] = [];
    const rain: number[] = [];
    const wind: number[] = [];
    const rad: number[] = [];

    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      for (let d = 1; d <= 10; d++) {
        times.push(`2026-${mm}-${String(d).padStart(2, '0')}`);
        tmax.push(21);
        tmin.push(m === 1 && d <= 2 ? 1.5 : 12); // 2 días con riesgo de helada (<= 2°C)
        rain.push(15); // 150 mm/mes => 1800 mm/año
        wind.push(m === 8 && d === 1 ? 49 : 22);
        rad.push(16.5);
      }
    }

    const parsed = aggregateArchiveResponse(
      {
        elevation: 2256,
        daily: {
          time: times,
          temperature_2m_max: tmax,
          temperature_2m_min: tmin,
          precipitation_sum: rain,
          wind_speed_10m_max: wind,
          shortwave_radiation_sum: rad,
        },
      },
      '2026-01-01',
      '2026-12-31',
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.elevationMsnm).toBe(2256);
    expect(parsed!.summary.monthly).toHaveLength(12);
    expect(parsed!.summary.annualPrecipMm).toBe(1800);
    expect(parsed!.summary.maxHistoricalWindKmh).toBe(49);
    expect(parsed!.summary.frostDaysCount).toBe(2);
    expect(parsed!.summary.avgSolarRadiationMjM2).toBeCloseTo(16.5, 1);

    // Evaluador de ventana de trasplante
    expect(
      evaluateTransplantDay({
        tempMaxC: 21,
        tempMinC: 12,
        precipMm: 6,
        precipProbPct: 65,
        maxWindKmh: 16,
      }).rating,
    ).toBe('ideal');

    expect(
      evaluateTransplantDay({
        tempMaxC: 20,
        tempMinC: 11,
        precipMm: 38,
        precipProbPct: 95,
        maxWindKmh: 45,
      }).rating,
    ).toBe('avoid');

    const forecast = parseForecastResponse({
      elevation: 2256,
      daily: {
        time: ['2027-01-02', '2027-01-03'],
        temperature_2m_max: [20, 22],
        temperature_2m_min: [11, 12],
        precipitation_sum: [5.2, 32],
        precipitation_probability_max: [60, 90],
        wind_speed_10m_max: [14, 44],
      },
    });
    expect(forecast?.summary.idealDaysCount).toBe(1);
  });

  it('usa caché por zona redondeada a 2 decimales y maneja modo offline limpiamente', async () => {
    expect(buildClimateZoneKey(2.192827, -76.634058)).toBe('2.19,-76.63');

    const fetchMock = vi.fn().mockRejectedValue(new Error('Network offline'));
    vi.stubGlobal('fetch', fetchMock);

    const offlineRes = await fetchOpenMeteoClimateForLocation(2.1928, -76.634);
    expect(offlineRes.status).toBe('offline');
    expect(offlineRes.offlineMessage).toContain('Sin conexión');
    expect(fetchMock).toHaveBeenCalledTimes(2); // archive + forecast en paralelo
  });

  it('emite semáforo agronómico correcto: alerta Maracuyá >2000m y recomienda Granadilla/Mora, viento >45 y lluvia >2200mm', () => {
    const highlandClimate: ClimateAnalysisData = {
      status: 'ready',
      zoneKey: '2.19,-76.63',
      lat: 2.19,
      lng: -76.63,
      elevationMsnm: 2256,
      fetchedAt: '2027-01-01T12:00:00Z',
      fromCache: false,
      isOfflineFallback: false,
      historical: {
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        monthly: [],
        annualAvgTempC: 16.4,
        annualAvgTempMaxC: 20.8,
        annualAvgTempMinC: 12.0,
        annualPrecipMm: 2380,
        maxHistoricalWindKmh: 52,
        avgSolarRadiationMjM2: 15.8,
        frostDaysCount: 0,
      },
      forecast: null,
    };

    // Caso 1: Maracuyá a 2256 msnm => Riesgo climático + sugiere Granadilla o Mora + viento >45 + lluvia >2200
    const maracuyaReport = evaluatePlotCropSuitability({
      activeCropProfileId: 'maracuya',
      demElevationMsnm: 2256,
      climate: highlandClimate,
      waterloggingAreaPct: 14,
    });

    expect(maracuyaReport.activeEvaluation.level).toBe('high-risk');
    expect(maracuyaReport.activeEvaluation.findings.some((f) => f.detail.includes('2.000 msnm'))).toBe(true);
    expect(maracuyaReport.activeEvaluation.findings.some((f) => f.action?.includes('4 m'))).toBe(true);
    expect(maracuyaReport.activeEvaluation.findings.some((f) => f.action?.includes('caballones'))).toBe(true);
    expect(maracuyaReport.top3Crops.map((c) => c.cropId)).toContain('granadilla');
    expect(maracuyaReport.top3Crops.map((c) => c.cropId)).toContain('mora_uchuva');

    // Caso 2: Granadilla a 2150 msnm con clima óptimo => Semáforo Óptimo
    const granadillaReport = evaluatePlotCropSuitability({
      activeCropProfileId: 'granadilla',
      demElevationMsnm: 2150,
      climate: {
        ...highlandClimate,
        historical: {
          ...highlandClimate.historical!,
          annualPrecipMm: 1850,
          maxHistoricalWindKmh: 30,
        },
      },
      waterloggingAreaPct: 2,
    });

    expect(granadillaReport.activeEvaluation.level).toBe('optimal');
    expect(granadillaReport.activeEvaluation.score).toBeGreaterThanOrEqual(85);
  });
});

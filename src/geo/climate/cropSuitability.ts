/**
 * Evaluador Agronómico por Piso Térmico y Clima Real (Bloque 6).
 * Cruza altitud real (DEM activo u Open-Meteo) + clima histórico 12 meses + hidrología
 * para emitir semáforo, puntuación 0–100, hallazgos accionables y Top 3 cultivos recomendados.
 * CERO imports de React, Leaflet o Three.js.
 */

import type {
  ClimateAnalysisData,
  CropAgronomicProfile,
  CropSuitabilityEvaluation,
  CropSuitabilityFinding,
  PlotSuitabilityReport,
  SuitabilityCropId,
  SuitabilityLevel,
} from './types';

export const CROP_AGRONOMIC_PROFILES: readonly CropAgronomicProfile[] = [
  {
    id: 'maracuya',
    catalogCropId: 'maracuya',
    name: 'Maracuyá',
    shortName: 'Maracuyá',
    optimalAltMinM: 0,
    optimalAltMaxM: 1300,
    tolerableAltMinM: 0,
    tolerableAltMaxM: 1650,
    optimalTempMinC: 22,
    optimalTempMaxC: 30,
    tolerableTempMinC: 18,
    tolerableTempMaxC: 34,
    optimalRainMinMm: 1000,
    optimalRainMaxMm: 2000,
    tolerableRainMinMm: 800,
    tolerableRainMaxMm: 2400,
    frostSensitive: true,
    windCautionKmh: 45,
    waterloggingSensitivity: 'high',
    notes: 'Passiflora de clima cálido-templado. Por encima de 1.600 msnm alarga el ciclo y >2.000 msnm pierde grados Brix.',
  },
  {
    id: 'granadilla',
    catalogCropId: 'granadilla',
    name: 'Granadilla',
    shortName: 'Granadilla',
    optimalAltMinM: 1400,
    optimalAltMaxM: 2300,
    tolerableAltMinM: 1150,
    tolerableAltMaxM: 2550,
    optimalTempMinC: 15,
    optimalTempMaxC: 22,
    tolerableTempMinC: 12,
    tolerableTempMaxC: 25,
    optimalRainMinMm: 1200,
    optimalRainMaxMm: 2200,
    tolerableRainMinMm: 900,
    tolerableRainMaxMm: 2600,
    frostSensitive: true,
    windCautionKmh: 45,
    waterloggingSensitivity: 'high',
    notes: 'Passiflora andina ideal para clima medio-frío moderado (1.400–2.300 msnm).',
  },
  {
    id: 'aji_pique',
    catalogCropId: 'aji_pique',
    name: 'Ají Pique',
    shortName: 'Ají Pique',
    optimalAltMinM: 0,
    optimalAltMaxM: 1800,
    tolerableAltMinM: 0,
    tolerableAltMaxM: 2100,
    optimalTempMinC: 18,
    optimalTempMaxC: 30,
    tolerableTempMinC: 15,
    tolerableTempMaxC: 34,
    optimalRainMinMm: 800,
    optimalRainMaxMm: 1800,
    tolerableRainMinMm: 600,
    tolerableRainMaxMm: 2200,
    frostSensitive: true,
    windCautionKmh: 45,
    waterloggingSensitivity: 'extreme',
    notes: 'Solanácea sensible a encharcamiento radicular (Phytophthora/Ralstonia) y a heladas.',
  },
  {
    id: 'mora_uchuva',
    catalogCropId: 'mora_uchuva',
    name: 'Mora / Uchuva',
    shortName: 'Mora / Uchuva',
    optimalAltMinM: 1800,
    optimalAltMaxM: 2800,
    tolerableAltMinM: 1500,
    tolerableAltMaxM: 3100,
    optimalTempMinC: 12,
    optimalTempMaxC: 19,
    tolerableTempMinC: 9,
    tolerableTempMaxC: 22,
    optimalRainMinMm: 1200,
    optimalRainMaxMm: 2200,
    tolerableRainMinMm: 900,
    tolerableRainMaxMm: 2600,
    frostSensitive: false,
    windCautionKmh: 50,
    waterloggingSensitivity: 'moderate',
    notes: 'Frutales de clima frío andino con alta rusticidad en pisos de 1.800–2.800 msnm.',
  },
  {
    id: 'cafe',
    catalogCropId: 'cafe_frutales',
    name: 'Café',
    shortName: 'Café',
    optimalAltMinM: 1200,
    optimalAltMaxM: 2000,
    tolerableAltMinM: 950,
    tolerableAltMaxM: 2250,
    optimalTempMinC: 18,
    optimalTempMaxC: 23,
    tolerableTempMinC: 15,
    tolerableTempMaxC: 26,
    optimalRainMinMm: 1400,
    optimalRainMaxMm: 2400,
    tolerableRainMinMm: 1000,
    tolerableRainMaxMm: 2800,
    frostSensitive: true,
    windCautionKmh: 45,
    waterloggingSensitivity: 'moderate',
    notes: 'Café arábica de altura, óptimo en zona cafetera (1.200–2.000 msnm).',
  },
  {
    id: 'aguacate',
    catalogCropId: 'cafe_frutales',
    name: 'Aguacate',
    shortName: 'Aguacate',
    optimalAltMinM: 1600,
    optimalAltMaxM: 2400,
    tolerableAltMinM: 1200,
    tolerableAltMaxM: 2650,
    optimalTempMinC: 14,
    optimalTempMaxC: 22,
    tolerableTempMinC: 11,
    tolerableTempMaxC: 26,
    optimalRainMinMm: 1000,
    optimalRainMaxMm: 2000,
    tolerableRainMinMm: 800,
    tolerableRainMaxMm: 2400,
    frostSensitive: true,
    windCautionKmh: 45,
    waterloggingSensitivity: 'extreme',
    notes: 'Aguacate Hass de altura: extremadamente sensible al encharcamiento (tristeza / Phytophthora cinnamomi).',
  },
  {
    id: 'citricos',
    catalogCropId: 'cafe_frutales',
    name: 'Cítricos',
    shortName: 'Cítricos',
    optimalAltMinM: 0,
    optimalAltMaxM: 1600,
    tolerableAltMinM: 0,
    tolerableAltMaxM: 1950,
    optimalTempMinC: 20,
    optimalTempMaxC: 30,
    tolerableTempMinC: 16,
    tolerableTempMaxC: 34,
    optimalRainMinMm: 900,
    optimalRainMaxMm: 2000,
    tolerableRainMinMm: 700,
    tolerableRainMaxMm: 2400,
    frostSensitive: true,
    windCautionKmh: 50,
    waterloggingSensitivity: 'high',
    notes: 'Limón Tahití / naranja / mandarina: alto rendimiento en pisos cálido y templado.',
  },
] as const;

export function getThermalFloorLabel(altitudeMsnm: number | null): string {
  if (altitudeMsnm === null || !Number.isFinite(altitudeMsnm)) return 'Piso térmico no disponible';
  if (altitudeMsnm < 1000) return 'Cálido (<1.000 msnm)';
  if (altitudeMsnm < 1800) return 'Templado (1.000–1.800 msnm)';
  if (altitudeMsnm < 2400) return 'Frío moderado (1.800–2.400 msnm)';
  if (altitudeMsnm < 3000) return 'Frío alto (2.400–3.000 msnm)';
  return 'Páramo (>3.000 msnm)';
}

export function resolveSuitabilityCropId(
  cropProfileId?: string,
  cropZoneMode?: string,
  altitudeMsnm?: number | null,
): SuitabilityCropId {
  if (cropProfileId === 'granadilla' || cropZoneMode === 'granadilla_only') return 'granadilla';
  if (cropProfileId === 'aji_pique') return 'aji_pique';
  if (cropProfileId === 'mora_uchuva') return 'mora_uchuva';
  if (cropProfileId === 'cafe') return 'cafe';
  if (cropProfileId === 'aguacate') return 'aguacate';
  if (cropProfileId === 'citricos') return 'citricos';
  if (cropProfileId === 'cafe_frutales') {
    if (altitudeMsnm !== null && altitudeMsnm !== undefined) {
      if (altitudeMsnm >= 2050) return 'aguacate';
      if (altitudeMsnm < 1100) return 'citricos';
    }
    return 'cafe';
  }
  return 'maracuya';
}

function getSuitabilityLevelLabel(level: SuitabilityLevel): string {
  if (level === 'optimal') return 'Óptimo';
  if (level === 'manageable') return 'Viable con manejo';
  return 'Riesgo climático';
}

/**
 * Evalúa un perfil de cultivo específico frente a la altitud real, clima histórico y encharcamiento.
 */
export function evaluateCropProfileSuitability(
  profile: CropAgronomicProfile,
  params: {
    altitudeMsnm: number | null;
    altitudeSourceLabel: string;
    climate: ClimateAnalysisData | null;
    waterloggingAreaPct?: number;
  },
): CropSuitabilityEvaluation {
  const { altitudeMsnm, altitudeSourceLabel, climate, waterloggingAreaPct = 0 } = params;
  const hist = climate?.historical ?? null;
  const thermalFloorLabel = getThermalFloorLabel(altitudeMsnm);
  const findings: CropSuitabilityFinding[] = [];

  let score = 100;
  let hardHighRisk = false;

  // 1. Altitud / Piso térmico
  if (altitudeMsnm !== null) {
    if (altitudeMsnm >= profile.optimalAltMinM && altitudeMsnm <= profile.optimalAltMaxM) {
      findings.push({
        id: `${profile.id}-alt-ok`,
        factor: 'altitude',
        severity: 'ok',
        title: `Piso térmico óptimo (${Math.round(altitudeMsnm)} msnm)`,
        detail: `${profile.name} se desarrolla de forma óptima entre ${profile.optimalAltMinM} y ${profile.optimalAltMaxM} msnm.`,
      });
    } else if (
      profile.id === 'maracuya' &&
      altitudeMsnm > 2000
    ) {
      score -= 48;
      hardHighRisk = true;
      findings.push({
        id: 'maracuya-alt-cold',
        factor: 'altitude',
        severity: 'danger',
        title: `Altitud fría marginal para Maracuyá (${Math.round(altitudeMsnm)} msnm)`,
        detail:
          'Por encima de 2.000 msnm el Maracuyá sufre crecimiento muy lento, baja polinización, fruta ácida con baja dulzura (°Brix) y alta presión de enfermedades.',
        action:
          'Considera cambiar a Granadilla (óptima 1.400–2.300 msnm) o Mora / Uchuva (1.800–2.800 msnm), ideales para este piso térmico.',
      });
    } else if (profile.id === 'maracuya' && altitudeMsnm > 1600) {
      score -= 28;
      findings.push({
        id: 'maracuya-alt-slow',
        factor: 'altitude',
        severity: 'warning',
        title: `Altitud límite superior para Maracuyá (${Math.round(altitudeMsnm)} msnm)`,
        detail:
          'Por encima de 1.600 msnm el ciclo vegetativo es más lento y el rendimiento se reduce frente a zonas cálidas (0–1.300 msnm).',
        action:
          'Ubicar en la ladera más soleada, proteger del viento frío o evaluar Granadilla como alternativa de mayor rentabilidad.',
      });
    } else if (altitudeMsnm >= profile.tolerableAltMinM && altitudeMsnm <= profile.tolerableAltMaxM) {
      score -= 18;
      const isHigh = altitudeMsnm > profile.optimalAltMaxM;
      findings.push({
        id: `${profile.id}-alt-warn`,
        factor: 'altitude',
        severity: 'warning',
        title: `Altitud ${isHigh ? 'en límite alto' : 'en límite bajo'} (${Math.round(altitudeMsnm)} msnm)`,
        detail: `El rango óptimo de ${profile.name} es ${profile.optimalAltMinM}–${profile.optimalAltMaxM} msnm (tolerable ${profile.tolerableAltMinM}–${profile.tolerableAltMaxM} msnm).`,
        action: isHigh
          ? 'Seleccionar variedades adaptadas a clima más fresco y maximizar exposición solar.'
          : 'Monitorear estrés térmico y plagas típicas de piso más cálido.',
      });
    } else {
      const distOut =
        altitudeMsnm < profile.tolerableAltMinM
          ? profile.tolerableAltMinM - altitudeMsnm
          : altitudeMsnm - profile.tolerableAltMaxM;
      score -= Math.min(52, 34 + Math.round(distOut / 40));
      if (distOut > 200) hardHighRisk = true;
      findings.push({
        id: `${profile.id}-alt-danger`,
        factor: 'altitude',
        severity: 'danger',
        title: `Fuera de piso térmico recomendado (${Math.round(altitudeMsnm)} msnm)`,
        detail: `${profile.name} requiere entre ${profile.optimalAltMinM} y ${profile.optimalAltMaxM} msnm (límite máximo tolerable ${profile.tolerableAltMaxM} msnm).`,
        action: 'Revisa el ranking de los 3 cultivos mejor adaptados a esta altitud.',
      });
    }
  }

  // 2. Temperatura media anual y riesgo de heladas
  if (hist) {
    const tMean = hist.annualAvgTempC;
    if (tMean >= profile.optimalTempMinC && tMean <= profile.optimalTempMaxC) {
      findings.push({
        id: `${profile.id}-temp-ok`,
        factor: 'temperature',
        severity: 'ok',
        title: `Temperatura media favorable (${tMean.toFixed(1)} °C)`,
        detail: `Dentro del rango térmico óptimo de ${profile.name} (${profile.optimalTempMinC}–${profile.optimalTempMaxC} °C).`,
      });
    } else if (tMean >= profile.tolerableTempMinC && tMean <= profile.tolerableTempMaxC) {
      score -= 16;
      findings.push({
        id: `${profile.id}-temp-warn`,
        factor: 'temperature',
        severity: 'warning',
        title: `Temperatura ${tMean < profile.optimalTempMinC ? 'fresca' : 'cálida'} para ${profile.name} (${tMean.toFixed(1)} °C)`,
        detail: `Rango óptimo ${profile.optimalTempMinC}–${profile.optimalTempMaxC} °C (mínima media ${hist.annualAvgTempMinC.toFixed(1)} °C / máxima ${hist.annualAvgTempMaxC.toFixed(1)} °C).`,
        action:
          tMean < profile.optimalTempMinC
            ? 'Usar acolchado (mulch) y barreras cortaviento para mejorar microclima.'
            : 'Garantizar riego oportuno y cobertura vegetal para reducir temperatura del suelo.',
      });
    } else {
      const diffC =
        tMean < profile.tolerableTempMinC
          ? profile.tolerableTempMinC - tMean
          : tMean - profile.tolerableTempMaxC;
      score -= Math.min(38, 24 + Math.round(diffC * 4));
      if (diffC >= 3) hardHighRisk = true;
      findings.push({
        id: `${profile.id}-temp-danger`,
        factor: 'temperature',
        severity: 'danger',
        title: `Temperatura fuera de rango (${tMean.toFixed(1)} °C)`,
        detail: `${profile.name} exige idealmente ${profile.optimalTempMinC}–${profile.optimalTempMaxC} °C; el promedio histórico anual es ${tMean.toFixed(1)} °C.`,
        action: 'Evaluar cultivos adaptados a este régimen térmico o manejo protegido.',
      });
    }

    // Heladas (Tmin <= 2°C)
    if (hist.frostDaysCount > 0) {
      if (profile.frostSensitive) {
        const penalty = hist.frostDaysCount >= 5 ? 24 : 14;
        score -= penalty;
        if (hist.frostDaysCount >= 8) hardHighRisk = true;
        findings.push({
          id: `${profile.id}-frost`,
          factor: 'frost',
          severity: hist.frostDaysCount >= 5 ? 'danger' : 'warning',
          title: `Riesgo de heladas (${hist.frostDaysCount} días/año ≤ 2 °C)`,
          detail: `${profile.name} es sensible al daño por frío y heladas de radiación nocturna.`,
          action: 'Evitar sembrar en hondonadas donde se acumula aire frío; instalar barreras vivas.',
        });
      } else {
        score -= 4;
        findings.push({
          id: `${profile.id}-frost-mild`,
          factor: 'frost',
          severity: 'warning',
          title: `Noches muy frías registradas (${hist.frostDaysCount} días ≤ 2 °C)`,
          detail: `${profile.name} tolera clima frío mejor que cultivos tropicales, pero requiere monitoreo en floración.`,
        });
      }
    }

    // 3. Precipitación anual (mm/año)
    const rain = hist.annualPrecipMm;
    if (rain >= profile.optimalRainMinMm && rain <= profile.optimalRainMaxMm) {
      findings.push({
        id: `${profile.id}-rain-ok`,
        factor: 'rainfall',
        severity: 'ok',
        title: `Lluvia anual adecuada (${rain.toLocaleString('es-CO')} mm/año)`,
        detail: `Cubre el requerimiento óptimo de ${profile.name} (${profile.optimalRainMinMm.toLocaleString('es-CO')}–${profile.optimalRainMaxMm.toLocaleString('es-CO')} mm/año).`,
      });
    } else if (rain > 2200) {
      const highWetPenalty =
        profile.waterloggingSensitivity === 'extreme'
          ? 24
          : profile.waterloggingSensitivity === 'high'
            ? 18
            : 12;
      score -= highWetPenalty;
      findings.push({
        id: `${profile.id}-rain-excess`,
        factor: 'rainfall',
        severity: rain > profile.tolerableRainMaxMm ? 'danger' : 'warning',
        title: `Alta pluviosidad anual (${rain.toLocaleString('es-CO')} mm/año)`,
        detail:
          'Exceso de lluvia eleva el riesgo de hongos foliares y pudrición radicular (Fusarium / Phytophthora).',
        action:
          'Construir caballones elevados de 15–20 cm, zanjas de drenaje perimetrales y ampliar ventilación entre surcos.',
      });
    } else if (rain < profile.optimalRainMinMm) {
      const deficitPenalty = rain < profile.tolerableRainMinMm ? 22 : 12;
      score -= deficitPenalty;
      findings.push({
        id: `${profile.id}-rain-low`,
        factor: 'rainfall',
        severity: rain < profile.tolerableRainMinMm ? 'danger' : 'warning',
        title: `Déficit hídrico anual (${rain.toLocaleString('es-CO')} mm/año)`,
        detail: `Por debajo del rango óptimo de ${profile.name} (${profile.optimalRainMinMm.toLocaleString('es-CO')} mm/año).`,
        action: 'Planificar riego por goteo y reservorio para los meses más secos del climograma.',
      });
    } else {
      score -= 8;
      findings.push({
        id: `${profile.id}-rain-high`,
        factor: 'rainfall',
        severity: 'warning',
        title: `Lluvia por encima del óptimo (${rain.toLocaleString('es-CO')} mm/año)`,
        detail: `Ligeramente superior al ideal de ${profile.name}.`,
        action: 'Mantener drenaje superficial activo y poda fitosanitaria preventiva.',
      });
    }

    // 4. Ráfagas históricas de viento
    if (hist.maxHistoricalWindKmh > profile.windCautionKmh) {
      score -= 10;
      findings.push({
        id: `${profile.id}-wind-high`,
        factor: 'wind',
        severity: 'warning',
        title: `Ráfagas fuertes registradas (${hist.maxHistoricalWindKmh.toFixed(0)} km/h)`,
        detail:
          'Vientos > 45 km/h incrementan el empuje lateral sobre espalderas, emparrados y copas cargadas de fruta.',
        action:
          'Bajar vano de postes a 4 m, reforzar tensores de cabecera y establecer cortavientos en el borde de barlovento.',
      });
    }
  }

  // 5. Cruce con encharcamiento topográfico (si existe hidrología activa)
  if (waterloggingAreaPct >= 10) {
    const wlPenalty =
      profile.waterloggingSensitivity === 'extreme'
        ? 16
        : profile.waterloggingSensitivity === 'high'
          ? 10
          : 5;
    score -= wlPenalty;
    findings.push({
      id: `${profile.id}-wl-risk`,
      factor: 'waterlogging',
      severity: profile.waterloggingSensitivity === 'extreme' ? 'danger' : 'warning',
      title: `Sensibilidad al encharcamiento (${waterloggingAreaPct.toFixed(0)}% del lote)`,
      detail: `${profile.name} tiene sensibilidad ${
        profile.waterloggingSensitivity === 'extreme'
          ? 'muy alta (riesgo severo de pudrición radicular)'
          : profile.waterloggingSensitivity === 'high'
            ? 'alta (riesgo de Fusarium)'
            : 'moderada'
      } en depresiones del terreno.`,
      action: 'Trazar zanja de drenaje en los corredores azules y sembrar sobre caballones altos.',
    });
  }

  const finalScore = Math.max(5, Math.min(100, Math.round(score)));
  let level: SuitabilityLevel;
  if (hardHighRisk || finalScore < 48) {
    level = 'high-risk';
  } else if (finalScore < 75) {
    level = 'manageable';
  } else {
    level = 'optimal';
  }

  return {
    cropId: profile.id,
    catalogCropId: profile.catalogCropId,
    cropName: profile.name,
    shortName: profile.shortName,
    level,
    levelLabel: getSuitabilityLevelLabel(level),
    score: finalScore,
    altitudeMsnm,
    altitudeSourceLabel,
    thermalFloorLabel,
    findings,
    suggestedAlternativeNames: [],
  };
}

/**
 * Emite el diagnóstico completo de aptitud agronómica para el cultivo activo
 * y el ranking de los 3 cultivos del catálogo mejor adaptados al lote.
 */
export function evaluatePlotCropSuitability(params: {
  activeCropProfileId?: string;
  activeCropZoneMode?: string;
  demElevationMsnm?: number | null;
  climate: ClimateAnalysisData | null;
  waterloggingAreaPct?: number;
}): PlotSuitabilityReport {
  const altitudeMsnm =
    params.demElevationMsnm !== null &&
    params.demElevationMsnm !== undefined &&
    Number.isFinite(params.demElevationMsnm)
      ? Math.round(params.demElevationMsnm)
      : params.climate?.elevationMsnm ?? null;

  const altitudeSourceLabel =
    params.demElevationMsnm !== null && params.demElevationMsnm !== undefined
      ? 'DEM activo'
      : params.climate?.elevationMsnm !== null && params.climate?.elevationMsnm !== undefined
        ? 'Open-Meteo'
        : 'No disponible';

  const activeCropId = resolveSuitabilityCropId(
    params.activeCropProfileId,
    params.activeCropZoneMode,
    altitudeMsnm,
  );

  const allEvaluations = CROP_AGRONOMIC_PROFILES.map((profile) =>
    evaluateCropProfileSuitability(profile, {
      altitudeMsnm,
      altitudeSourceLabel,
      climate: params.climate,
      waterloggingAreaPct: params.waterloggingAreaPct,
    }),
  );

  const sorted = [...allEvaluations].sort((a, b) => b.score - a.score);
  const top3Crops = sorted.slice(0, 3);

  const rawActive =
    allEvaluations.find((ev) => ev.cropId === activeCropId) ?? allEvaluations[0];

  const suggestedAlternativeNames =
    rawActive.level !== 'optimal'
      ? top3Crops.filter((c) => c.cropId !== rawActive.cropId).map((c) => c.cropName)
      : [];

  const activeEvaluation: CropSuitabilityEvaluation = {
    ...rawActive,
    suggestedAlternativeNames,
  };

  return {
    activeEvaluation,
    allEvaluations,
    top3Crops,
    altitudeMsnm,
    altitudeSourceLabel,
    thermalFloorLabel: getThermalFloorLabel(altitudeMsnm),
  };
}

/**
 * Generador de Calendario Agronómico de Labores y Exportador RFC 5545 (.ics) (Bloque 8).
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import { CROP_PHENOLOGY_PROFILES, type GrowthCropId } from './growthModel';

export type CalendarPhaseId = 'pre_planting' | 'planting_training' | 'management' | 'harvest';

export interface AgronomicCalendarTask {
  id: string;
  phase: CalendarPhaseId;
  phaseLabel: string;
  /** Desfase en días respecto a la fecha de trasplante (negativo = pre-siembra) */
  dayOffset: number;
  /** Fecha exacta YYYY-MM-DD */
  dateIso: string;
  title: string;
  description: string;
}

export interface CalendarGenerationInput {
  /** Fecha objetivo de trasplante en formato YYYY-MM-DD */
  plantingDateIso: string;
  cropId: GrowthCropId;
  cropName: string;
  plotName: string;
  activePlantsCount: number;
  totalPostsCount: number;
  hasOverheadStructure: boolean;
  includeIrrigation: boolean;
  climateDelayPercent?: number;
  recommendedPruningMonth?: number | null;
}

const PHASE_LABELS: Record<CalendarPhaseId, string> = {
  pre_planting: 'Pre-siembra y Adecuación',
  planting_training: 'Siembra y Formación',
  management: 'Manejo, Fertilización y Podas',
  harvest: 'Floración y Cosecha',
};

/**
 * Devuelve una fecha por defecto YYYY-MM-DD igual a hoy + offsetDays.
 */
export function getDefaultPlantingDateIso(offsetDays = 14, now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysToIsoDate(baseIso: string, offsetDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2027, (m || 1) - 1, (d || 1) + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Genera el cronograma agronómico completo adaptado al cultivo, número de plantas/postes,
 * estructura aérea y red de riego.
 */
export function generateAgronomicCalendar(input: CalendarGenerationInput): AgronomicCalendarTask[] {
  const {
    plantingDateIso,
    cropId,
    cropName,
    activePlantsCount,
    totalPostsCount,
    hasOverheadStructure,
    includeIrrigation,
    climateDelayPercent = 0,
    recommendedPruningMonth = null,
  } = input;

  const profile = CROP_PHENOLOGY_PROFILES[cropId] ?? CROP_PHENOLOGY_PROFILES.maracuya;
  const delayFactor = 1 + Math.max(0, climateDelayPercent) / 100;
  const isVine = cropId === 'maracuya' || cropId === 'granadilla';
  const isAji = cropId === 'aji_pique';

  const tasks: AgronomicCalendarTask[] = [];
  const push = (
    id: string,
    phase: CalendarPhaseId,
    dayOffset: number,
    title: string,
    description: string,
  ) => {
    tasks.push({
      id,
      phase,
      phaseLabel: PHASE_LABELS[phase],
      dayOffset,
      dateIso: addDaysToIsoDate(plantingDateIso, dayOffset),
      title,
      description,
    });
  };

  // 1. PRE-SIEMBRA
  push(
    'pre-staking',
    'pre_planting',
    -14,
    `Trazado y replanteo de estacas (${activePlantsCount} plantas)`,
    `Marcar ${activePlantsCount} sitios de siembra${
      hasOverheadStructure ? ` y ${totalPostsCount} huecos de postes` : ''
    } usando la tabla de triangulación P1/P2 del plano de replanteo.`,
  );

  push(
    'pre-holes',
    'pre_planting',
    -10,
    `Ahoyado, encalado y materia orgánica (${activePlantsCount} hoyos)`,
    `Abrir ${activePlantsCount} hoyos, aplicar cal dolomita + compost bien descompuesto y levantar caballones de 15–20 cm en zonas con riesgo de encharcamiento.`,
  );

  if (hasOverheadStructure || includeIrrigation) {
    const workParts: string[] = [];
    if (hasOverheadStructure) {
      workParts.push(`hincado de ${totalPostsCount} postes, tensores y tendido de alambre principal`);
    }
    if (includeIrrigation) {
      workParts.push('instalación de tanque, matriz, mangueras laterales y prueba hidráulica de goteros');
    }
    push(
      'pre-infra',
      'pre_planting',
      -5,
      hasOverheadStructure && includeIrrigation
        ? 'Montaje de emparrado y prueba de riego'
        : hasOverheadStructure
          ? `Instalación de postes y emparrado (${totalPostsCount} postes)`
          : 'Instalación y prueba hidráulica del riego por goteo',
      `Completar antes del trasplante: ${workParts.join(' + ')}. Verificar fugas y uniformidad de goteros.`,
    );
  }

  // 2. SIEMBRA Y FORMACIÓN
  const plantingTip = isAji
    ? 'Realizar el trasplante en horas de la tarde con suelo húmedo y retirar flores iniciales (desflore) para vigorizar la raíz.'
    : isVine
      ? 'Trasplantar al final de la tarde en día nublado/llovizna suave. Dejar un solo tallo guía principal, aplicar micorrizas y regar de inmediato.'
      : 'Trasplantar al final de la tarde cuidando no doblar la raíz pivote. Aplicar riego de establecimiento y mulch en el plato.';

  push(
    'plant-day0',
    'planting_training',
    0,
    `Trasplante definitivo de ${cropName} (${activePlantsCount} plántulas)`,
    `${plantingTip} Total lote: ${activePlantsCount} plántulas activas.`,
  );

  push(
    'train-d21',
    'planting_training',
    21,
    isVine
      ? 'Tutorado de guía principal y resiembra de fallas'
      : 'Revisión de prendimiento, resiembra y primer aporque',
    isVine
      ? `Amarrar la piola guía en las ${activePlantsCount} plantas de ${cropName}, conducir un solo eje hacia el alambre y reponer cualquier pérdida.`
      : `Verificar prendimiento en las ${activePlantsCount} plantas de ${cropName}, reemplazar fallas y controlar malezas en el plato.`,
  );

  push(
    'train-d45',
    'planting_training',
    45,
    isVine
      ? 'Poda de formación (deschuponado lateral)'
      : 'Poda de formación inicial y primera fertilización edáfica',
    isVine
      ? 'Eliminar brotes laterales (chupones) por debajo del alambre para acelerar la llegada al techo y mejorar ventilación basal.'
      : `Definir estructura de ramas principales en ${cropName} y aplicar primera dosis de fertilización NPK + elementos menores.`,
  );

  // 3. MANEJO, FERTILIZACIÓN Y PODAS
  push(
    'mgmt-d30',
    'management',
    30,
    'Fertilización de arranque y monitoreo fitosanitario',
    `Aplicar fertilización fosfórica/nitrogenada de arranque a las ${activePlantsCount} plantas e inspeccionar cuello de raíz (prevención de Fusarium/Phytophthora).`,
  );

  push(
    'mgmt-d75',
    'management',
    75,
    'Fertilización de desarrollo y control preventivo de plagas',
    `Reevaluar estado nutricional, limpiar filtros de riego (120 mesh) y monitorear trips, mosca blanca o hongos foliares en ${cropName}.`,
  );

  const floweringDay = Math.max(
    60,
    Math.round((profile.firstHarvestMonth * 30 - 50) * delayFactor),
  );
  push(
    'mgmt-flower',
    'harvest',
    floweringDay,
    isVine
      ? 'Inicio de floración y manejo de polinización'
      : 'Inducción floral y refuerzo de potasio/boro',
    isVine
      ? `Inicio de floración de ${cropName}: proteger abejorros polinizadores (evitar insecticidas en horario floral) y reforzar boro/potasio.`
      : `Etapa pre-floral de ${cropName}: aplicar plan nutricional rico en potasio, calcio y boro para cuajado de frutos.`,
  );

  const pruningDay =
    recommendedPruningMonth !== null
      ? Math.max(90, Math.round(recommendedPruningMonth * 30))
      : Math.max(150, Math.round(profile.firstHarvestMonth * 30 + 60));
  push(
    'mgmt-pruning',
    'management',
    pruningDay,
    'Poda de aclareo de copa y aireación sanitaria',
    `Las copas alcanzan cierre óptimo en el lote: realizar poda de aclareo para entrada de sol, reducir humedad interna y prevenir botrytis/antracnosis.`,
  );

  // 4. COSECHA
  const firstHarvestDay = Math.max(85, Math.round(profile.firstHarvestMonth * 30 * delayFactor));
  push(
    'harvest-start',
    'harvest',
    firstHarvestDay,
    `Inicio de cosecha — ${cropName}`,
    `Comienza la recolección comercial en las ${activePlantsCount} plantas de ${cropName}. Alistar canastillas, pesaje y registro de rendimiento por surco.`,
  );

  const peakHarvestDay = Math.min(720, Math.round(firstHarvestDay + (isAji ? 60 : 120)));
  push(
    'harvest-peak',
    'harvest',
    peakHarvestDay,
    `Ventana de pico productivo — ${cropName}`,
    `Fase de máxima carga de fruta: reforzar fertilización potásica, revisar tensión de cables/postes y asegurar frecuencia de cosecha semanal.`,
  );

  const maintDay = Math.min(720, Math.round(peakHarvestDay + 120));
  push(
    'mgmt-postharvest',
    'management',
    maintDay,
    'Poda de mantenimiento / renovación y chequeo estructural',
    `Retirar ramas improductivas o enfermas, retensionar alambres y revisar anclajes/goteros para sostener el segundo ciclo productivo.`,
  );

  return tasks.sort((a, b) => a.dayOffset - b.dayOffset);
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Aplica plegado de líneas RFC 5545 (máx. 75 caracteres por línea).
 */
function foldIcsLine(line: string): string {
  if (line.length <= 74) return line;
  const parts: string[] = [];
  let cursor = 0;
  let maxLen = 74;
  while (cursor < line.length) {
    parts.push((cursor === 0 ? '' : ' ') + line.slice(cursor, cursor + maxLen));
    cursor += maxLen;
    maxLen = 73;
  }
  return parts.join('\r\n');
}

function formatIcsDateCompact(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function formatUtcTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

/**
 * Construye un archivo iCalendar (.ics) 100% conforme a RFC 5545 con eventos de día completo
 * y recordatorio VALARM 24 horas antes.
 */
export function buildIcsCalendar(
  tasks: AgronomicCalendarTask[],
  projectName: string,
  now: Date = new Date(),
): string {
  const dtStamp = formatUtcTimestamp(now);
  const slugProject = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'lote';

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Agro Terrain 3D//Calendario Agronomico//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    foldIcsLine(`X-WR-CALNAME:${escapeIcsText(`Labores Agricolas - ${projectName}`)}`),
  ];

  for (const task of tasks) {
    const startCompact = formatIcsDateCompact(task.dateIso);
    const endCompact = formatIcsDateCompact(addDaysToIsoDate(task.dateIso, 1));
    const uid = `${task.id}-${startCompact}-${slugProject}@agro-terrain-3d.local`;

    lines.push('BEGIN:VEVENT');
    lines.push(foldIcsLine(`UID:${uid}`));
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
    lines.push(`DTEND;VALUE=DATE:${endCompact}`);
    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(task.title)}`));
    lines.push(
      foldIcsLine(
        `DESCRIPTION:${escapeIcsText(`${task.phaseLabel} · ${projectName}\n${task.description}`)}`,
      ),
    );
    lines.push(foldIcsLine(`CATEGORIES:${escapeIcsText(task.phaseLabel)}`));
    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push('TRIGGER:-P1D');
    lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(`Recordatorio (mañana): ${task.title}`)}`));
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Formato de texto plano para copiar el cronograma al portapapeles o WhatsApp.
 */
export function formatCalendarPlainText(
  tasks: AgronomicCalendarTask[],
  projectName: string,
): string {
  const header = `CALENDARIO AGRONÓMICO — ${projectName}`;
  const rows = tasks.map((t) => {
    const offsetStr = t.dayOffset === 0 ? 'Día 0' : t.dayOffset > 0 ? `+${t.dayOffset}d` : `${t.dayOffset}d`;
    return `• ${t.dateIso} (${offsetStr}) [${t.phaseLabel}] ${t.title}\n  ${t.description}`;
  });
  return [header, '', ...rows].join('\n');
}

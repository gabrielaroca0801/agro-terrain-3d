/**
 * Persistencia local del avance de obra por punto (M-01, P-01, etc.).
 * Estados: 'pending' (Pendiente) | 'marked' (Trazado / Estaca) | 'done' (Cavado / Instalado).
 * TypeScript puro — CERO imports de React, Leaflet o Three.js.
 */

import type { FieldWorkStatus } from './arMath';

export interface FieldProgressEntry {
  status: FieldWorkStatus;
  note?: string;
  updatedAt: string;
}

export type FieldProgressMap = Record<string, FieldProgressEntry>;

const STORAGE_PREFIX = 'agro_field_progress_v1:';

export const FIELD_STATUS_META: Record<
  FieldWorkStatus,
  { label: string; shortLabel: string }
> = {
  pending: { label: 'Pendiente', shortLabel: 'Pendiente' },
  marked: { label: 'Trazado / Estaca', shortLabel: 'Trazado' },
  done: { label: 'Cavado / Listo', shortLabel: 'Listo' },
};

/**
 * Construye una huella estable del lote a partir de sus primeros vértices GPS
 * para aislar el avance de obra por terreno en localStorage.
 */
export function buildPlotProgressFingerprint(
  vertices: { gps: { lat: number; lng: number } }[],
): string {
  if (vertices.length === 0) return 'default';
  const head = vertices
    .slice(0, 4)
    .map((v) => `${v.gps.lat.toFixed(4)},${v.gps.lng.toFixed(4)}`)
    .join('|');
  return `${vertices.length}:${head}`;
}

export function loadFieldProgress(fingerprint: string): FieldProgressMap {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${fingerprint}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as FieldProgressMap;
  } catch {
    return {};
  }
}

export function saveFieldProgress(fingerprint: string, progress: FieldProgressMap): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${fingerprint}`, JSON.stringify(progress));
  } catch {
    // Ignorar errores de cuota
  }
}

export function getFieldWorkStatus(progress: FieldProgressMap, id: string): FieldWorkStatus {
  return progress[id]?.status ?? 'pending';
}

export function toStatusLookup(progress: FieldProgressMap): Record<string, FieldWorkStatus> {
  const out: Record<string, FieldWorkStatus> = {};
  for (const [id, entry] of Object.entries(progress)) {
    out[id] = entry.status;
  }
  return out;
}

export function updateFieldWorkEntry(
  progress: FieldProgressMap,
  id: string,
  status: FieldWorkStatus,
  note?: string,
): FieldProgressMap {
  if (status === 'pending' && (!note || !note.trim())) {
    const next = { ...progress };
    delete next[id];
    return next;
  }
  return {
    ...progress,
    [id]: {
      status,
      note: note !== undefined ? note.trim() || undefined : progress[id]?.note,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function cycleFieldWorkStatus(current: FieldWorkStatus): FieldWorkStatus {
  if (current === 'pending') return 'marked';
  if (current === 'marked') return 'done';
  return 'pending';
}

export function summarizeFieldProgress(
  targetIds: string[],
  progress: FieldProgressMap,
): {
  total: number;
  pending: number;
  marked: number;
  done: number;
  completedPct: number;
} {
  let pending = 0;
  let marked = 0;
  let done = 0;

  for (const id of targetIds) {
    const st = getFieldWorkStatus(progress, id);
    if (st === 'done') done++;
    else if (st === 'marked') marked++;
    else pending++;
  }

  const total = targetIds.length;
  const completedPct = total > 0 ? Math.round((done / total) * 100) : 0;
  return { total, pending, marked, done, completedPct };
}

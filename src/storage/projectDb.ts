/**
 * Almacén Multi-Lote Offline en IndexedDB con respaldo transparente en localStorage (Bloque 9).
 * Persiste proyectos completos (vértices, cultivo, estructura, obstáculos, calibración de campo,
 * riego, parámetros económicos, fecha de siembra y avance de obra AR/replanteo).
 */

import {
  buildDefaultSeedScenarios,
  deleteStoredPlot,
  getLastActivePlotId,
  listStoredPlots,
  saveStoredPlot,
  setLastActivePlotId,
  type PlotScenarioState,
  type StoredPlotScenario,
} from './plotStore';

export type StoredProject = StoredPlotScenario;
export type ProjectStateSnapshot = PlotScenarioState;

export async function listProjects(): Promise<StoredProject[]> {
  return listStoredPlots();
}

export async function getProject(id: string): Promise<StoredProject | null> {
  const all = await listStoredPlots();
  return all.find((p) => p.id === id) ?? null;
}

export async function saveProject(project: StoredProject): Promise<StoredProject[]> {
  return saveStoredPlot(project);
}

export async function deleteProject(id: string): Promise<StoredProject[]> {
  return deleteStoredPlot(id);
}

export function getLastActiveProjectId(): string | null {
  return getLastActivePlotId();
}

export function setLastActiveProjectId(id: string | null): void {
  setLastActivePlotId(id);
}

export function buildSeedProjects(): StoredProject[] {
  return buildDefaultSeedScenarios();
}

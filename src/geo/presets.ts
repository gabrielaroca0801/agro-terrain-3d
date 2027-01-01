import type { GpsVertexSeed } from './types';

export const SOTARA_PLOT_METADATA = {
  name: 'Lote Piloto — Sotará, Cauca',
  crop: 'Maracuyá / Granadilla en emparrado',
  municipality: 'Sotará, Cauca (Colombia)',
  defaultP4SouthOffsetM: 2.0,
  p4OffsetMinM: -3.0,
  p4OffsetMaxM: 4.0,
} as const;

/**
 * 4 vértices iniciales en orden horario (lat, lng) del lote en Sotará, Cauca.
 */
export const SOTARA_DEFAULT_VERTICES: readonly GpsVertexSeed[] = [
  {
    id: 'P1',
    shortLabel: 'Noroeste',
    photoRef: 'Foto 2',
    cardinalHint: 'NW · Origen (0,0)',
    gps: { lat: 2.1929216, lng: -76.6342497 },
  },
  {
    id: 'P2',
    shortLabel: 'Noreste',
    photoRef: 'Foto 1',
    cardinalHint: 'NE · Eje +X',
    gps: { lat: 2.1928272, lng: -76.6340586 },
  },
  {
    id: 'P3',
    shortLabel: 'Sureste',
    photoRef: 'Foto 4',
    cardinalHint: 'SE',
    gps: { lat: 2.1926864, lng: -76.6340995 },
  },
  {
    id: 'P4',
    shortLabel: 'Suroeste',
    photoRef: 'Foto 3',
    cardinalHint: 'SW · Ajustable',
    gps: { lat: 2.1927625, lng: -76.6342142 },
  },
] as const;

/**
 * Ejemplo adicional en forma de "L" (6 vértices cóncavos en Sotará) para demostrar
 * buffer negativo de Turf.js, detección de kinks y postes en terrenos irregulares.
 */
export const L_SHAPE_DEMO_VERTICES: readonly GpsVertexSeed[] = [
  { id: 'P1', shortLabel: 'Noroeste', photoRef: 'P1', cardinalHint: 'Origen (0,0)', gps: { lat: 2.19294, lng: -76.63428 } },
  { id: 'P2', shortLabel: 'Noreste', photoRef: 'P2', cardinalHint: 'Eje +X', gps: { lat: 2.19294, lng: -76.63400 } },
  { id: 'P3', shortLabel: 'Este medio', photoRef: 'P3', cardinalHint: 'P3', gps: { lat: 2.19283, lng: -76.63400 } },
  { id: 'P4', shortLabel: 'Esquina interior L', photoRef: 'P4', cardinalHint: 'Cóncavo', gps: { lat: 2.19283, lng: -76.63414 } },
  { id: 'P5', shortLabel: 'Sureste brazo', photoRef: 'P5', cardinalHint: 'P5', gps: { lat: 2.19268, lng: -76.63414 } },
  { id: 'P6', shortLabel: 'Suroeste', photoRef: 'P6', cardinalHint: 'P6', gps: { lat: 2.19268, lng: -76.63428 } },
] as const;

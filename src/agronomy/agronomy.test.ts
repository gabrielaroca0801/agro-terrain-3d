import { describe, expect, it } from 'vitest';
import {
  auditCanopyClosureAtMonth,
  buildIcsCalendar,
  evaluateCropGrowthAtMonth,
  generateAgronomicCalendar,
} from './index';

describe('Bloque 8 — Crecimiento Fenológico (Mes 0–24) y Calendario RFC 5545 (.ics)', () => {
  it('interpola suavemente fases fenológicas de Mes 0 a 24 y aplica retraso climático opcional', () => {
    const m0 = evaluateCropGrowthAtMonth('maracuya', 0, 0);
    expect(m0.stageName).toBe('Trasplante');
    expect(m0.stemHeightFactor).toBeLessThanOrEqual(0.15);
    expect(m0.fruitLoadFactor).toBe(0);

    const m35 = evaluateCropGrowthAtMonth('maracuya', 3.5, 0);
    expect(m35.stemHeightFactor).toBeGreaterThan(0.7);
    expect(m35.stemHeightFactor).toBeLessThan(1.0);

    const m12 = evaluateCropGrowthAtMonth('maracuya', 12, 0);
    expect(m12.stageName).toBe('Pico Productivo');
    expect(m12.canopySpreadFactor).toBe(1);
    expect(m12.fruitLoadFactor).toBe(1);
    expect(m12.monthlyYieldShare).toBeGreaterThan(0.1);

    // Con +20% de retraso climático por piso frío, el desarrollo efectivo en Mes 8 es más lento
    const m8Normal = evaluateCropGrowthAtMonth('maracuya', 8, 0);
    const m8Cold = evaluateCropGrowthAtMonth('maracuya', 8, 20);
    expect(m8Cold.effectiveMonth).toBeLessThan(m8Normal.effectiveMonth);
    expect(m8Cold.fruitLoadFactor).toBeLessThan(m8Normal.fruitLoadFactor);
    expect(m8Cold.climateDelayNote).toContain('+20%');
  });

  it('audita el % de cobertura de copa y detecta parejas traslapadas para programar poda de aclareo', () => {
    // 4 plantas en cuadrícula apretada de 2.0 m con radio adulto 1.2 m (diámetro 2.4 m > 2.0 m)
    const pts = [
      { x: 0, y: 0 },
      { x: 2.0, y: 0 },
      { x: 0, y: 2.0 },
      { x: 2.0, y: 2.0 },
    ];

    const auditM0 = auditCanopyClosureAtMonth('maracuya', 0, pts, 1.2, 25, 0);
    expect(auditM0.overlappingPairsCount).toBe(0);
    expect(auditM0.needsThinningPruning).toBe(false);

    const auditM12 = auditCanopyClosureAtMonth('maracuya', 12, pts, 1.2, 25, 0);
    expect(auditM12.coveragePercent).toBeGreaterThan(auditM0.coveragePercent);
    expect(auditM12.overlappingPairsCount).toBeGreaterThanOrEqual(4);
    expect(auditM12.needsThinningPruning).toBe(true);
    expect(auditM12.recommendedPruningMonth).not.toBeNull();
    expect(auditM12.recommendedPruningMonth!).toBeGreaterThanOrEqual(5);
  });

  it('genera cronograma agronómico completo y archivo .ics conforme a RFC 5545 con VALARM 24h', () => {
    const tasks = generateAgronomicCalendar({
      plantingDateIso: '2027-02-01',
      cropId: 'maracuya',
      cropName: 'Maracuyá',
      plotName: 'Lote Sotará',
      activePlantsCount: 40,
      totalPostsCount: 28,
      hasOverheadStructure: true,
      includeIrrigation: true,
      recommendedPruningMonth: 8,
    });

    expect(tasks.some((t) => t.dayOffset === -14)).toBe(true);
    expect(tasks.some((t) => t.dayOffset === -10)).toBe(true);
    expect(tasks.some((t) => t.dayOffset === -5)).toBe(true);
    expect(tasks.some((t) => t.dayOffset === 0 && t.dateIso === '2027-02-01')).toBe(true);
    expect(tasks.some((t) => t.dayOffset === 21)).toBe(true);
    expect(tasks.some((t) => t.dayOffset === 45)).toBe(true);

    const ics = buildIcsCalendar(tasks, 'Lote Sotará', new Date('2027-01-01T15:00:00Z'));
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('VERSION:2.0\r\n');
    expect(ics).toContain('PRODID:-//Agro Terrain 3D//Calendario Agronomico//ES\r\n');
    expect(ics).toContain('BEGIN:VEVENT\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20270201\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20270202\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\n');
    expect(ics).toContain('TRIGGER:-P1D\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
  });
});

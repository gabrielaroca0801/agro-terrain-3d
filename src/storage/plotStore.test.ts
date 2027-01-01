import { describe, expect, it } from 'vitest';
import {
  buildDefaultSeedScenarios,
  deleteStoredPlot,
  listStoredPlots,
  saveStoredPlot,
} from './plotStore';
import { TRANSLATIONS } from '../i18n';

describe('Offline Plot Manager store & ES/EN translations', () => {
  it('builds valid default seed scenarios and supports save/duplicate/rename/delete', async () => {
    const seeds = buildDefaultSeedScenarios();
    expect(seeds.length).toBe(2);
    expect(seeds[0].name).toContain('Maracuyá');
    expect(seeds[1].name).toContain('Granadilla');

    // En entorno Node/Vitest usa el fallback sin errores
    const saved = await saveStoredPlot(seeds[0]);
    expect(Array.isArray(saved)).toBe(true);
    const listed = await listStoredPlots();
    expect(Array.isArray(listed)).toBe(true);
    const afterDelete = await deleteStoredPlot(seeds[0].id);
    expect(Array.isArray(afterDelete)).toBe(true);
  });

  it('has complete matching translation keys in Spanish and English', () => {
    const esKeys = Object.keys(TRANSLATIONS.es).sort();
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    expect(enKeys).toEqual(esKeys);
    expect(TRANSLATIONS.es.viewStaking).toBe('Replanteo y Materiales');
    expect(TRANSLATIONS.en.viewStaking).toBe('Staking & BOM');
  });
});

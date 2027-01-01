import { describe, expect, it } from 'vitest';
import {
  IMAGERY_LAYERS,
  buildRadarRecommendation,
  buildRadarZoneKey,
  isInColombia,
  isInUnitedStates,
  parseEsriCaptureDate,
  selectBestEsriImageryRecord,
  type RadarScanReport,
} from '../index';

describe('Bloque 2 — Imagery layers & Background Coverage Radar', () => {
  it('defines Esri HD, MapTiler HD, Sentinel-2 2025 (with 2024 fallback), OpenTopoMap and OSM', () => {
    expect(IMAGERY_LAYERS['esri-hd'].getTileUrl(18, 10, 20)).toContain(
      'World_Imagery/MapServer/tile/18/20/10',
    );
    expect(IMAGERY_LAYERS['sentinel2-recent'].getTileUrl(14, 4704, 8092, false)).toContain(
      's2cloudless-2025_3857/default/GoogleMapsCompatible/14/8092/4704.jpg',
    );
    expect(IMAGERY_LAYERS['sentinel2-recent'].getTileUrl(14, 4704, 8092, true)).toContain(
      's2cloudless-2024_3857/default/GoogleMapsCompatible/14/8092/4704.jpg',
    );
    expect(IMAGERY_LAYERS['sentinel2-recent'].attribution).toContain('CC-BY 4.0');
    expect(IMAGERY_LAYERS.opentopomap.isSatellite).toBe(false);
    expect(IMAGERY_LAYERS.osm.isSatellite).toBe(false);
  });

  it('parses Esri SRC_DATE2 and selects highest-detail imagery record with outdated >3y detection', () => {
    const parsed = parseEsriCaptureDate('20240815');
    expect(parsed?.label).toBe('Ago 2024');
    // ArcGIS epoch ms timestamp (2024-08-15 UTC)
    const parsedEpoch = parseEsriCaptureDate(Date.UTC(2024, 7, 15));
    expect(parsedEpoch?.label).toBe('Ago 2024');

    const refNow = new Date(Date.UTC(2026, 11, 31)); // Dec 31, 2026
    const result = selectBestEsriImageryRecord(
      [
        { attributes: { SRC_RES: 1.5, MIN_MAP_LEVEL: 15, SRC_DATE2: '20250110', NICE_NAME: 'Coarse' } },
        { attributes: { SRC_RES: 0.5, MIN_MAP_LEVEL: 18, SRC_DATE2: '20220312', NICE_NAME: 'Maxar' } },
      ],
      refNow,
    );
    expect(result.status).toBe('ok');
    expect(result.resolutionM).toBe(0.5);
    expect(result.captureDateLabel).toBe('Mar 2022');
    expect(result.provider).toBe('Maxar');
    expect(result.isOutdated).toBe(true);
    expect(result.ageYears).toBeGreaterThan(3);
  });

  it('gates regional probes accurately for Colombia (IGAC) and United States (USGS 3DEP)', () => {
    // Sotará, Cauca, Colombia
    expect(isInColombia(2.1928, -76.6341)).toBe(true);
    expect(isInUnitedStates(2.1928, -76.6341)).toBe(false);

    // California, US
    expect(isInColombia(38.5449, -121.7405)).toBe(false);
    expect(isInUnitedStates(38.5449, -121.7405)).toBe(true);

    // Madrid, Spain
    expect(isInColombia(40.4168, -3.7038)).toBe(false);
    expect(isInUnitedStates(40.4168, -3.7038)).toBe(false);
  });

  it('groups spatial radar cache keys to ~110 m (3 decimals) and generates smart recommendations', () => {
    expect(buildRadarZoneKey(2.1929216, -76.6342497)).toBe('2.193,-76.634');
    expect(buildRadarZoneKey(2.1928272, -76.6340586)).toBe('2.193,-76.634');

    const mockReport: RadarScanReport = {
      zoneKey: '2.193,-76.634',
      scannedAt: new Date().toISOString(),
      centroid: { lat: 2.1928, lng: -76.6341 },
      bbox: { minLat: 2.1926, maxLat: 2.1929, minLng: -76.6343, maxLng: -76.634 },
      esri: { status: 'ok', isOutdated: false, captureDateLabel: 'Ago 2024', resolutionM: 0.5 },
      igac: { status: 'cors-blocked', products: [] },
      opentopo: { status: 'none-found', datasets: [], lidarCount: 0, rasterCount: 0 },
      usgs3dep: { status: 'out-of-coverage', totalProducts: 0, lidarCount: 0, dem1mCount: 0, products: [] },
      fromCache: false,
    };

    const recSmall = buildRadarRecommendation(mockReport, true);
    expect(recSmall).toContain('Plano 0%');

    const recUsgs = buildRadarRecommendation(
      {
        ...mockReport,
        usgs3dep: { status: 'ok', totalProducts: 4, lidarCount: 2, dem1mCount: 2, products: [] },
      },
      true,
    );
    expect(recUsgs).toContain('USGS 3DEP');
  });
});

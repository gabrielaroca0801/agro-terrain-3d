import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  buildFieldControlPoints,
  buildGoogleEarthWebUrl,
  buildGoogleMapsHdUrl,
  buildOpenTopoGeoTiffUrl,
  buildUsgs3depExportUrl,
  clearOpenTopoQuotaHistory,
  computeFieldCalibrationStats,
  createLocalFrame,
  getOpenTopoQuotaStatus,
  getRoofElevation,
  getTerrainElevation,
  interpolateIdwElevation,
  parseCoordFromClipboard,
  recordOpenTopoQuotaUse,
  sampleGeoTiffBilinear,
  serializePolygonToKml,
  type TerrainSlopeConfig,
} from '../index';

describe('Bloque 3 — Clipboard HD parser, Field Calibration IDW, OpenTopography & USGS 3DEP', () => {
  it('parses clipboard coordinates from plain text, labels, and Google Maps/Earth URLs', () => {
    expect(parseCoordFromClipboard('2.192827, -76.634058')).toEqual({
      lat: 2.192827,
      lng: -76.634058,
      sourceHint: 'plain-coords',
    });

    expect(parseCoordFromClipboard('Vértice P2: (2.192827, -76.634058)')).toEqual({
      lat: 2.192827,
      lng: -76.634058,
      sourceHint: 'plain-coords',
    });

    expect(
      parseCoordFromClipboard('https://www.google.com/maps/@2.192921,-76.634249,20z'),
    ).toEqual({
      lat: 2.192921,
      lng: -76.634249,
      sourceHint: 'google-maps-url',
    });

    expect(
      parseCoordFromClipboard('https://maps.google.com/?q=2.192686,-76.634099'),
    ).toEqual({
      lat: 2.192686,
      lng: -76.634099,
      sourceHint: 'google-maps-url',
    });

    expect(
      parseCoordFromClipboard(
        'https://www.google.com/maps/place/Sotara/@2.19,-76.63,18z/data=!3m1!4b1!4m4!3m3!8m2!3d2.192762!4d-76.634214',
      ),
    ).toEqual({
      lat: 2.192762,
      lng: -76.634214,
      sourceHint: 'google-maps-url',
    });

    expect(parseCoordFromClipboard('Hola mundo sin coordenadas')).toBeNull();

    const mapsUrl = buildGoogleMapsHdUrl({ lat: 2.1928, lng: -76.6341 }, 20);
    expect(mapsUrl).toContain('basemap=satellite');
    expect(mapsUrl).toContain('zoom=20');

    const earthUrl = buildGoogleEarthWebUrl({ lat: 2.1928, lng: -76.6341 });
    expect(earthUrl).toContain('https://earth.google.com/web/@2.192800,-76.634100');

    const kml = serializePolygonToKml(
      SOTARA_DEFAULT_VERTICES.map((v) => v.gps),
      { name: 'Sotará', areaM2: 312.7, vertexIds: ['P1', 'P2', 'P3', 'P4'] },
    );
    expect(kml).toContain('<Polygon>');
    expect(kml).toContain('<name>P1</name>');
    expect(kml).toContain('<name>P4</name>');
  });

  it('interpolates field vertex & internal level calibrations using IDW (p=2)', () => {
    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const controlPoints = buildFieldControlPoints(square, ['P1', 'P2', 'P3', 'P4'], {
      vertexElevationsM: { P1: 99, P2: -1.0, P3: -1.0, P4: 0.0 },
      internalPoints: [{ id: 'N1', label: 'Centro', pos: { x: 5, y: 5 }, elevationM: -0.5 }],
    });

    // P1 siempre queda fijado en 0.00 m
    expect(controlPoints[0].elevationM).toBe(0);
    expect(interpolateIdwElevation({ x: 0, y: 0 }, controlPoints, 2)).toBeCloseTo(0, 5);
    expect(interpolateIdwElevation({ x: 10, y: 0 }, controlPoints, 2)).toBeCloseTo(-1.0, 5);
    expect(interpolateIdwElevation({ x: 5, y: 5 }, controlPoints, 2)).toBeCloseTo(-0.5, 5);

    const stats = computeFieldCalibrationStats(controlPoints, frame);
    expect(stats.minRelM).toBeCloseTo(-1.0, 2);
    expect(stats.maxRelM).toBeCloseTo(0.0, 2);
    expect(stats.deltaM).toBeCloseTo(1.0, 2);
    expect(stats.avgSlopePct).toBeCloseTo(10.0, 1);

    const fieldSlope: TerrainSlopeConfig = {
      ...DEFAULT_SLOPE_CONFIG,
      sourceId: 'manual',
      mode: 'manual',
      manualSubMode: 'field',
      roofMode: 'parallel',
      fieldControlPoints: controlPoints,
      fieldStats: stats,
    };
    expect(getTerrainElevation({ x: 10, y: 0 }, { x: 5, y: 5 }, frame, fieldSlope)).toBeCloseTo(
      -1.0,
      4,
    );
    expect(getRoofElevation({ x: 10, y: 0 }, { x: 5, y: 5 }, 0, frame, fieldSlope, 2.1)).toBeCloseTo(
      1.1,
      4,
    );
  });

  it('tracks OpenTopography 24h rolling quota (50/day), builds URLs, and ignores GeoTIFF NoData', () => {
    // Minimal localStorage mock for Node Vitest
    const ls = new Map<string, string>();
    const prevWin = (globalThis as { window?: unknown }).window;
    if (typeof prevWin === 'undefined') {
      (globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (k: string) => ls.get(k) ?? null,
          setItem: (k: string, v: string) => ls.set(k, v),
          removeItem: (k: string) => ls.delete(k),
        },
      };
    }

    try {
      clearOpenTopoQuotaHistory();
      const baseNow = 1_750_000_000_000;
      // Registrar 1 job viejo (> 24h) + 48 jobs actuales
      recordOpenTopoQuotaUse(baseNow - 25 * 3600 * 1000);
      for (let i = 0; i < 48; i++) {
        recordOpenTopoQuotaUse(baseNow - i * 1000);
      }
      const q48 = getOpenTopoQuotaStatus(baseNow);
      expect(q48.used).toBe(48);
      expect(q48.isNearLimit).toBe(true);
      expect(q48.isBlocked).toBe(false);

      recordOpenTopoQuotaUse(baseNow);
      recordOpenTopoQuotaUse(baseNow);
      const q50 = getOpenTopoQuotaStatus(baseNow);
      expect(q50.used).toBe(50);
      expect(q50.isBlocked).toBe(true);
      clearOpenTopoQuotaHistory();
    } finally {
      if (typeof prevWin === 'undefined') {
        delete (globalThis as { window?: unknown }).window;
      }
    }

    const bbox = { minLat: 2.1926, maxLat: 2.1929, minLng: -76.6343, maxLng: -76.634 };
    const copUrl = buildOpenTopoGeoTiffUrl('COP30', bbox, 'MYKEY').url;
    expect(copUrl).toContain('API/globaldem?demtype=COP30');
    expect(copUrl).toContain('outputFormat=GTiff');

    const usgs10Url = buildOpenTopoGeoTiffUrl('USGS10m', bbox, 'MYKEY').url;
    expect(usgs10Url).toContain('API/usgsdem?datasetName=USGS10m');

    const usgs3depUrl = buildUsgs3depExportUrl(bbox, 32).url;
    expect(usgs3depUrl).toContain('3DEPElevation/ImageServer/exportImage');
    expect(usgs3depUrl).toContain('format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image');

    // GeoTIFF bilinear sampling ignoring NaN / NoData (-9999)
    const sampled = sampleGeoTiffBilinear(
      {
        width: 2,
        height: 2,
        bbox: [0, 0, 10, 10],
        // Fila 0 (Norte, lat=10): [100, NaN]
        // Fila 1 (Sur,   lat=0):  [200, -9999]
        values: new Float32Array([100, Number.NaN, 200, -9999]),
        noDataValue: -9999,
      },
      [
        { lat: 10, lng: 0 },
        { lat: 5, lng: 5 },
      ],
    );
    expect(sampled[0]).toBeCloseTo(100, 4);
    expect(sampled[1]).toBeCloseTo(150, 4); // Promedio ponderado válido entre 100 y 200 ignorando NaN/-9999
  });
});

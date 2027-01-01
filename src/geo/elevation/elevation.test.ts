import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SLOPE_CONFIG,
  SOTARA_DEFAULT_VERTICES,
  applyElevationGridSmoothing,
  buildDemGridFromSamples,
  clearUserApiKey,
  computeBoundingBox,
  createLocalFrame,
  decodeTerrainRgbV2,
  decodeTerrariumRgb,
  flatElevationProvider,
  getApiKey,
  getApiKeyStatus,
  getTerrainElevation,
  gpsToLocal,
  hasEnvApiKey,
  isSmallPlotForDem,
  latLngToTilePixel,
  polygonArea,
  resmoothDemGrid,
  sampleBilinear,
  setUserApiKey,
} from '../index';

describe('Multi-source topographic elevation engine (Bloque 1)', () => {
  afterEach(() => {
    clearUserApiKey('maptiler');
    clearUserApiKey('opentopography');
  });

  it('computes exact Web Mercator tile & sub-pixel coordinates for 256px and 512px tiles', () => {
    // Equator / Prime Meridian at zoom 14 -> exact center tile (8192, 8192), pixel (0, 0)
    const eq256 = latLngToTilePixel(0, 0, 14, 256);
    expect(eq256.tx).toBe(8192);
    expect(eq256.ty).toBe(8192);
    expect(eq256.px).toBeCloseTo(0, 6);
    expect(eq256.py).toBeCloseTo(0, 6);

    // Sotará, Cauca (2.1929216, -76.6342497) at zoom 14
    const s256 = latLngToTilePixel(2.1929216, -76.6342497, 14, 256);
    const s512 = latLngToTilePixel(2.1929216, -76.6342497, 14, 512);
    expect(s256.tx).toBe(s512.tx);
    expect(s256.ty).toBe(s512.ty);
    expect(s512.px).toBeCloseTo(s256.px * 2, 5);
    expect(s512.py).toBeCloseTo(s256.py * 2, 5);
    expect(s256.px).toBeGreaterThanOrEqual(0);
    expect(s256.px).toBeLessThanOrEqual(256);
  });

  it('decodes AWS Terrarium and MapTiler Terrain-RGB v2 formulas accurately', () => {
    // Terrarium: (R * 256 + G + B / 256) - 32768
    // 0 m -> R=128, G=0, B=0
    expect(decodeTerrariumRgb(128, 0, 0)).toBeCloseTo(0, 6);
    // 1850.5 m -> 1850.5 + 32768 = 34618.5 -> R=135 (34560), G=58, B=128
    expect(decodeTerrariumRgb(135, 58, 128)).toBeCloseTo(1850.5, 4);

    // Terrain-RGB v2: -10000 + (R * 65536 + G * 256 + B) * 0.1
    // 0 m -> 100000 -> R=1 (65536), G=134 (34304), B=160 (160) -> sum = 100000
    expect(decodeTerrainRgbV2(1, 134, 160)).toBeCloseTo(0, 6);
    // 1850.2 m -> 118502 -> R=1, G=206 (52736), B=230 -> 65536 + 52736 + 230 = 118502
    expect(decodeTerrainRgbV2(1, 206, 230)).toBeCloseTo(1850.2, 4);
  });

  it('bilinearly interpolates 4 neighboring pixels and safely clamps tile edges', () => {
    // 2×2 synthetic raster with simple identity decoder on R channel:
    // [10, 20]
    // [30, 40]
    const data = new Uint8ClampedArray([
      10, 0, 0, 255, 20, 0, 0, 255,
      30, 0, 0, 255, 40, 0, 0, 255,
    ]);
    const raster = { width: 2, height: 2, data };
    const dec = (r: number) => r;

    expect(sampleBilinear(raster, 0, 0, dec)).toBeCloseTo(10, 5);
    expect(sampleBilinear(raster, 1, 0, dec)).toBeCloseTo(20, 5);
    expect(sampleBilinear(raster, 0.5, 0.5, dec)).toBeCloseTo(25, 5);
    expect(sampleBilinear(raster, 0.25, 0.5, dec)).toBeCloseTo(22.5, 5);
    // Edge clamping beyond bounds
    expect(sampleBilinear(raster, -5, -5, dec)).toBeCloseTo(10, 5);
    expect(sampleBilinear(raster, 99, 99, dec)).toBeCloseTo(40, 5);
  });

  it('smooths noisy elevation grids while preserving mean altitude and raw samples', () => {
    const noisy = [
      1800, 1800, 1800,
      1800, 1816, 1800,
      1800, 1800, 1800,
    ];
    const pass0 = applyElevationGridSmoothing(noisy, 3, 3, 0);
    expect(pass0).toEqual(noisy);

    const pass100 = applyElevationGridSmoothing(noisy, 3, 3, 100);
    const origMean = noisy.reduce((a, b) => a + b, 0) / noisy.length;
    const smoothMean = pass100.reduce((a, b) => a + b, 0) / pass100.length;
    expect(smoothMean).toBeCloseTo(origMean, 4);
    expect(Math.max(...pass100)).toBeLessThan(1816);

    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
    const dem = buildDemGridFromSamples(3, 3, 0, 20, 0, 20, noisy, { x: 10, y: 10 }, frame);
    const resmoothed = resmoothDemGrid(dem, 80, { x: 10, y: 10 }, frame);
    expect(resmoothed.rawElevationsMsnm).toEqual(noisy);
    expect(resmoothed.reliefM).toBeLessThan(dem.reliefM);
  });

  it('applies small-plot rule (< 60 m or < 2500 m²) and defaults to flat 0%', async () => {
    const frame = createLocalFrame(SOTARA_DEFAULT_VERTICES[0].gps, SOTARA_DEFAULT_VERTICES[1].gps);
    const sotaraPts = SOTARA_DEFAULT_VERTICES.map((v) => gpsToLocal(v.gps, frame));
    const sotaraBounds = computeBoundingBox(sotaraPts);
    const sotaraArea = polygonArea(sotaraPts);

    expect(isSmallPlotForDem(sotaraBounds, sotaraArea)).toBe(true);
    expect(DEFAULT_SLOPE_CONFIG.sourceId).toBe('flat');
    expect(getTerrainElevation({ x: 10, y: 5 }, { x: 0, y: 0 }, frame, DEFAULT_SLOPE_CONFIG)).toBe(0);

    // Large plot (100m × 80m = 8000 m²) is NOT small
    expect(
      isSmallPlotForDem({ minX: 0, maxX: 100, minY: 0, maxY: 80, width: 100, height: 80 }, 8000),
    ).toBe(false);

    const flatRes = await flatElevationProvider.sampleGrid([
      { lat: 2.1929, lng: -76.6342 },
      { lat: 2.1928, lng: -76.6341 },
    ]);
    expect(flatRes.elevations).toEqual([0, 0]);
    expect(flatRes.avgSlopePercent).toBe(0);
    expect(flatRes.attribution).toBe('Modelo plano local (0%)');
  });

  it('manages BYOK API keys safely in localStorage with env fallback status', () => {
    const expectedBase = hasEnvApiKey('maptiler') ? 'env' : 'missing';
    expect(getApiKeyStatus('maptiler')).toBe(expectedBase);
    if (expectedBase === 'env') {
      expect(getApiKey('maptiler')).toBeTruthy();
    } else {
      expect(getApiKey('maptiler')).toBeNull();
    }

    // Verify BYOK priority over env using a minimal localStorage mock when running in Node
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    if (typeof prevWindow === 'undefined') {
      (globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
        },
      };
    }

    try {
      setUserApiKey('maptiler', 'test-byok-key');
      expect(getApiKeyStatus('maptiler')).toBe('byok');
      expect(getApiKey('maptiler')).toBe('test-byok-key');
      clearUserApiKey('maptiler');
      expect(getApiKeyStatus('maptiler')).toBe(expectedBase);
    } finally {
      if (typeof prevWindow === 'undefined') {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });
});

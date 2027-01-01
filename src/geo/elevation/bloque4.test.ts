import { describe, expect, it } from 'vitest';
import {
  SOTARA_DEFAULT_VERTICES,
  SOTARA_PLOT_METADATA,
  buildDemGridFromLocalLidar,
  createLocalFrame,
  detectGeoTiffEpsg,
  ensureEpsgRegistered,
  generateSampleLidarXyzForPlot,
  gpsToLocal,
  parseLasBuffer,
  parseTextLidarPoints,
  transformPoint,
} from '../index';

function buildMinimalLas12Buffer(
  points: { x: number; y: number; z: number; cls: number }[],
  compressedFlag = false,
): ArrayBuffer {
  const headerSize = 227;
  const recordLength = 20; // PDRF 0
  const buf = new ArrayBuffer(headerSize + points.length * recordLength);
  const view = new DataView(buf);

  // Signature "LASF"
  view.setUint8(0, 76);
  view.setUint8(1, 65);
  view.setUint8(2, 83);
  view.setUint8(3, 70);
  // Version 1.2
  view.setUint8(24, 1);
  view.setUint8(25, 2);
  // Offset to point data
  view.setUint32(96, headerSize, true);
  // PDRF 0 (or +128 if compressed LAZ)
  view.setUint8(104, compressedFlag ? 128 : 0);
  view.setUint16(105, recordLength, true);
  view.setUint32(107, points.length, true);
  // Scale 0.001, Offset 0
  view.setFloat64(131, 0.001, true);
  view.setFloat64(139, 0.001, true);
  view.setFloat64(147, 0.001, true);
  view.setFloat64(155, 0, true);
  view.setFloat64(163, 0, true);
  view.setFloat64(171, 0, true);

  for (let i = 0; i < points.length; i++) {
    const base = headerSize + i * recordLength;
    view.setInt32(base, Math.round(points[i].x * 1000), true);
    view.setInt32(base + 4, Math.round(points[i].y * 1000), true);
    view.setInt32(base + 8, Math.round(points[i].z * 1000), true);
    view.setUint8(base + 15, points[i].cls & 0x1f);
  }

  return buf;
}

describe('Bloque 4 — CRS Registry (proj4), Local GeoTIFF & Local LiDAR (.las / .xyz)', () => {
  it('reprojects Sotará coordinates accurately across MAGNA-SIRGAS (9377, 3115, 3116) and dynamic UTM zones', () => {
    const sotaraWgs: [number, number] = [-76.6341, 2.1928];

    for (const epsg of [9377, 3115, 3116, 3857, 32618, 32718]) {
      expect(ensureEpsgRegistered(epsg)).toBe(`EPSG:${epsg}`);
      const projected = transformPoint(4326, epsg, sotaraWgs);
      expect(projected).not.toBeNull();
      const roundTrip = transformPoint(epsg, 4326, projected!);
      expect(roundTrip).not.toBeNull();
      expect(roundTrip![0]).toBeCloseTo(sotaraWgs[0], 5);
      expect(roundTrip![1]).toBeCloseTo(sotaraWgs[1], 5);
    }

    // MAGNA-SIRGAS Origen Nacional (EPSG:9377) en Cauca: X ~ 4.59M, Y ~ 1.80M
    const magna9377 = transformPoint(4326, 9377, sotaraWgs)!;
    expect(magna9377[0]).toBeGreaterThan(4_500_000);
    expect(magna9377[0]).toBeLessThan(4_700_000);
    expect(magna9377[1]).toBeGreaterThan(1_700_000);
    expect(magna9377[1]).toBeLessThan(1_900_000);

    // GeoKeys detection
    expect(detectGeoTiffEpsg({ getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 9377 }) })).toBe(9377);
    expect(
      detectGeoTiffEpsg({ getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 32767, GeographicTypeGeoKey: 4326 }) }),
    ).toBe(4326);
    expect(detectGeoTiffEpsg({ getGeoKeys: () => ({}) })).toBeNull();
  });

  it('parses binary LAS 1.2 points with ASPRS classification and rejects compressed LAZ gracefully', async () => {
    const lasBuf = buildMinimalLas12Buffer([
      { x: 5.0, y: 5.0, z: 2280.25, cls: 2 },
      { x: 10.0, y: 5.0, z: 2280.5, cls: 2 },
      { x: 10.0, y: 10.0, z: 2285.1, cls: 5 }, // Tree canopy
    ]);

    const parsed = await parseLasBuffer(lasBuf, 'vuelo-dron.las');
    expect(parsed.format).toBe('las');
    expect(parsed.lasVersion).toContain('1.2');
    expect(parsed.hasClassification).toBe(true);
    expect(parsed.rawPoints).toHaveLength(3);
    expect(parsed.rawPoints[0].z).toBeCloseTo(2280.25, 3);
    expect(parsed.rawPoints[0].classification).toBe(2);
    expect(parsed.rawPoints[2].classification).toBe(5);

    // Compressed LAZ bit triggers clear user message
    const lazBuf = buildMinimalLas12Buffer([{ x: 0, y: 0, z: 10, cls: 2 }], true);
    await expect(parseLasBuffer(lazBuf, 'nube.las')).rejects.toThrow(/LASzip|Descompr/i);
    await expect(parseLasBuffer(lasBuf, 'nube.laz')).rejects.toThrow(/\.laz/i);
  });

  it('generates sample .xyz for Sotará, strips Class 5 trees & outliers, and supports Local-from-P1 mode', async () => {
    const frame = createLocalFrame(
      SOTARA_DEFAULT_VERTICES[0].gps,
      SOTARA_DEFAULT_VERTICES[1].gps,
    );
    const sotaraPlot = SOTARA_DEFAULT_VERTICES.map((v, idx) => {
      const pt = gpsToLocal(v.gps, frame);
      return idx === 3 ? { x: pt.x, y: pt.y + SOTARA_PLOT_METADATA.defaultP4SouthOffsetM } : pt;
    });
    const centroid = { x: 13.5, y: 8.0 };

    const xyzText = generateSampleLidarXyzForPlot(sotaraPlot, frame, 2280);
    const parsed = await parseTextLidarPoints(xyzText, 'muestra-lidar-lote.xyz', xyzText.length);
    expect(parsed.hasClassification).toBe(true);
    expect(parsed.rawPoints.length).toBeGreaterThan(600);

    // Con filtro de suelo Clase 2 + outliers (> 3σ): desaparecen árboles (+4.5m) y picos (+13m)
    const clean = buildDemGridFromLocalLidar(parsed, sotaraPlot, centroid, frame, {
      crsMode: 'auto',
      groundOnly: true,
      filterOutliers: true,
    });
    expect(clean.metadata.groundFilterActive).toBe(true);
    expect(clean.metadata.outliersRemoved).toBeGreaterThanOrEqual(2);
    expect(clean.metadata.densityPtsPerM2).toBeGreaterThan(1);
    expect(clean.grid.reliefM).toBeLessThan(2.0);
    expect(clean.grid.sourceId).toBe('local-lidar');

    // Sin filtros (incluyendo copas Clase 5 y picos): desnivel aumenta notablemente frente al suelo limpio
    const unfiltered = buildDemGridFromLocalLidar(parsed, sotaraPlot, centroid, frame, {
      crsMode: 'auto',
      groundOnly: false,
      filterOutliers: false,
    });
    expect(unfiltered.grid.reliefM).toBeGreaterThan(clean.grid.reliefM + 1.2);

    // Modo "Local en metros desde P1" (ej. iPhone LiDAR / escaneo local)
    const localCsv = 'x,y,z\n0,0,0.0\n20,0,-0.4\n20,15,-0.8\n0,15,-0.2\n10,7,-0.4\n';
    const localParsed = await parseTextLidarPoints(localCsv, 'iphone-scan.csv', localCsv.length);
    const localRes = buildDemGridFromLocalLidar(localParsed, sotaraPlot, centroid, frame, {
      crsMode: 'local-p1',
      groundOnly: false,
      filterOutliers: false,
    });
    expect(localRes.metadata.resolvedCrsCode).toBe('local-p1');
    expect(localRes.grid.reliefM).toBeGreaterThan(0.3);
  });
});

/**
 * Exportador GeoJSON WGS84 (EPSG:4326) para QGIS, ArcGIS y Google Earth (Bloque 9).
 * 100% TypeScript puro (CERO dependencias externas).
 */

import { getFieldWorkStatus } from '../ar';
import { localToGps } from '../geo';
import { slugifyFilename, type EngineeringProjectSnapshot } from './types';

export interface GeoJsonFeature {
  type: 'Feature';
  geometry:
    | { type: 'Point'; coordinates: [number, number] | [number, number, number] }
    | { type: 'LineString'; coordinates: ([number, number] | [number, number, number])[] }
    | { type: 'Polygon'; coordinates: [number, number][][] };
  properties: Record<string, string | number | boolean | null>;
}

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  name: string;
  features: GeoJsonFeature[];
}

/**
 * Construye una FeatureCollection GeoJSON RFC 7946 válida en WGS84 (EPSG:4326).
 */
export function buildGeoJson(snapshot: EngineeringProjectSnapshot): GeoJsonFeatureCollection {
  const features: GeoJsonFeature[] = [];
  const riskBySlot = new Map(
    snapshot.flowAnalysis.plantRisks.map((pr) => [pr.slotKey, pr.risk] as const),
  );

  // 1. Polígono cerrado del lote
  if (snapshot.vertices.length >= 3) {
    const ring: [number, number][] = snapshot.vertices.map((v) => [
      Number(v.gps.lng.toFixed(7)),
      Number(v.gps.lat.toFixed(7)),
    ]);
    ring.push([...ring[0]]);
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: {
        layer: 'LOTE_PERIMETRO',
        name: snapshot.plotName,
        crop: snapshot.plantingLayout.config.cropName ?? 'Maracuyá',
        areaM2: Number(snapshot.metrics.areaM2.toFixed(2)),
        areaHa: Number(snapshot.metrics.areaHa.toFixed(4)),
        perimeterM: Number(snapshot.metrics.perimeterM.toFixed(2)),
        vertexCount: snapshot.vertices.length,
      },
    });
  }

  // 2. Plantas activas (M-01..Mn)
  const cropLabel = snapshot.plantingLayout.config.cropName ?? 'Maracuyá';
  for (const plant of snapshot.plantingLayout.plants) {
    if (!plant.active) continue;
    const gps = localToGps(plant.pos, snapshot.frame);
    const workStatus = getFieldWorkStatus(snapshot.fieldProgress, plant.code);
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [Number(gps.lng.toFixed(7)), Number(gps.lat.toFixed(7))],
      },
      properties: {
        layer: 'PLANTAS',
        id: plant.code,
        crop:
          snapshot.plantingLayout.config.cropZoneMode === 'split_blocks'
            ? plant.species === 'maracuya'
              ? 'Maracuyá'
              : 'Granadilla'
            : cropLabel,
        status: workStatus,
        waterloggingRisk: riskBySlot.get(plant.slotKey) ?? 'none',
        localX: Number(plant.pos.x.toFixed(2)),
        localY: Number(plant.pos.y.toFixed(2)),
        rowIndex: plant.rowIndex + 1,
      },
    });
  }

  // 3. Postes estructurales (P-01..Pn)
  for (const post of snapshot.structure.posts) {
    const gps = localToGps(post.pos, snapshot.frame);
    const workStatus = getFieldWorkStatus(snapshot.fieldProgress, post.id);
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [Number(gps.lng.toFixed(7)), Number(gps.lat.toFixed(7))],
      },
      properties: {
        layer: post.role === 'corner' || post.role === 'header' ? 'POSTES_CABECERA' : 'POSTES_INTERNOS',
        id: post.id,
        role: post.role,
        heightMeters: Number(post.heightM.toFixed(2)),
        cutLengthMeters: Number(post.totalLengthM.toFixed(2)),
        diameterCm: post.diameterCm,
        loadKg: Number(post.loadKg.toFixed(1)),
        status: workStatus,
        structuralStatus: post.status,
      },
    });
  }

  // 4. Red de Riego por Goteo y Tanque de Agua
  const ir = snapshot.irrigation;
  features.push({
    type: 'Feature',
    geometry: {
      type: 'Point',
      coordinates: [
        Number(ir.resolvedSourceGps.lng.toFixed(7)),
        Number(ir.resolvedSourceGps.lat.toFixed(7)),
      ],
    },
    properties: {
      layer: 'RIEGO_TANQUE',
      id: 'TANQUE-01',
      tankLiters: ir.bom.recommendedTankLiters,
      towerHeightMeters: ir.config.tankElevationMeters,
      hydraulicStatus: ir.hydraulics.statusLabel,
      criticalPressureMca: ir.hydraulics.criticalPressureMca,
    },
  });

  if (ir.feederLineGps.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: ir.feederLineGps.map((g) => [
          Number(g.lng.toFixed(7)),
          Number(g.lat.toFixed(7)),
        ]),
      },
      properties: {
        layer: 'RIEGO_MATRIZ',
        kind: 'feeder',
        diameterMm: ir.config.mainPipeDiameterMm,
      },
    });
  }

  if (ir.headerLineGps.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: ir.headerLineGps.map((g) => [
          Number(g.lng.toFixed(7)),
          Number(g.lat.toFixed(7)),
        ]),
      },
      properties: {
        layer: 'RIEGO_MATRIZ',
        kind: 'header',
        diameterMm: ir.config.mainPipeDiameterMm,
        lengthMeters: ir.bom.mainPipeNetM,
      },
    });
  }

  for (const lat of ir.laterals) {
    if (lat.pointsGps.length < 2) continue;
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: lat.pointsGps.map((g) => [
          Number(g.lng.toFixed(7)),
          Number(g.lat.toFixed(7)),
        ]),
      },
      properties: {
        layer: 'RIEGO_LATERALES',
        id: lat.id,
        rowIndex: lat.rowIndex + 1,
        zoneIndex: lat.zoneIndex + 1,
        diameterMm: ir.config.lateralPipeDiameterMm,
        lengthMeters: lat.lengthM,
        flowLph: lat.flowLph,
      },
    });
  }

  // 5. Curvas de Nivel (con coordenada Z en metros)
  if (!snapshot.contourAnalysis.isFlatTerrain) {
    for (const ctr of snapshot.contourAnalysis.contours) {
      if (ctr.points.length < 2) continue;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: ctr.points.map((p) => [
            Number(p.gps.lng.toFixed(7)),
            Number(p.gps.lat.toFixed(7)),
            Number(ctr.elevationM.toFixed(2)),
          ]),
        },
        properties: {
          layer: 'CURVAS_NIVEL',
          id: ctr.id,
          elevationM: ctr.elevationM,
          label: ctr.label,
          isMajor: ctr.isMajor,
        },
      });
    }
  }

  // 6. Zanjas de drenaje sugeridas
  if (!snapshot.flowAnalysis.isFlatTerrain) {
    for (const tr of snapshot.flowAnalysis.drainageTrenches) {
      if (tr.pointsGps.length < 2) continue;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: tr.pointsGps.map((g) => [
            Number(g.lng.toFixed(7)),
            Number(g.lat.toFixed(7)),
          ]),
        },
        properties: {
          layer: 'DRENAJE_SUGERIDO',
          id: tr.id,
          lengthMeters: tr.lengthM,
        },
      });
    }
  }

  return {
    type: 'FeatureCollection',
    name: snapshot.plotName,
    features,
  };
}

export function downloadGeoJsonFile(snapshot: EngineeringProjectSnapshot): void {
  const fc = buildGeoJson(snapshot);
  const blob = new Blob([JSON.stringify(fc, null, 2)], {
    type: 'application/geo+json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugifyFilename(snapshot.plotName)}.geojson`;
  a.click();
  URL.revokeObjectURL(url);
}

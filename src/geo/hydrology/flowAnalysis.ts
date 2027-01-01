/**
 * Motor Hidrológico D8 (Deterministic 8-Neighbor), Índice de Humedad Topográfica (TWI),
 * Detección de Sumideros/Encharcamiento, Trazado de Zanjas de Drenaje y Auditoría por Planta.
 * 100% TypeScript puro (CERO imports de React, Leaflet o Three.js).
 */

import { localToGps } from '../projection';
import type { GpsCoord, LocalFrame, Point2D } from '../types';
import type {
  DrainageTrenchPath,
  FlowAnalysisResult,
  FlowVector,
  HydroElevationGrid,
  PlantHydroInput,
  PlantHydroRisk,
  WaterloggingCell,
  WaterloggingRiskLevel,
} from './types';

// 8 vecinos D8 (dr, dc)
const D8_OFFSETS: readonly [number, number][] = [
  [-1, 0], // N
  [-1, 1], // NE
  [0, 1], // E
  [1, 1], // SE
  [1, 0], // S
  [1, -1], // SO
  [0, -1], // O
  [-1, -1], // NO
];

const FLAT_TERRAIN_NOTICE =
  'Terreno plano (0%): para simular escorrentía real y detectar encharcamientos activa un modelo con relieve (Calibración de Campo, AWS 30m, MapTiler o GeoTIFF/LiDAR).';

/**
 * Convierte un punto local (x, y) a coordenadas de celda (row, col) dentro de la grilla.
 */
function pointToGridCell(
  pos: Point2D,
  grid: HydroElevationGrid,
): { row: number; col: number; idx: number } | null {
  const spanX = Math.max(1e-6, grid.maxX - grid.minX);
  const spanY = Math.max(1e-6, grid.maxY - grid.minY);
  const fx = ((pos.x - grid.minX) / spanX) * (grid.cols - 1);
  const fy = ((pos.y - grid.minY) / spanY) * (grid.rows - 1);
  if (fx < -0.5 || fx > grid.cols - 0.5 || fy < -0.5 || fy > grid.rows - 0.5) {
    return null;
  }
  const col = Math.max(0, Math.min(grid.cols - 1, Math.round(fx)));
  const row = Math.max(0, Math.min(grid.rows - 1, Math.round(fy)));
  return { row, col, idx: row * grid.cols + col };
}

/**
 * Ejecuta el análisis hidrológico completo D8 sobre la grilla activa y audita todas las plantas.
 */
export function analyzeHydrologyFlow(
  grid: HydroElevationGrid,
  plants: PlantHydroInput[],
  frame?: LocalFrame,
): FlowAnalysisResult {
  const totalCells = grid.rows * grid.cols;

  if (grid.isFlatTerrain || grid.rows < 3 || grid.cols < 3) {
    return {
      isFlatTerrain: true,
      flatNotice: FLAT_TERRAIN_NOTICE,
      sinkCount: 0,
      waterloggingAreaPct: 0,
      highRiskAreaPct: 0,
      flowVectors: [],
      waterloggingCells: [],
      drainageTrenches: [],
      atRiskPlantIds: [],
      atRiskPlantSlotKeys: [],
      plantRisks: [],
      flowAccumulationGrid: new Array(totalCells).fill(1),
      twiGrid: new Array(totalCells).fill(0),
      sinkIndices: [],
    };
  }

  const { rows, cols, elevations, relativeElevations, localCoords, gpsCoords, inPlotMask } = grid;
  const dxM = Math.max(0.05, grid.cellWidthM);
  const dyM = Math.max(0.05, grid.cellHeightM);
  const cellAreaM2 = dxM * dyM;
  const contourWidthM = (dxM + dyM) * 0.5;

  // Distancias métricas D8 (diagonales = sqrt(dx² + dy²), exactamente sqrt(2)*d en celda cuadrada)
  const neighborDists = D8_OFFSETS.map(([dr, dc]) => Math.hypot(dc * dxM, dr * dyM));

  // 1. Dirección de flujo D8 y detección de sumideros (sinks)
  const flowDir = new Int32Array(totalCells).fill(-1);
  const flowOffsetIdx = new Int8Array(totalCells).fill(-1);
  const localSlopeTan = new Float64Array(totalCells).fill(0);
  const isSink = new Uint8Array(totalCells);
  const sinkIndices: number[] = [];

  for (let r = 0; r < rows; r++) {
    const isBorder = r === 0 || r === rows - 1;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const z0 = elevations[idx];
      const onBoundary = isBorder || c === 0 || c === cols - 1;

      let bestDropRate = 0;
      let bestNeighbor = -1;
      let bestOffset = -1;
      let higherNeighborCount = 0;
      let validNeighbors = 0;

      for (let k = 0; k < 8; k++) {
        const nr = r + D8_OFFSETS[k][0];
        const nc = c + D8_OFFSETS[k][1];
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        validNeighbors++;
        const nIdx = nr * cols + nc;
        const drop = z0 - elevations[nIdx];
        if (drop < -1e-4) {
          higherNeighborCount++;
        }
        const dropRate = drop / neighborDists[k];
        if (dropRate > bestDropRate + 1e-6) {
          bestDropRate = dropRate;
          bestNeighbor = nIdx;
          bestOffset = k;
        }
      }

      if (bestNeighbor !== -1 && bestDropRate > 1e-4) {
        flowDir[idx] = bestNeighbor;
        flowOffsetIdx[idx] = bestOffset;
        localSlopeTan[idx] = bestDropRate;
      } else {
        // Sin vecino más bajo: es sumidero si es celda interior (o depresión cerrada con todos vecinos más altos)
        if (!onBoundary && higherNeighborCount >= 3) {
          isSink[idx] = 1;
          sinkIndices.push(idx);
        } else if (!onBoundary && validNeighbors === 8 && higherNeighborCount >= 1) {
          // Fondo plano de micro-depresión interior
          isSink[idx] = 1;
          sinkIndices.push(idx);
        }
        localSlopeTan[idx] = 0;
      }
    }
  }

  // 2. Acumulación de flujo ordenando celdas de mayor a menor elevación
  const sortedIndices = new Int32Array(totalCells);
  for (let i = 0; i < totalCells; i++) sortedIndices[i] = i;
  sortedIndices.sort((a, b) => elevations[b] - elevations[a]);

  const flowAcc = new Float64Array(totalCells).fill(1);
  for (let s = 0; s < totalCells; s++) {
    const idx = sortedIndices[s];
    const target = flowDir[idx];
    if (target !== -1) {
      flowAcc[target] += flowAcc[idx];
    }
  }

  // 3. Índice de Humedad Topográfica (TWI = ln(a / tan(beta)))
  const twiArr = new Float64Array(totalCells);
  let maxAccInPlot = 1;
  let plotCellCount = 0;
  const plotTwis: number[] = [];

  for (let i = 0; i < totalCells; i++) {
    const specificArea = (flowAcc[i] * cellAreaM2) / contourWidthM;
    const tanBeta = Math.max(0.025, localSlopeTan[i]);
    const twi = Math.log(Math.max(1e-3, specificArea) / tanBeta);
    twiArr[i] = Number(twi.toFixed(2));
    if (inPlotMask[i]) {
      plotCellCount++;
      plotTwis.push(twi);
      if (flowAcc[i] > maxAccInPlot) maxAccInPlot = flowAcc[i];
    }
  }

  // Calcular percentiles TWI dentro del lote para detección robusta
  plotTwis.sort((a, b) => a - b);
  const p75Twi = plotTwis[Math.floor(plotTwis.length * 0.75)] ?? 4.5;
  const p90Twi = plotTwis[Math.floor(plotTwis.length * 0.9)] ?? 5.5;
  const twiSpread = (plotTwis[plotTwis.length - 1] ?? 0) - (plotTwis[0] ?? 0);

  // 4. Clasificar celdas de riesgo de encharcamiento
  const cellRiskMap = new Array<WaterloggingRiskLevel | null>(totalCells).fill(null);
  const waterloggingCells: WaterloggingCell[] = [];
  let mediumOrHighCount = 0;
  let highCount = 0;

  // Umbral de acumulación concentrada para cauce / drenaje
  const channelAccThreshold = Math.max(5, Math.min(18, Math.round(Math.sqrt(Math.max(plotCellCount, 16)) * 0.85)));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (!inPlotMask[idx]) continue;

      const sink = isSink[idx] === 1;
      const acc = flowAcc[idx];
      const twi = twiArr[idx];
      const slopePct = localSlopeTan[idx] * 100;

      // Verificar si es vecino directo de un sumidero interior
      let nearSink = false;
      if (!sink) {
        for (let k = 0; k < 8; k++) {
          const nr = r + D8_OFFSETS[k][0];
          const nc = c + D8_OFFSETS[k][1];
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && isSink[nr * cols + nc] === 1) {
            nearSink = true;
            break;
          }
        }
      }

      let risk: WaterloggingRiskLevel | null = null;
      const isFlatBottom = slopePct < 4.5;
      const isGentle = slopePct < 8.5;

      if (sink || (acc >= channelAccThreshold * 1.6 && isFlatBottom && twi >= p90Twi)) {
        risk = 'high';
      } else if (
        (nearSink && isGentle) ||
        (acc >= channelAccThreshold && isGentle && twi >= Math.max(p90Twi, 4.2)) ||
        (twiSpread > 1.2 && twi >= p90Twi && isFlatBottom && acc >= 3)
      ) {
        risk = 'medium';
      } else if (
        (twiSpread > 1.0 && twi >= p75Twi && acc >= Math.max(3, channelAccThreshold * 0.6) && slopePct < 14) ||
        nearSink
      ) {
        risk = 'low';
      }

      if (!risk) continue;
      cellRiskMap[idx] = risk;
      if (risk === 'high') {
        highCount++;
        mediumOrHighCount++;
      } else if (risk === 'medium') {
        mediumOrHighCount++;
      }

      const coord = localCoords[idx];
      const halfW = dxM * 0.52;
      const halfH = dyM * 0.52;
      const cornersLocal: [Point2D, Point2D, Point2D, Point2D] = [
        { x: coord.x - halfW, y: coord.z - halfH },
        { x: coord.x + halfW, y: coord.z - halfH },
        { x: coord.x + halfW, y: coord.z + halfH },
        { x: coord.x - halfW, y: coord.z + halfH },
      ];
      const cornersGps: [GpsCoord, GpsCoord, GpsCoord, GpsCoord] = frame
        ? [
            localToGps(cornersLocal[0], frame),
            localToGps(cornersLocal[1], frame),
            localToGps(cornersLocal[2], frame),
            localToGps(cornersLocal[3], frame),
          ]
        : [gpsCoords[idx], gpsCoords[idx], gpsCoords[idx], gpsCoords[idx]];

      waterloggingCells.push({
        id: `wl-${r}-${c}`,
        row: r,
        col: c,
        x: coord.x,
        y: coord.z,
        z: coord.z,
        widthM: dxM,
        heightM: dyM,
        relativeY: relativeElevations[idx],
        gps: gpsCoords[idx],
        cornersLocal,
        cornersGps,
        risk,
        isSink: sink,
        twi,
        flowAccumulation: acc,
      });
    }
  }

  // 5. Vectores de escorrentía (submuestreados uniformemente para flechas limpias)
  const flowVectors: FlowVector[] = [];
  const strideR = Math.max(2, Math.round(rows / 8));
  const strideC = Math.max(2, Math.round(cols / 8));
  const logMaxAcc = Math.log1p(Math.max(1, maxAccInPlot));

  for (let r = 1; r < rows - 1; r += strideR) {
    for (let c = 1; c < cols - 1; c += strideC) {
      const idx = r * cols + c;
      if (!inPlotMask[idx]) continue;
      const offIdx = flowOffsetIdx[idx];
      if (offIdx === -1) continue;

      const [dr, dc] = D8_OFFSETS[offIdx];
      const vx = dc * dxM;
      const vy = dr * dyM;
      const vLen = Math.hypot(vx, vy) || 1;
      const coord = localCoords[idx];
      const acc = flowAcc[idx];
      const slopePct = Number((localSlopeTan[idx] * 100).toFixed(1));
      const intensity = Math.max(
        0.2,
        Math.min(1, 0.35 * (Math.log1p(acc) / Math.max(1, logMaxAcc)) + 0.65 * Math.min(1, slopePct / 25)),
      );

      flowVectors.push({
        id: `fv-${r}-${c}`,
        row: r,
        col: c,
        x: coord.x,
        y: coord.z,
        z: coord.z,
        relativeY: relativeElevations[idx],
        gps: gpsCoords[idx],
        dx: vx / vLen,
        dy: vy / vLen,
        intensity: Number(intensity.toFixed(2)),
        flowAccumulation: acc,
        slopePct,
      });
    }
  }

  // 6. Sugerencia automática de trazado de zanja de drenaje siguiendo corredores de mayor acumulación
  const drainageTrenches: DrainageTrenchPath[] = [];
  const visitedForTrench = new Uint8Array(totalCells);

  // Semillas candidatas: sumideros interiores y cabeceras de acumulación alta dentro del lote
  const candidateStarts: number[] = [];
  for (let i = 0; i < totalCells; i++) {
    if (!inPlotMask[i]) continue;
    if (isSink[i] === 1 || flowAcc[i] >= channelAccThreshold) {
      candidateStarts.push(i);
    }
  }
  // Ordenar por mayor acumulación primero (y luego sumideros) para trazar las venas principales
  candidateStarts.sort((a, b) => flowAcc[b] - flowAcc[a]);

  // Para trazar desde aguas arriba hasta la salida, partimos de los puntos de inicio del cauce
  // (celdas con acumulación >= umbral cuyo padre aguas arriba tiene menor acumulación o empieza ahí)
  const tracedHeads: number[] = [];
  for (const idx of candidateStarts) {
    if (flowAcc[idx] < Math.max(4, channelAccThreshold * 0.85) && isSink[idx] === 0) continue;
    tracedHeads.push(idx);
    if (tracedHeads.length >= 12) break;
  }

  // Trazar hacia aguas arriba un poco si es posible y luego aguas abajo hasta la salida del lote
  for (const seedIdx of tracedHeads) {
    if (visitedForTrench[seedIdx]) continue;
    const pathIndices: number[] = [];

    // Caminar aguas arriba por el tributario de mayor acumulación (máx 10 pasos)
    let curr = seedIdx;
    const upstream: number[] = [];
    const seenLocal = new Set<number>([curr]);
    for (let step = 0; step < 10; step++) {
      const r = Math.floor(curr / cols);
      const c = curr % cols;
      let bestParent = -1;
      let bestParentAcc = 1.5;
      for (let k = 0; k < 8; k++) {
        const nr = r + D8_OFFSETS[k][0];
        const nc = c + D8_OFFSETS[k][1];
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const nIdx = nr * cols + nc;
        if (flowDir[nIdx] === curr && inPlotMask[nIdx] && !seenLocal.has(nIdx) && flowAcc[nIdx] > bestParentAcc) {
          bestParentAcc = flowAcc[nIdx];
          bestParent = nIdx;
        }
      }
      if (bestParent === -1) break;
      upstream.push(bestParent);
      seenLocal.add(bestParent);
      curr = bestParent;
    }

    upstream.reverse();
    pathIndices.push(...upstream, seedIdx);

    // Caminar aguas abajo siguiendo flowDir hasta salir del lote o llegar a sumidero/borde
    curr = seedIdx;
    for (let step = 0; step < rows + cols; step++) {
      const next = flowDir[curr];
      if (next === -1 || seenLocal.has(next)) {
        // Si terminó en un sumidero interior, buscar el vecino más bajo hacia afuera para sugerir desagüe
        if (isSink[curr] === 1) {
          const r = Math.floor(curr / cols);
          const c = curr % cols;
          let lowestEscape = -1;
          let lowestElev = Infinity;
          for (let k = 0; k < 8; k++) {
            const nr = r + D8_OFFSETS[k][0];
            const nc = c + D8_OFFSETS[k][1];
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
            const nIdx = nr * cols + nc;
            if (!seenLocal.has(nIdx) && elevations[nIdx] < lowestElev) {
              lowestElev = elevations[nIdx];
              lowestEscape = nIdx;
            }
          }
          if (lowestEscape !== -1) {
            pathIndices.push(lowestEscape);
            seenLocal.add(lowestEscape);
            curr = lowestEscape;
            continue;
          }
        }
        break;
      }
      pathIndices.push(next);
      seenLocal.add(next);
      curr = next;
      if (!inPlotMask[curr]) break;
    }

    if (pathIndices.length < 3) continue;
    for (const pIdx of pathIndices) visitedForTrench[pIdx] = 1;

    const pointsLocal: Point2D[] = [];
    const points3D: { x: number; y: number; z: number }[] = [];
    const pointsGps: GpsCoord[] = [];
    let lengthM = 0;
    let maxAccOnPath = 0;

    for (let k = 0; k < pathIndices.length; k++) {
      const pIdx = pathIndices[k];
      const lc = localCoords[pIdx];
      pointsLocal.push({ x: lc.x, y: lc.z });
      points3D.push({ x: lc.x, y: relativeElevations[pIdx] + 0.06, z: lc.z });
      pointsGps.push(gpsCoords[pIdx]);
      if (flowAcc[pIdx] > maxAccOnPath) maxAccOnPath = flowAcc[pIdx];
      if (k > 0) {
        const prev = pointsLocal[k - 1];
        lengthM += Math.hypot(lc.x - prev.x, lc.z - prev.y);
      }
    }

    if (lengthM >= 1.5) {
      drainageTrenches.push({
        id: `trench-${drainageTrenches.length + 1}`,
        pointsLocal,
        points3D,
        pointsGps,
        lengthM: Number(lengthM.toFixed(1)),
        maxAccumulation: maxAccOnPath,
      });
    }
    if (drainageTrenches.length >= 3) break;
  }

  // 7. Auditoría por planta activa (M-01, M-02...) sobre la malla hidrológica
  const plantRisks: PlantHydroRisk[] = [];
  const atRiskPlantIds: string[] = [];
  const atRiskPlantSlotKeys: string[] = [];

  const concentratedChannelThreshold = Math.max(channelAccThreshold * 1.4, 8);

  for (const plant of plants) {
    if (!plant.active) continue;
    const cell = pointToGridCell(plant.pos, grid);
    if (!cell) continue;

    const idx = cell.idx;
    const riskHere = cellRiskMap[idx];
    const sinkHere = isSink[idx] === 1;
    const accHere = flowAcc[idx];
    const twiHere = twiArr[idx];
    const isChannel = accHere >= concentratedChannelThreshold;

    if (riskHere === 'high' || riskHere === 'medium' || sinkHere || isChannel) {
      const finalRisk: 'medium' | 'high' =
        sinkHere || riskHere === 'high' || accHere >= concentratedChannelThreshold * 1.5
          ? 'high'
          : 'medium';

      const reason = sinkHere
        ? 'Ubicada en sumidero / depresión local con acumulación de agua estancada.'
        : isChannel
          ? `Ubicada sobre cauce de escorrentía concentrada (acumulación ${Math.round(accHere)} celdas).`
          : `Zona de alta humedad topográfica (TWI ${twiHere.toFixed(1)}) y drenaje lento.`;

      const recommendation =
        finalRisk === 'high'
          ? 'Alto riesgo de pudrición radicular / Fusarium: levantar caballón de 15–20 cm con zanja lateral o reubicar este punto.'
          : 'Riesgo moderado de encharcamiento / Fusarium: construir caballón de 15–20 cm y mejorar drenaje superficial.';

      plantRisks.push({
        slotKey: plant.slotKey,
        code: plant.code,
        pos: plant.pos,
        risk: finalRisk,
        isSink: sinkHere,
        isChannel,
        twi: twiHere,
        flowAccumulation: accHere,
        reason,
        recommendation,
      });
      atRiskPlantIds.push(plant.code);
      atRiskPlantSlotKeys.push(plant.slotKey);
    }
  }

  const denom = Math.max(1, plotCellCount);
  const waterloggingAreaPct = Number(((mediumOrHighCount / denom) * 100).toFixed(1));
  const highRiskAreaPct = Number(((highCount / denom) * 100).toFixed(1));

  return {
    isFlatTerrain: false,
    sinkCount: sinkIndices.filter((i) => inPlotMask[i]).length,
    waterloggingAreaPct,
    highRiskAreaPct,
    flowVectors,
    waterloggingCells,
    drainageTrenches,
    atRiskPlantIds,
    atRiskPlantSlotKeys,
    plantRisks,
    flowAccumulationGrid: Array.from(flowAcc),
    twiGrid: Array.from(twiArr),
    sinkIndices,
  };
}

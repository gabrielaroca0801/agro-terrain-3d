import { describe, expect, it } from 'vitest';
import {
  ArucoOpticalTracker,
  DEFAULT_ARUCO_DICTIONARY,
  PdrTracker,
  computeCameraPoseFromPosit,
  computeP1P2OpticalAlignment,
  generateArucoSheetsPdfBlob,
  getArucoMarkerMatrix,
  resolveHorizontalForwardDirection,
  type Mat3,
} from '../index';

/**
 * Renderiza un marcador ArUco binario en un buffer RGBA sintético sobre fondo blanco puro
 * (con amplio quiet-zone) para validar detección real de extremo a extremo con `js-aruco2`.
 */
function renderSyntheticArucoRgba(
  markerId: number,
  imgWidth: number,
  imgHeight: number,
  markerPx: number,
  centerX = imgWidth / 2,
  centerY = imgHeight / 2,
): { width: number; height: number; data: Uint8ClampedArray } {
  const data = new Uint8ClampedArray(imgWidth * imgHeight * 4);
  data.fill(255); // Fondo blanco puro

  const matrix = getArucoMarkerMatrix(markerId, DEFAULT_ARUCO_DICTIONARY);
  const startX = Math.round(centerX - markerPx / 2);
  const startY = Math.round(centerY - markerPx / 2);
  const cellPx = markerPx / matrix.gridSize;

  for (let py = 0; py < markerPx; py++) {
    const r = Math.min(matrix.gridSize - 1, Math.floor(py / cellPx));
    const y = startY + py;
    if (y < 0 || y >= imgHeight) continue;
    for (let px = 0; px < markerPx; px++) {
      const c = Math.min(matrix.gridSize - 1, Math.floor(px / cellPx));
      const x = startX + px;
      if (x < 0 || x >= imgWidth) continue;
      const val = matrix.cells[r][c] === 1 ? 255 : 0;
      const idx = (y * imgWidth + x) * 4;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }

  return { width: imgWidth, height: imgHeight, data };
}

describe('Motor Óptico 6DoF ArUco (arucoPoseEngine + arucoPrintablePdf) y Micro-Fix Pitch PDR', () => {
  it('genera matrices binarias válidas de ID 0 (P1) e ID 1 (P2), las detecta en imagen sintética y genera PDF imprimible', () => {
    const m0 = getArucoMarkerMatrix(0, DEFAULT_ARUCO_DICTIONARY);
    const m1 = getArucoMarkerMatrix(1, DEFAULT_ARUCO_DICTIONARY);

    // ARUCO_MIP_36h12 -> 6x6 datos + borde negro de 1 celda = 8x8
    expect(m0.gridSize).toBe(8);
    expect(m0.dataSize).toBe(6);
    expect(m0.bitString.length).toBe(36);
    expect(m1.gridSize).toBe(8);
    expect(m1.bitString).not.toBe(m0.bitString);

    // Verificar borde exterior completamente negro (0) en ambos marcadores
    for (const m of [m0, m1]) {
      for (let i = 0; i < m.gridSize; i++) {
        expect(m.cells[0][i]).toBe(0);
        expect(m.cells[m.gridSize - 1][i]).toBe(0);
        expect(m.cells[i][0]).toBe(0);
        expect(m.cells[i][m.gridSize - 1]).toBe(0);
      }
      // Debe contener celdas blancas (1) y negras (0) en la zona de datos
      const flatData = m.cells.slice(1, -1).flatMap((row) => row.slice(1, -1));
      expect(flatData.some((v) => v === 1)).toBe(true);
      expect(flatData.some((v) => v === 0)).toBe(true);
    }

    // Validación extremo a extremo: el patrón generado de ID 0 es detectado por js-aruco2 + POSIT
    const tracker = new ArucoOpticalTracker({ markerSizeCm: 18, minDetectIntervalMs: 0 });
    const frame = renderSyntheticArucoRgba(0, 320, 240, 120);
    const out = tracker.processImageFrame(frame, 1000, { force: true });
    expect(out.state).toBe('optical-locked');
    expect(out.visibleMarkerIds).toContain(0);
    expect(out.activeAnchorCode).toBe('P1');
    expect(out.overlayMarkers[0].distanceMeters).toBeGreaterThan(0.1);

    // Verificar generación de PDF imprimible Carta (2 páginas por defecto y 4 páginas opcional)
    const pdf2 = generateArucoSheetsPdfBlob({ includeP3P4: false, markerSizeCm: 18 });
    const pdf4 = generateArucoSheetsPdfBlob({ includeP3P4: true, markerSizeCm: 18 });
    expect(pdf2.size).toBeGreaterThan(1500);
    expect(pdf4.size).toBeGreaterThan(pdf2.size);
  });

  it('calcula transformación local-a-mundo con P1 y alinea el eje P1 → P2 en escala 1:1', () => {
    const identityR: Mat3 = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];

    // Cámara mirando verticalmente hacia abajo sobre P1 (0, 0, 0) a 1.80 m de altura
    const poseP1 = computeCameraPoseFromPosit(
      { bestRotation: identityR, bestTranslation: [0, 0, 1.8] },
      { x: 0, y: 0, z: 0 },
      0,
    );
    expect(poseP1).not.toBeNull();
    expect(poseP1!.cameraPosition.x).toBeCloseTo(0, 4);
    expect(poseP1!.cameraPosition.y).toBeCloseTo(1.8, 4);
    expect(poseP1!.cameraPosition.z).toBeCloseTo(0, 4);

    // Supongamos P1 en (0, 0, 3.0) y P2 desplazado +3.0 m en +Y_m (adelante) y +3.0 m en +X_m (derecha)
    // En el marco P1 sin corregir, P2 está a 45° (dx = 3.0, dz = 3.0 -> distancia 4.24 m)
    const align = computeP1P2OpticalAlignment(
      { bestRotation: identityR, bestTranslation: [0, 0, 3.0] },
      { bestRotation: identityR, bestTranslation: [3.0, 3.0, 3.0] },
    );
    expect(align).not.toBeNull();
    expect(align!.measuredBaselineM).toBeCloseTo(Math.hypot(3, 3), 2);
    expect((align!.yawCorrectionRad * 180) / Math.PI).toBeCloseTo(45, 1);

    // Al re-localizar la cámara sobre P2 conocido en (10.0, 0.5, 0.0) a 1.6 m de altura
    const poseAtP2 = computeCameraPoseFromPosit(
      { bestRotation: identityR, bestTranslation: [0, 0, 1.6] },
      { x: 10.0, y: 0.5, z: 0.0 },
      0,
    );
    expect(poseAtP2).not.toBeNull();
    expect(poseAtP2!.cameraPosition.x).toBeCloseTo(10.0, 4);
    expect(poseAtP2!.cameraPosition.y).toBeCloseTo(2.1, 4);
    expect(poseAtP2!.cameraPosition.z).toBeCloseTo(0.0, 4);
  });

  it('refleja movimiento bidireccional real: alejarse (caminar hacia atrás) retrocede y acercarse avanza', () => {
    // Cámara parada detrás de P1 (-X_w), inclinada 45° mirando hacia adelante (+X_w) y abajo hacia la hoja P1:
    // El borde superior de la hoja (+Y_m) queda más lejos en +Z_cpos -> R[2][1] = +sin(45°).
    const c = Math.SQRT1_2;
    const s = Math.SQRT1_2;
    const tiltedR: Mat3 = [
      [1, 0, 0],
      [0, c, -s],
      [0, s, c],
    ];

    // Posición base a 2.0 m del marcador
    const base = computeCameraPoseFromPosit(
      { bestRotation: tiltedR, bestTranslation: [0, 0, 2.0] },
      { x: 0, y: 0, z: 0 },
      0,
    )!;
    // Caminar hacia atrás -> aumenta distancia cámara-marcador a 3.0 m
    const steppedBack = computeCameraPoseFromPosit(
      { bestRotation: tiltedR, bestTranslation: [0, 0, 3.0] },
      { x: 0, y: 0, z: 0 },
      0,
    )!;
    // Caminar hacia adelante -> disminuye distancia cámara-marcador a 1.2 m
    const steppedForward = computeCameraPoseFromPosit(
      { bestRotation: tiltedR, bestTranslation: [0, 0, 1.2] },
      { x: 0, y: 0, z: 0 },
      0,
    )!;

    // Retroceder mueve la cámara hacia -X (más lejos de P1); avanzar la acerca hacia P1 (+X)
    expect(steppedBack.cameraPosition.x).toBeLessThan(base.cameraPosition.x);
    expect(steppedForward.cameraPosition.x).toBeGreaterThan(base.cameraPosition.x);

    // Verificar también extremo a extremo con dos imágenes sintéticas de diferente tamaño aparente:
    // marcador más pequeño en imagen = cámara más lejos; marcador más grande = cámara más cerca
    const farTracker = new ArucoOpticalTracker({ markerSizeCm: 18, minDetectIntervalMs: 0 });
    const nearTracker = new ArucoOpticalTracker({ markerSizeCm: 18, minDetectIntervalMs: 0 });
    const farOut = farTracker.processImageFrame(renderSyntheticArucoRgba(0, 320, 240, 72), 100, {
      force: true,
    });
    const nearOut = nearTracker.processImageFrame(renderSyntheticArucoRgba(0, 320, 240, 144), 100, {
      force: true,
    });
    expect(farOut.overlayMarkers[0].distanceMeters).toBeGreaterThan(
      nearOut.overlayMarkers[0].distanceMeters,
    );
    expect(farOut.cameraPosition.y).toBeGreaterThan(nearOut.cameraPosition.y);
  });

  it('aplica suavizado EMA, rechaza outliers > 1.5 m en un solo frame y mantiene continuidad en gyro-hold', () => {
    const tracker = new ArucoOpticalTracker({
      maxSingleFrameJumpMeters: 1.5,
      emaMinAlpha: 0.25,
      emaMaxAlpha: 0.5,
    });
    const qId = { x: 0, y: 0, z: 0, w: 1 };

    // 1. Primer lock óptico en (1.0, 1.6, 0.5)
    const r0 = tracker.ingestOpticalCameraPose({ x: 1.0, y: 1.6, z: 0.5 }, qId, 'P1', 1000, qId);
    expect(r0.accepted).toBe(true);
    expect(r0.output.state).toBe('optical-locked');
    expect(r0.output.cameraPosition.x).toBeCloseTo(1.0, 4);

    // 2. Movimiento real pequeño (+0.20 m en X) -> filtrado suavemente por EMA (entre 1.0 y 1.2)
    const r1 = tracker.ingestOpticalCameraPose({ x: 1.2, y: 1.6, z: 0.5 }, qId, 'P1', 1060, qId);
    expect(r1.accepted).toBe(true);
    expect(r1.rejectedOutlier).toBe(false);
    expect(r1.output.cameraPosition.x).toBeGreaterThan(1.04);
    expect(r1.output.cameraPosition.x).toBeLessThan(1.16);

    const posBeforeOutlier = { ...r1.output.cameraPosition };

    // 3. Salto imposible en un solo frame (+5.0 m) -> RECHAZADO sin corromper la pose
    const rOutlier = tracker.ingestOpticalCameraPose(
      { x: 6.2, y: 1.6, z: 0.5 },
      qId,
      'P1',
      1120,
      qId,
    );
    expect(rOutlier.accepted).toBe(false);
    expect(rOutlier.rejectedOutlier).toBe(true);
    expect(rOutlier.output.cameraPosition.x).toBeCloseTo(posBeforeOutlier.x, 5);
    expect(rOutlier.output.cameraPosition.z).toBeCloseTo(posBeforeOutlier.z, 5);

    // 4. Al perder de vista el marcador -> entra en `gyro-hold`, congela posición y rota con delta de giroscopio
    const rotGyroY90 = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
    const holdOut = tracker.updateGyroHold(rotGyroY90);
    expect(holdOut.state).toBe('gyro-hold');
    expect(holdOut.cameraPosition.x).toBeCloseTo(posBeforeOutlier.x, 5);
    expect(holdOut.cameraPosition.y).toBeCloseTo(posBeforeOutlier.y, 5);
    expect(holdOut.cameraQuaternion.y).toBeCloseTo(Math.SQRT1_2, 3);
    expect(holdOut.cameraQuaternion.w).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it('conserva el último rumbo horizontal válido en PDR cuando la cámara apunta hacia abajo (|forward.y| > 0.85)', () => {
    // Rumbo previo válido mirando al Este (+1, 0)
    const lastValid = resolveHorizontalForwardDirection({ x: 0.95, y: -0.31, z: 0 }, { dirX: 0, dirZ: -1 });
    expect(lastValid.dirX).toBeCloseTo(1, 3);
    expect(lastValid.dirZ).toBeCloseTo(0, 3);

    // Al apuntar casi verticalmente al suelo (|y| = 0.96 > 0.85, pitch ~ -74°) con ruido en X/Z:
    // NO debe desviarse hacia (-0.1, 0.27); debe conservar estrictamente (+1, 0)
    const lookingDown = resolveHorizontalForwardDirection(
      { x: -0.1, y: -0.96, z: 0.26 },
      lastValid,
    );
    expect(lookingDown.dirX).toBeCloseTo(1, 4);
    expect(lookingDown.dirZ).toBeCloseTo(0, 4);

    // Al apuntar casi verticalmente hacia el cielo (|y| = 0.91 > 0.85), también conserva (+1, 0)
    const lookingUp = resolveHorizontalForwardDirection(
      { x: 0.05, y: 0.91, z: -0.41 },
      lastValid,
    );
    expect(lookingUp.dirX).toBeCloseTo(1, 4);
    expect(lookingUp.dirZ).toBeCloseTo(0, 4);

    // Y un paso PDR con esa dirección conservada avanza estrictamente en +X sin deriva lateral
    const pdr = new PdrTracker({ stepLengthMeters: 0.7 });
    pdr.stepManual(0.7, lookingDown, 1000);
    const st = pdr.getState(1200);
    expect(st.x).toBeCloseTo(0.7, 3);
    expect(st.z).toBeCloseTo(0, 3);
  });
});

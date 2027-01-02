import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STEP_LENGTH_M,
  DEFAULT_STEP_THRESHOLD,
  PdrTracker,
  clampStepLengthMeters,
  clampStepThreshold,
} from '../pdrTracker';

function simulateFootstep(
  tracker: PdrTracker,
  startMs: number,
  headingRad: number,
  peakAccelY = 12.6,
): boolean {
  // Reposo -> pico sobre umbral -> cruce de bajada
  const r1 = tracker.processAccelerationSample(0, 9.81, 0, startMs, headingRad);
  const r2 = tracker.processAccelerationSample(0, peakAccelY, 0, startMs + 40, headingRad);
  const r3 = tracker.processAccelerationSample(0, 9.81, 0, startMs + 80, headingRad);
  return r1.stepDetected || r2.stepDetected || r3.stepDetected;
}

describe('Motor PDR (pdrTracker) — Podómetro + Brújula + Interpolación + Re-anclaje', () => {
  it('detecta pasos sintéticos en flanco de bajada e ignora micro-vibraciones bajo umbral', () => {
    let clock = 0;
    const tracker = new PdrTracker({
      stepLengthMeters: DEFAULT_STEP_LENGTH_M,
      threshold: DEFAULT_STEP_THRESHOLD,
      refractoryMs: 340,
      interpolationMs: 200,
      now: () => clock,
    });

    // Estabilizar filtro pasa-bajos de gravedad
    tracker.processAccelerationSample(0, 9.81, 0, 0, 0);

    // Vibración leve (< 1.45 m/s² dinámico) no debe disparar paso
    expect(simulateFootstep(tracker, 50, 0, 10.6)).toBe(false);
    expect(tracker.getState(300).stepsCount).toBe(0);

    // Pico fuerte por encima del umbral: todavía NO dispara en subida, solo al cruzar de bajada
    const rising = tracker.processAccelerationSample(0, 12.4, 0, 400, 0);
    expect(rising.stepDetected).toBe(false);
    expect(rising.dyn).toBeGreaterThan(DEFAULT_STEP_THRESHOLD);

    const falling = tracker.processAccelerationSample(0, 9.7, 0, 450, 0);
    expect(falling.stepDetected).toBe(true);
    expect(falling.state.stepsCount).toBe(1);
    expect(falling.state.distanceWalkedMeters).toBeCloseTo(0.7, 2);

    // Segundo paso válido 500 ms después via DeviceMotionEvent (incluyendo fallback `acceleration`)
    const motionEvent = {
      accelerationIncludingGravity: { x: 0, y: 12.8, z: 0 },
      acceleration: null,
    } as unknown as DeviceMotionEvent;
    const motionDown = {
      accelerationIncludingGravity: { x: 0, y: 9.7, z: 0 },
      acceleration: null,
    } as unknown as DeviceMotionEvent;

    expect(tracker.handleDeviceMotionEvent(motionEvent, 0, 900).stepDetected).toBe(false);
    const secondStep = tracker.handleDeviceMotionEvent(motionDown, 0, 960);
    expect(secondStep.stepDetected).toBe(true);
    expect(secondStep.state.stepsCount).toBe(2);
    expect(secondStep.state.distanceWalkedMeters).toBeCloseTo(1.4, 2);
  });

  it('respeta el tiempo refractario mínimo de 340 ms para evitar dobles conteos por vibración', () => {
    const tracker = new PdrTracker({
      stepLengthMeters: 0.7,
      threshold: 1.45,
      refractoryMs: 340,
      interpolationMs: 200,
    });

    tracker.processAccelerationSample(0, 9.81, 0, 0, 0);

    // Paso 1 detectado en t = 180 ms
    expect(simulateFootstep(tracker, 100, 0, 12.6)).toBe(true);
    expect(tracker.getState(200).stepsCount).toBe(1);

    // Rebote por vibración solo 120 ms después (t = 300 ms < 180 + 340 = 520 ms) -> ignorado
    expect(simulateFootstep(tracker, 220, 0, 12.8)).toBe(false);
    expect(tracker.getState(400).stepsCount).toBe(1);

    // Segundo paso real después de 340 ms (t = 680 ms >= 520 ms) -> aceptado
    expect(simulateFootstep(tracker, 600, 0, 12.6)).toBe(true);
    expect(tracker.getState(900).stepsCount).toBe(2);
  });

  it('integra desplazamiento (x, z) según relativeHeadingRad con interpolación suave de 200 ms', () => {
    const tracker = new PdrTracker({
      stepLengthMeters: 0.8,
      interpolationMs: 200,
    });

    // 1. Paso hacia +X (rumbo 0 rad) en t = 1000 ms
    tracker.stepManual(0.8, 0, 1000);

    // En t = 1000 ms (0 ms transcurridos) no hay teletransporte brusco
    const atStart = tracker.getState(1000);
    expect(atStart.x).toBeCloseTo(0, 4);
    expect(atStart.targetX).toBeCloseTo(0.8, 4);
    expect(atStart.isInterpolating).toBe(true);

    // En t = 1100 ms (100 ms = 50% de 200 ms) va a mitad de camino suavemente
    const atMid = tracker.getState(1100);
    expect(atMid.x).toBeGreaterThan(0.25);
    expect(atMid.x).toBeLessThan(0.55);
    expect(atMid.z).toBeCloseTo(0, 4);

    // En t = 1200 ms (200 ms completos) llega exactamente a (0.8, 0)
    const atEnd = tracker.getState(1200);
    expect(atEnd.x).toBeCloseTo(0.8, 4);
    expect(atEnd.z).toBeCloseTo(0, 4);
    expect(atEnd.isInterpolating).toBe(false);

    // 2. Paso hacia +Z (rumbo +π/2 rad) en t = 1500 ms -> llega a (0.8, 0.8)
    tracker.stepManual(0.8, Math.PI / 2, 1500);
    const afterNorth = tracker.getState(1700);
    expect(afterNorth.x).toBeCloseTo(0.8, 4);
    expect(afterNorth.z).toBeCloseTo(0.8, 4);

    // 3. Paso diagonal a 45° (π/4 rad) de 1.0 m -> +(0.7071, 0.7071)
    tracker.stepManual(1.0, Math.PI / 4, 2000);
    const afterDiag = tracker.getState(2200);
    expect(afterDiag.x).toBeCloseTo(0.8 + Math.SQRT1_2, 3);
    expect(afterDiag.z).toBeCloseTo(0.8 + Math.SQRT1_2, 3);
    expect(afterDiag.stepsCount).toBe(3);
    expect(afterDiag.distanceWalkedMeters).toBeCloseTo(2.6, 2);
  });

  it('resetToPoint fija posición exacta (0 cm de error), detiene interpolación y acota parámetros', () => {
    const tracker = new PdrTracker({
      stepLengthMeters: 0.7,
      interpolationMs: 200,
    });

    // Iniciar paso en curso y re-anclar en medio de la interpolación
    tracker.stepManual(0.7, 0, 1000);
    expect(tracker.getState(1050).isInterpolating).toBe(true);

    // Re-anclar sobre poste conocido P-04 en (12.5, 6.2)
    tracker.resetToPoint(12.5, 6.2);
    const anchored = tracker.getState(1100);
    expect(anchored.x).toBe(12.5);
    expect(anchored.z).toBe(6.2);
    expect(anchored.targetX).toBe(12.5);
    expect(anchored.targetZ).toBe(6.2);
    expect(anchored.isInterpolating).toBe(false);
    // Conserva conteo de pasos por defecto al re-anclar en caminata
    expect(anchored.stepsCount).toBe(1);

    // Reset completo opcional reinicia contadores
    tracker.resetToPoint(0, 0, { resetCounters: true });
    const cleared = tracker.getState(1200);
    expect(cleared.x).toBe(0);
    expect(cleared.z).toBe(0);
    expect(cleared.stepsCount).toBe(0);
    expect(cleared.distanceWalkedMeters).toBe(0);

    // Validación de rangos permitidos
    expect(clampStepLengthMeters(0.2)).toBe(0.45);
    expect(clampStepLengthMeters(1.8)).toBe(1.0);
    expect(clampStepLengthMeters(Number.NaN)).toBe(0.7);
    expect(clampStepThreshold(0.3)).toBe(0.9);
    expect(clampStepThreshold(5.0)).toBe(2.5);
  });
});

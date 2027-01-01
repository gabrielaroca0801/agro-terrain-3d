/**
 * Utilidad HTTP con timeout estricto (6.5 s) encadenado a AbortSignal del llamador.
 * Distingue cancelación del usuario vs timeout de sonda.
 */

export const RADAR_PROBE_TIMEOUT_MS = 6500;

export class ProbeTimeoutError extends Error {
  constructor(ms: number) {
    super(`Tiempo de espera excedido (${ms} ms)`);
    this.name = 'ProbeTimeoutError';
  }
}

export function isCallerAbortError(err: unknown, parentSignal?: AbortSignal): boolean {
  if (parentSignal?.aborted) return true;
  return err instanceof Error && err.name === 'AbortError' && !(err instanceof ProbeTimeoutError);
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  parentSignal?: AbortSignal,
  timeoutMs = RADAR_PROBE_TIMEOUT_MS,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw Object.assign(new Error('Sonda cancelada'), { name: 'AbortError' });
  }

  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      mode: 'cors',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  } catch (err) {
    if (timedOut && !parentSignal?.aborted) {
      throw new ProbeTimeoutError(timeoutMs);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

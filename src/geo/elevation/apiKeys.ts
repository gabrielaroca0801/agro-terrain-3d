/**
 * Gestión segura de API keys opcionales ($0 / BYOK) para proveedores topográficos.
 * Prioridad:
 *   1. Clave propia guardada por el usuario en localStorage (modo BYOK).
 *   2. Variable de entorno Vite (.env.local -> VITE_MAPTILER_KEY / VITE_OPENTOPO_KEY).
 * Nunca imprime claves en console.log.
 */

export type ElevationApiService = 'maptiler' | 'opentopography';
export type ApiKeyStatus = 'byok' | 'env' | 'missing';

const STORAGE_KEYS: Record<ElevationApiService, string> = {
  maptiler: 'agro_maptiler_key',
  opentopography: 'agro_opentopo_key',
};

function readLocalStorageKey(service: ElevationApiService): string | null {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[service]);
    const trimmed = raw?.trim() ?? '';
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

function readEnvKey(service: ElevationApiService): string | null {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  if (!env) return null;
  const raw = service === 'maptiler' ? env.VITE_MAPTILER_KEY : env.VITE_OPENTOPO_KEY;
  const trimmed = raw?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Obtiene la API key activa para un servicio respetando prioridad BYOK -> .env.local.
 */
export function getApiKey(service: ElevationApiService): string | null {
  return readLocalStorageKey(service) ?? readEnvKey(service);
}

/**
 * Guarda una clave propia del usuario en localStorage (modo BYOK).
 * Si la cadena está vacía, limpia la clave de usuario.
 */
export function setUserApiKey(service: ElevationApiService, key: string): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  const trimmed = key.trim();
  try {
    if (!trimmed) {
      window.localStorage.removeItem(STORAGE_KEYS[service]);
    } else {
      window.localStorage.setItem(STORAGE_KEYS[service], trimmed);
    }
  } catch {
    // Ignorar errores de cuota o modo privado restringido
  }
}

/**
 * Elimina la clave BYOK del usuario (si existe clave en .env.local, volverá a usarse).
 */
export function clearUserApiKey(service: ElevationApiService): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }
  try {
    window.localStorage.removeItem(STORAGE_KEYS[service]);
  } catch {
    // Ignorar
  }
}

/**
 * Retorna el estado actual de la clave: 'byok' | 'env' | 'missing'.
 */
export function getApiKeyStatus(service: ElevationApiService): ApiKeyStatus {
  if (readLocalStorageKey(service)) return 'byok';
  if (readEnvKey(service)) return 'env';
  return 'missing';
}

/**
 * Indica si el proyecto tiene definida una clave de respaldo en variables de entorno (.env.local).
 */
export function hasEnvApiKey(service: ElevationApiService): boolean {
  return readEnvKey(service) !== null;
}

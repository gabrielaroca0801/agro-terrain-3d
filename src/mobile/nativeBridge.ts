/**
 * Puente Nativo Móvil para Capacitor Android (Bloque 10) con respaldo transparente en Web.
 * - Exportación y compartir archivos nativos (PDF binario en base64, DXF/GeoJSON/KML/CSV/ICS/JSON en UTF-8).
 * - GPS nativo de alta precisión con solicitud explícita de permisos (@capacitor/geolocation).
 * - Manejo del botón físico "Atrás" de Android y sincronización de barra de estado (@capacitor/app, @capacitor/status-bar).
 */

import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Geolocation } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';

export type NativeThemeMode = 'day' | 'graphite' | 'sunlight';

export interface NativeGpsPosition {
  lat: number;
  lng: number;
  accuracy: number;
}

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, '-').trim();
  return cleaned.length > 0 ? cleaned : 'agro-terrain-export.txt';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo codificar el archivo en base64.'));
    reader.readAsDataURL(blob);
  });
}

function triggerWebDownload(
  filename: string,
  data: Blob | string,
  mimeType: string,
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob =
    data instanceof Blob ? data : new Blob([data], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Centraliza la descarga / guardado de archivos en Web y APK Android.
 * - En Web: descarga estándar del navegador (`<a download>`).
 * - En APK Android: guarda en `Directory.Cache` con `@capacitor/filesystem` (base64 para Blob/PDF
 *   y UTF-8 para texto DXF/GeoJSON/KML/CSV/ICS/JSON) y abre la hoja nativa `@capacitor/share`.
 */
export async function saveOrShareFile(
  filename: string,
  dataBlobOrString: Blob | string,
  mimeType: string,
): Promise<{ mode: 'native-share' | 'web-download'; uri?: string }> {
  const safeName = sanitizeFilename(filename);

  if (!isNativePlatform()) {
    triggerWebDownload(safeName, dataBlobOrString, mimeType);
    return { mode: 'web-download' };
  }

  try {
    const isBinaryBlob = dataBlobOrString instanceof Blob;
    if (isBinaryBlob) {
      const base64Data = await blobToBase64(dataBlobOrString);
      await Filesystem.writeFile({
        path: safeName,
        data: base64Data,
        directory: Directory.Cache,
      });
    } else {
      await Filesystem.writeFile({
        path: safeName,
        data: dataBlobOrString,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
    }

    const { uri } = await Filesystem.getUri({
      path: safeName,
      directory: Directory.Cache,
    });

    await Share.share({
      title: safeName,
      text: `Exportado desde Agro Terrain 3D: ${safeName}`,
      url: uri,
      dialogTitle: `Guardar o compartir ${safeName}`,
    });

    return { mode: 'native-share', uri };
  } catch (err) {
    // Si el usuario cancela el diálogo de compartir en Android, no lanzar error fatal
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('cancel')) {
      return { mode: 'native-share' };
    }
    triggerWebDownload(safeName, dataBlobOrString, mimeType);
    return { mode: 'web-download' };
  }
}

/**
 * Obtiene la posición GPS de alta precisión usando `@capacitor/geolocation` en Android APK
 * (solicitando permisos nativos si es necesario) o `navigator.geolocation` en Web.
 */
export async function getNativeCurrentPosition(options?: {
  enableHighAccuracy?: boolean;
  timeout?: number;
}): Promise<NativeGpsPosition> {
  const enableHighAccuracy = options?.enableHighAccuracy ?? true;
  const timeout = options?.timeout ?? 10000;

  if (isNativePlatform()) {
    const perm = await Geolocation.requestPermissions();
    if (perm.location === 'denied' && perm.coarseLocation === 'denied') {
      throw new Error('Permiso de ubicación denegado en Android. Actívalo en Ajustes.');
    }
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy,
      timeout,
      maximumAge: 0,
    });
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy ?? 15,
    };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Tu navegador no soporta geolocalización (navigator.geolocation).');
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? 15,
        }),
      (err) =>
        reject(
          new Error(
            err.code === 1
              ? 'Permiso de ubicación denegado. Activa el GPS en el navegador.'
              : err.message || 'No se pudo obtener señal GPS. Intenta al aire libre.',
          ),
        ),
      { enableHighAccuracy, timeout, maximumAge: 0 },
    );
  });
}

/**
 * Inicia un muestreo continuo de GPS (ideal para promediar múltiples lecturas en campo)
 * usando `@capacitor/geolocation` en APK Android o `navigator.geolocation.watchPosition` en Web.
 * Devuelve una función asíncrona para detener el watcher de forma limpia.
 */
export async function startNativePositionWatch(
  onSample: (pos: NativeGpsPosition) => void,
  onError: (message: string) => void,
  options?: { enableHighAccuracy?: boolean; timeout?: number },
): Promise<() => void> {
  const enableHighAccuracy = options?.enableHighAccuracy ?? true;
  const timeout = options?.timeout ?? 10000;

  if (isNativePlatform()) {
    try {
      const perm = await Geolocation.requestPermissions();
      if (perm.location === 'denied' && perm.coarseLocation === 'denied') {
        onError('Permiso de ubicación denegado en Android. Actívalo en Ajustes.');
        return () => undefined;
      }
      const watchId = await Geolocation.watchPosition(
        { enableHighAccuracy, timeout, maximumAge: 0 },
        (pos, err) => {
          if (err) {
            onError(err.message || 'No se pudo obtener señal GPS. Intenta al aire libre.');
            return;
          }
          if (pos) {
            onSample({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracy: pos.coords.accuracy ?? 15,
            });
          }
        },
      );
      return () => {
        void Geolocation.clearWatch({ id: watchId });
      };
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Error iniciando GPS nativo.');
      return () => undefined;
    }
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    onError('Tu navegador no soporta geolocalización (navigator.geolocation).');
    return () => undefined;
  }

  const webWatchId = navigator.geolocation.watchPosition(
    (pos) =>
      onSample({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? 15,
      }),
    (err) =>
      onError(
        err.code === 1
          ? 'Permiso de ubicación denegado. Activa el GPS en el navegador.'
          : 'No se pudo obtener señal GPS. Intenta al aire libre.',
      ),
    { enableHighAccuracy, maximumAge: 0, timeout },
  );

  return () => {
    navigator.geolocation.clearWatch(webWatchId);
  };
}

/**
 * Sincroniza el color y estilo de iconos de la barra de estado Android acorde al tema activo.
 */
export async function syncNativeStatusBar(theme: NativeThemeMode): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    if (theme === 'graphite') {
      await StatusBar.setBackgroundColor({ color: '#181B19' });
      await StatusBar.setStyle({ style: Style.Dark });
    } else {
      await StatusBar.setBackgroundColor({ color: '#FFFFFF' });
      await StatusBar.setStyle({ style: Style.Light });
    }
  } catch {
    // Dispositivo/WebView sin soporte completo de StatusBar
  }
}

export interface NativeAppShellOptions {
  /**
   * Callback ejecutado al presionar el botón físico "Atrás" en Android.
   * Debe devolver `true` si cerró un modal o navegó a la vista principal;
   * si devuelve `false` (ya está en la vista raíz `Plano 2D`), se aplica doble toque para minimizar.
   */
  handleBackAction: () => boolean;
  onHintMinimize?: (message: string) => void;
}

/**
 * Inicializa el shell nativo Android: listener del botón físico "Atrás" con doble toque para minimizar.
 * Devuelve función de limpieza para `useEffect`.
 */
export function initNativeAppShell(options: NativeAppShellOptions): () => void {
  if (!isNativePlatform()) {
    return () => undefined;
  }

  let lastRootBackTs = 0;
  let removed = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  void CapApp.addListener('backButton', () => {
    const handled = options.handleBackAction();
    if (handled) {
      lastRootBackTs = 0;
      return;
    }

    const now = Date.now();
    if (now - lastRootBackTs < 2000) {
      lastRootBackTs = 0;
      void CapApp.minimizeApp();
    } else {
      lastRootBackTs = now;
      options.onHintMinimize?.('Presiona Atrás nuevamente para minimizar Agro Terrain.');
    }
  }).then((handle) => {
    if (removed) {
      void handle.remove();
    } else {
      listenerHandle = handle;
    }
  });

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove();
    }
  };
}

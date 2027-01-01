import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.agroterrain.app',
  appName: 'Agro Terrain 3D',
  webDir: 'dist',
  server: {
    // Contexto seguro HTTPS en WebView Android para habilitar cámara, sensores y GPS nativos
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: true,
  },
};

export default config;

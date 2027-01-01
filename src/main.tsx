import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'leaflet/dist/leaflet.css';
import './index.css';
import App from './App';
import { LanguageProvider } from './i18n';
import { ThemeProvider } from './theme';

interface CapacitorWindow {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

// Registrar Service Worker para uso offline PWA, evitando interferir cuando corre nativo en Capacitor
const isCapacitorNative = Boolean(
  typeof window !== 'undefined' &&
    (window as unknown as CapacitorWindow).Capacitor?.isNativePlatform?.(),
);

if (!isCapacitorNative) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </ThemeProvider>
  </StrictMode>,
);

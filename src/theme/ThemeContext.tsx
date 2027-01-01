import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { syncNativeStatusBar } from '../mobile';

export type AppTheme = 'day' | 'graphite' | 'sunlight';

const THEME_STORAGE_KEY = 'agro_terrain_theme_v1';

interface ThemeContextValue {
  theme: AppTheme;
  setTheme: (next: AppTheme) => void;
  cycleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): AppTheme {
  if (typeof window === 'undefined') return 'day';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'day' || raw === 'graphite' || raw === 'sunlight') {
      return raw;
    }
  } catch {
    // Modo privado o sin acceso a localStorage
  }
  return 'day';
}

const THEME_META_COLOR: Record<AppTheme, string> = {
  day: '#1E5631',
  graphite: '#181B19',
  sunlight: '#FFFFFF',
};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>(readInitialTheme);

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignorar fallo de cuota
    }
  }, []);

  const cycleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: AppTheme =
        prev === 'day' ? 'graphite' : prev === 'graphite' ? 'sunlight' : 'day';
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignorar fallo de cuota
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', THEME_META_COLOR[theme]);
    }
    void syncNativeStatusBar(theme);
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, cycleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme debe usarse dentro de ThemeProvider');
  }
  return ctx;
}

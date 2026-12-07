import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ThemeMode } from '../types/turbofetch';

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setMode: (next: ThemeMode) => void;
  cycleMode: () => void;
}

const STORAGE_KEY = 'turbofetch_theme_mode';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function resolveSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({
  initialServerTheme,
  onSyncTheme,
  children,
}: {
  initialServerTheme?: ThemeMode;
  onSyncTheme?: (mode: ThemeMode) => void;
  children: React.ReactNode;
}) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  const [systemPref, setSystemPref] = useState<'light' | 'dark'>(resolveSystemTheme);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPref(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Sync from server preference if user hasn't explicitly overridden locally
  useEffect(() => {
    if (!initialServerTheme) return;
    try {
      const localSaved = localStorage.getItem(STORAGE_KEY);
      if (!localSaved) {
        setModeState(initialServerTheme);
        localStorage.setItem(STORAGE_KEY, initialServerTheme);
      }
    } catch {
      // ignore
    }
  }, [initialServerTheme]);

  const resolvedTheme: 'light' | 'dark' = mode === 'system' ? systemPref : mode;

  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  const setMode = useCallback(
    (next: ThemeMode) => {
      setModeState(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore
      }
      onSyncTheme?.(next);
    },
    [onSyncTheme]
  );

  const cycleMode = useCallback(() => {
    const order: ThemeMode[] = ['light', 'dark', 'system'];
    const next = order[(order.indexOf(mode) + 1) % order.length];
    setMode(next);
  }, [mode, setMode]);

  return (
    <ThemeContext.Provider value={{ mode, resolvedTheme, setMode, cycleMode }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}

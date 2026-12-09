import React, { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import {
  shopkeeperLight,
  shopkeeperDark,
  type ThemeTokens,
} from '@printelyx/core';

export type Mode = 'light' | 'dark';

interface ThemeCtx {
  theme: ThemeTokens;
  mode: Mode;
  toggle: () => void;
  setMode: (m: Mode) => void;
}

const Ctx = createContext<ThemeCtx | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setMode] = useState<Mode>((system as Mode) ?? 'light');
  const toggle = () => setMode((m) => (m === 'light' ? 'dark' : 'light'));
  const value = useMemo<ThemeCtx>(
    () => ({
      theme: mode === 'dark' ? shopkeeperDark : shopkeeperLight,
      mode,
      toggle,
      setMode,
    }),
    [mode],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useTheme must be used within <ThemeProvider>');
  return ctx;
}

import { useEffect, useState } from 'react';

export type ThemeMode = 'day' | 'night' | 'auto';
const STORAGE_KEY = 'orion:theme';
const LEGACY_STORAGE_KEY = 'momentum:theme';

function parseStoredTheme(value: string | null): ThemeMode {
  if (value === 'day' || value === 'night' || value === 'auto') return value;
  if (value === 'light') return 'day';
  if (value === 'dark') return 'night';
  if (value === 'system') return 'auto';
  return 'auto';
}

function resolveTheme(mode: ThemeMode) {
  const isAuto = mode === 'auto';
  const theme = isAuto
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'night'
      : 'day'
    : mode;
  return { theme, dark: theme === 'night' };
}

function applyTheme(mode: ThemeMode) {
  const { theme, dark } = resolveTheme(mode);
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('light', !dark);
  const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
}

export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(() => {
    const stored = parseStoredTheme(localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY));
    return stored;
  });

  useEffect(() => {
    applyTheme(mode);
    localStorage.setItem(STORAGE_KEY, mode);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    if (mode !== 'auto') return;

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('auto');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [mode]);

  return { mode, setMode };
}
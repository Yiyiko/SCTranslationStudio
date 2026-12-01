import type { ThemeMode } from '../types/catalog';

export function resolveEffectiveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function applyThemeToDocument(mode: ThemeMode, auroraAccentHex?: string | null): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(mode);
  const root = document.documentElement;
  root.classList.toggle('dark', effective === 'dark');
  root.dataset.theme = effective;

  if (auroraAccentHex) {
    root.style.setProperty('--aurora-accent', auroraAccentHex);
  } else {
    root.style.removeProperty('--aurora-accent');
  }

  return effective;
}

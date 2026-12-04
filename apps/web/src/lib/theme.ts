import { useSyncExternalStore } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';
const KEY = 'iw-theme';
const listeners = new Set<() => void>();

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

let current: ThemePref = typeof window === 'undefined' ? 'system' : read();
const mq = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function resolveTheme(pref: ThemePref = current): 'light' | 'dark' {
  if (pref === 'system') return mq?.matches ? 'dark' : 'light';
  return pref;
}

function apply() {
  if (typeof document === 'undefined') return;
  const dark = resolveTheme() === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#1c1e24' : '#fbfaf8');
}

export function setTheme(pref: ThemePref) {
  current = pref;
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* storage unavailable */
  }
  apply();
  listeners.forEach((l) => l());
}

export function getTheme(): ThemePref {
  return current;
}

mq?.addEventListener('change', () => {
  if (current === 'system') {
    apply();
    listeners.forEach((l) => l());
  }
});
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      current = read();
      apply();
      listeners.forEach((l) => l());
    }
  });
  apply();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** React hook: [preference, resolved, setTheme]. */
export function useTheme() {
  const pref = useSyncExternalStore(subscribe, getTheme, () => 'system' as ThemePref);
  const resolved = useSyncExternalStore(subscribe, () => resolveTheme(), () => 'light' as const);
  return { theme: pref, resolved, setTheme } as const;
}

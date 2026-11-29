import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

type ThemePreference = 'light' | 'dark' | 'system';
const storageKey = 'finsight-theme';
const systemThemeQuery = '(prefers-color-scheme: dark)';

function normalizeTheme(value: string | null | undefined): ThemePreference {
  return value === 'dark' || value === 'light' ? value : 'system';
}

function applyTheme(preference: ThemePreference, systemDark: boolean) {
  const root = document.documentElement;
  root.dataset.themePreference = preference;
  root.dataset.theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
}

export function ThemeSelect() {
  const [preference, setPreference] = useState(() => normalizeTheme(document.documentElement.dataset.themePreference));
  const Icon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor;

  useEffect(() => {
    const systemTheme = window.matchMedia?.(systemThemeQuery);
    const syncSystemTheme = () => {
      applyTheme(normalizeTheme(document.documentElement.dataset.themePreference), systemTheme?.matches ?? false);
    };
    const syncSavedTheme = (event: StorageEvent) => {
      if (event.key !== storageKey && event.key !== null) return;
      const next = normalizeTheme(event.newValue);
      applyTheme(next, systemTheme?.matches ?? false);
      setPreference(next);
    };

    syncSystemTheme();
    systemTheme?.addEventListener('change', syncSystemTheme);
    window.addEventListener('storage', syncSavedTheme);
    return () => {
      systemTheme?.removeEventListener('change', syncSystemTheme);
      window.removeEventListener('storage', syncSavedTheme);
    };
  }, []);

  function changeTheme(next: ThemePreference) {
    applyTheme(next, window.matchMedia?.(systemThemeQuery).matches ?? false);
    setPreference(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // The current page can still use the preference when storage is unavailable.
    }
  }

  return (
    <label className="theme-select">
      <Icon aria-hidden="true" size={16} />
      <select aria-label="Color theme" value={preference} onChange={event => changeTheme(normalizeTheme(event.target.value))}>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}

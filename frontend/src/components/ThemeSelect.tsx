import { ChevronDown, Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

type ThemePreference = 'light' | 'dark' | 'system';
const storageKey = 'finsight-theme';
const systemThemeQuery = '(prefers-color-scheme: dark)';
const themeLabels = { system: 'System', light: 'Light', dark: 'Dark' } as const;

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

    const syncControls = () => setPreference(normalizeTheme(document.documentElement.dataset.themePreference));
    window.addEventListener('finsight-theme-change',syncControls);
    syncSystemTheme();
    systemTheme?.addEventListener('change', syncSystemTheme);
    window.addEventListener('storage', syncSavedTheme);
    return () => {
      systemTheme?.removeEventListener('change', syncSystemTheme);
      window.removeEventListener('storage', syncSavedTheme);
      window.removeEventListener('finsight-theme-change',syncControls);
    };
  }, []);

  function changeTheme(next: ThemePreference) {
    applyTheme(next, window.matchMedia?.(systemThemeQuery).matches ?? false);
    setPreference(next);
    window.dispatchEvent(new Event('finsight-theme-change'));
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // The current page can still use the preference when storage is unavailable.
    }
  }

  return (
    <label className="theme-select">
      <span className="theme-select-icon" aria-hidden="true"><Icon size={15} /></span>
      <span className="theme-select-label" aria-hidden="true">{themeLabels[preference]}</span>
      <ChevronDown className="theme-select-chevron" aria-hidden="true" size={14} />
      <select aria-label="Color theme" value={preference} onChange={event => changeTheme(normalizeTheme(event.target.value))}>
        {Object.entries(themeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  );
}

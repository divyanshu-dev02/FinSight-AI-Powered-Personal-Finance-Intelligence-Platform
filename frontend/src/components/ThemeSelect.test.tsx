import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemeSelect } from './ThemeSelect';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem('finsight-theme');
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themePreference;
});

it('tracks system changes and preserves an explicit theme choice', () => {
  const system = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => system);
  const { dataset } = document.documentElement;
  render(<ThemeSelect />);
  expect(dataset.theme).toBe('light');

  system.matches = true;
  act(() => system.dispatchEvent(new Event('change')));
  expect(dataset.theme).toBe('dark');

  const select = screen.getByRole('combobox', { name: 'Color theme' });
  fireEvent.change(select, { target: { value: 'light' } });
  expect(localStorage.getItem('finsight-theme')).toBe('light');
  expect(select).toHaveValue('light');
  expect(select.closest('label')?.querySelector('.theme-select-label')).toHaveTextContent('Light');
  act(() => system.dispatchEvent(new Event('change')));
  expect(dataset.theme).toBe('light');

  fireEvent.change(select, { target: { value: 'system' } });
  expect(dataset.theme).toBe('dark');
});

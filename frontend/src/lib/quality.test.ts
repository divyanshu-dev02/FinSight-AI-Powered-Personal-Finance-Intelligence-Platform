import { it, expect } from 'vitest';
import { resolveQuality } from './quality';

it('prioritizes reduced motion and supported features over high quality', () => {
  expect(resolveQuality('High quality', true, true, false)).toBe('flat');
  expect(resolveQuality('High quality', false, false, false)).toBe('balanced');
  expect(resolveQuality('Performance', false, true, false)).toBe('flat');
});

it('samples before increasing depth and scales down for slow frames or constrained devices', () => {
  expect(resolveQuality('Auto', false, true, false)).toBe('balanced');
  expect(resolveQuality('Auto', false, true, false, 16)).toBe('high');
  expect(resolveQuality('Auto', false, true, false, 40)).toBe('flat');
  expect(resolveQuality('Auto', false, true, true, 16)).toBe('flat');
});

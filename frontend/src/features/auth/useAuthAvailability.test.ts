import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useAuthAvailability } from './useAuthAvailability';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }));

const get = vi.mocked(api.get);

describe('useAuthAvailability', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    get.mockReset();
    vi.useRealTimers();
  });

  it('shows startup, then restores sign-in when the server responds', async () => {
    get.mockRejectedValueOnce(new Error('Server asleep'));
    get.mockResolvedValueOnce({ data: { success: true, data: { email: 'demo@example.test' } } });
    const { result } = renderHook(useAuthAvailability);

    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(result.current.availability.state).toBe('starting');

    await act(() => vi.advanceTimersByTimeAsync(4_200));
    expect(result.current.availability).toEqual({ state: 'ready', demoEmail: 'demo@example.test' });
  });

  it('allows a manual check after the retry window and supports deployments without a demo', async () => {
    get.mockRejectedValue(new Error('Server unavailable'));
    const { result } = renderHook(useAuthAvailability);

    await act(() => vi.advanceTimersByTimeAsync(211_000));
    expect(result.current.availability.state).toBe('unavailable');

    get.mockResolvedValueOnce({ data: { success: true, data: { email: null } } });
    await act(async () => result.current.retry());
    expect(result.current.availability).toEqual({ state: 'ready', demoEmail: null });
  });
});

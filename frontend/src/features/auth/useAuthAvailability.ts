import { useEffect, useState } from 'react';
import { api, type ApiResponse } from '@/lib/api';

export type AuthAvailability =
  | { state: 'checking' | 'starting' | 'unavailable' }
  | { state: 'ready'; demoEmail: string | null };

const STARTUP_WINDOW_MS = 210_000;

export function useAuthAvailability() {
  const [availability, setAvailability] = useState<AuthAvailability>({ state: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const deadline = Date.now() + STARTUP_WINDOW_MS;
    let timer: number | undefined;
    const messageTimer = window.setTimeout(() => setAvailability({ state: 'starting' }), 800);

    async function check() {
      try {
        const { data } = await api.get<ApiResponse<{ email: string | null }>>('/auth/demo', {
          signal: request.signal,
          timeout: Math.min(12_000, Math.max(1, deadline - Date.now())),
        });
        if (data?.success !== true || !data.data) throw new Error('Backend response unavailable');
        if (!request.signal.aborted) {
          window.clearTimeout(messageTimer);
          setAvailability({ state: 'ready', demoEmail: data.data.email });
        }
      } catch {
        if (request.signal.aborted) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) setAvailability({ state: 'unavailable' });
        else timer = window.setTimeout(() => void check(), Math.min(5_000, remaining));
      }
    }

    void check();
    return () => {
      request.abort();
      window.clearTimeout(messageTimer);
      window.clearTimeout(timer);
    };
  }, [attempt]);

  function retry() {
    setAvailability({ state: 'checking' });
    setAttempt((previous) => previous + 1);
  }

  return { availability, retry };
}

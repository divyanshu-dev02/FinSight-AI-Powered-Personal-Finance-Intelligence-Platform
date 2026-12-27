import type { ApiResponse } from '@/lib/api';

const labels = {
  provider: 'Waiting for the AI provider…',
  records: 'Looking up financial records…',
  checking: 'Checking the response…',
};

// Ignore incomplete lines and never surface intermediate content.
export function progressLabel(text: string) {
  const line = text
    .slice(0, text.lastIndexOf('\n') + 1)
    .trimEnd()
    .split('\n')
    .at(-1);
  if (!line) return;
  try {
    const { stage } = JSON.parse(line);
    if (Object.hasOwn(labels, stage)) return labels[stage as keyof typeof labels];
  } catch {
    /* A truncated response is handled at completion. */
  }
}

export class StreamRateLimit extends Error {
  constructor(readonly seconds: number) {
    super('Provider request limit reached');
  }
}

export function completeReply<T>(body: string | ApiResponse<T>) {
  if (typeof body !== 'string') return body.data;
  const last = JSON.parse(body.trimEnd().split('\n').at(-1) ?? '');
  if (last.status === 429) {
    throw new StreamRateLimit(Number(last.retry));
  }
  if (!last.success || typeof last.data?.answer !== 'string' || !Array.isArray(last.data.sources)) {
    throw new Error('Incomplete reply');
  }
  return last.data as T;
}

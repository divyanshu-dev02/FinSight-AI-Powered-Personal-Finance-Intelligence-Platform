import { expect, it } from 'vitest';
import { completeReply, progressLabel } from './stream';

it('only displays known completed events and requires a full final answer', () => {
  const progress = '{"stage":"records"}\n';
  expect(progressLabel(progress + '{"sta')).toContain('records');
  expect(progressLabel('{"stage":"private detail"}\n')).toBeUndefined();
  expect(() => completeReply(progress)).toThrow();
  expect(() => completeReply(progress + '{"status":429,"retry":"9"}')).toThrow();
  const data = { answer: '₹42', sources: [] };
  expect(completeReply(progress + JSON.stringify({ success: true, data }) + '\n')).toEqual(data);
});

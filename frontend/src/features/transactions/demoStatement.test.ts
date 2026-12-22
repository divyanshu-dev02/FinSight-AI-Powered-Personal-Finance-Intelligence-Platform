import { expect, it } from 'vitest';
import { demoStatement } from './demoStatement';

it('reconciles every demo wallet entry across a calendar year boundary', async () => {
  const file = demoStatement('2026-01-03T00:00:00Z');
  const csv = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
  const rows = csv.split('\n').slice(1).map(line => line.split(','));
  expect(rows).toHaveLength(8);
  expect(rows[0]?.[0]).toBe('2025-12-26');
  expect(rows[7]?.[0]).toBe('2026-01-02');
  const paise = (value: string | undefined) => Math.round(Number(value) * 100);
  let balance = paise(rows[0]?.[8]);
  expect(balance).toBe(200000);
  for (const row of rows) {
    expect(row).toHaveLength(10);
    expect(row[7]).toBe('INR');
    balance += paise(row[5]) - paise(row[4]);
    expect(balance).toBe(paise(row[6]));
  }
  expect(balance).toBe(181375);
  expect(balance).toBe(paise(rows[7]?.[9]));
});

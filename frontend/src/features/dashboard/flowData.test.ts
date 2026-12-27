import { expect, it } from 'vitest';
import { plotSeries, series } from './flowData';

it('uses a shared scale with zero between positive and negative net cash flow', () => {
  const periods = [
    { income: 30000n, expenses: 10000n },
    { income: 20000n, expenses: 20000n },
    { income: 10000n, expenses: 30000n },
  ];
  const plot = plotSeries(periods, 'Net');
  expect(plot.zero).toBe(50);
  expect(plot.lines[0]?.y).toEqual([0, 50, 100]);
  const trends = plotSeries(periods, 'Trends');
  expect(trends.lines[0]?.y[1]).toBe(trends.lines[1]?.y[1]);
  expect(trends.zero).toBe(100);
});

it('subtracts before projecting high precision values and handles flat or negative-only flow', () => {
  const base = 9999999999999999999n;
  const net = plotSeries(
    [
      { income: base, expenses: base + 1n },
      { income: base, expenses: base + 2n },
    ],
    'Net',
  );
  expect(net.zero).toBe(0);
  expect(net.lines[0]?.y).toEqual([50, 100]);
  expect(plotSeries([{ income: base, expenses: base }], 'Net').lines[0]?.y).toEqual([0]);
});

it('preserves empty months and exact totals on a leap-year date range', () => {
  const periods = series(
    [
      { date: '2024-01-31', income: '15.1234', expenses: '0', unassigned: 0 },
      { date: '2024-02-29', income: '5.0001', expenses: '12', unassigned: 1 },
      { date: '2024-04-01', income: '900', expenses: '10', unassigned: 0 },
    ],
    '2024-01-30',
    '2024-03-12',
    'Monthly',
  );
  expect(periods.map((p) => [p.from, p.to, p.income, p.expenses])).toEqual([
    ['2024-01-30', '2024-01-31', 151234n, 0n],
    ['2024-02-01', '2024-02-29', 50001n, 120000n],
    ['2024-03-01', '2024-03-12', 0n, 0n],
  ]);
});

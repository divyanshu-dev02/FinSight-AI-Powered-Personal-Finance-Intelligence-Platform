import { useQuery } from '@tanstack/react-query';
import { api, type ApiResponse } from '@/lib/api';
import { units } from '@/features/transactions/statementAnalysis';

type Point = { date: string; income: string; expenses: string; unassigned: number };
export type View = 'Monthly' | 'Weekly';
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const date = (s: string) => new Date(s + 'T00:00:00Z');
const offset = (s: string, n: number) => iso(new Date(+date(s) + n * 86400000));
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });
export function range(month: string, view: View) {
  const d = date(month + '-01');
  const end = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
  if (view === 'Monthly') d.setUTCMonth(d.getUTCMonth() - 5);
  return { start: iso(d), end };
}
export function series(points: Point[], start: string, end: string, view: View) {
  const output = [];
  const byDate = new Map(points.map((p) => [p.date, p]));
  for (let d = start; d <= end;) {
    const from = d;
    const next = date(d);
    if (view === 'Weekly') next.setUTCDate(next.getUTCDate() + 7);
    else next.setUTCMonth(next.getUTCMonth() + 1, 1);
    const last = offset(iso(next), -1);
    const to = last > end ? end : last;
    let income = 0n,
      expenses = 0n,
      missing = 0;
    for (; d <= to; d = offset(d, 1)) {
      const p = byDate.get(d);
      if (!p) continue;
      const plus = units(p.income),
        minus = units(p.expenses);
      if (plus === null || minus === null) throw Error('Amount outside supported precision');
      income += plus;
      expenses += minus;
      missing += p.unassigned;
    }
    output.push({
      from,
      to,
      income,
      expenses,
      missing,
      label:
        view === 'Monthly'
          ? monthName.format(date(from))
          : Number(from.slice(-2)) + ' ' + monthName.format(date(from)),
    });
  }
  return output;
}

export function useFlow(userId: string | undefined, currency: string, start: string, end: string) {
  return useQuery({
    queryKey: ['dashboard-summary', 'flow', userId, currency, start, end],
    queryFn: async ({ signal }) =>
      (
        await api.get<ApiResponse<Point[]>>('/dashboard/cash-flow', {
          params: { start, end, currency },
          signal,
        })
      ).data.data,
  });
}

export type PlotMode = 'Net' | 'Trends' | 'Columns';
type Period = { income: bigint; expenses: bigint };

// Project the exact bucket totals onto the chart only after subtracting in fixed point.
// Include zero even if every net amount has the same sign.
export function plotSeries(bars: Period[], mode: PlotMode) {
  const fields =
    mode === 'Net'
      ? [{ color: 'var(--plot-net)', values: bars.map((b) => b.income - b.expenses) }]
      : [
          { color: 'var(--in)', values: bars.map((b) => b.income) },
          { color: 'var(--out)', values: bars.map((b) => b.expenses) },
        ];
  const all = fields.flatMap((f) => f.values);
  const high = all.reduce((a, b) => (a > b ? a : b), 0n);
  const low = all.reduce((a, b) => (a < b ? a : b), 0n);
  const y = (value: bigint) => (100 * Number(high - value)) / Number(high - low || 1n);
  const lines = fields.map(({ color, values }) => ({ color, y: values.map(y) }));
  return { lines, zero: y(0n) };
}

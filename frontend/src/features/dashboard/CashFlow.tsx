import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, CalendarDays } from 'lucide-react';
import { api, type ApiResponse } from '@/lib/api';
import { formatDate } from '@/lib/utils';
import { Skeleton, Status, Switcher } from '@/components/Elements';
import { money, percentage, units } from '@/features/transactions/statementAnalysis';

type Point = { date: string; income: string; expenses: string; unassigned: number };
type View = 'Monthly' | 'Weekly';
const iso = (d: Date) => d.toISOString().slice(0, 10);
const date = (s: string) => new Date(s + 'T00:00:00Z');
const offset = (s: string, n: number) => iso(new Date(+date(s) + n * 86400000));
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });
function range(month: string, view: View) {
  const d = date(month + '-01');
  const end = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
  if (view === 'Monthly') d.setUTCMonth(d.getUTCMonth() - 5);
  return { start: iso(d), end };
}
function series(points: Point[], start: string, end: string, view: View) {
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
export function CashFlow({
  month,
  currency,
  userId,
}: {
  month: string;
  currency: string;
  userId?: string;
}) {
  const [view, setView] = useState<View>('Monthly');
  const [custom, setCustom] = useState<{ start: string; end: string }>();
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const { start, end } = custom ?? range(month, view);
  const data = useQuery({
    queryKey: ['dashboard-summary', 'flow', userId, currency, start, end],
    queryFn: async ({ signal }) =>
      (
        await api.get<ApiResponse<Point[]>>('/dashboard/cash-flow', {
          params: { start, end, currency },
          signal,
        })
      ).data.data,
  });
  const bars = useMemo(
    () => series(data.data ?? [], start, end, view),
    [data.data, start, end, view],
  );
  const max = bars.reduce(
    (m, b) => [b.income, b.expenses].reduce((a, n) => (n > a ? n : a), m),
    0n,
  );
  const selected = bars.find((b) => b.from === pick) ?? bars.at(-1)!;
  const query = new URLSearchParams({ from: selected.from, to: selected.to, unit: currency });
  const cash = (v: bigint) => money(v, currency);
  const span = formatDate(start) + ' – ' + formatDate(end);
  return (
    <section className="surface flow" aria-labelledby="flow-title">
      <div className="split">
        <h2 id="flow-title">Cash flow</h2>
        <Switcher
          label="Cash flow interval"
          values={['Monthly', 'Weekly'] as const}
          current={view}
          select={(v) => {
            setView(v);
            setPick('');
          }}
        />
      </div>
      <details className="interval">
        <summary>
          <CalendarDays size={14} />
          {span} · {currency}
        </summary>
        <form
          key={span}
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const start = String(fields.get('start')),
              end = String(fields.get('end'));
            if (
              !/^\d{4}-/.test(start) ||
              !/^\d{4}-/.test(end) ||
              end < start ||
              +date(end) - +date(start) > 365 * 86400000
            ) {
              setError('Select up to 366 days in chronological order.');
              return;
            }
            setError('');
            setPick('');
            setCustom({ start, end });
            e.currentTarget.closest('details')!.open = false;
          }}
        >
          <label>
            From
            <input
              name="start"
              type="date"
              required
              min="1001-01-01"
              defaultValue={start}
              max="9998-12-31"
            />
          </label>
          <label>
            To
            <input
              name="end"
              type="date"
              required
              min="1001-01-01"
              defaultValue={end}
              max="9998-12-31"
            />
          </label>
          <button className="action-button action-primary">Apply</button>
          <button
            type="button"
            className="action-button action-quiet"
            onClick={() => {
              setCustom(undefined);
              setPick('');
              setError('');
            }}
          >
            Reset
          </button>
          {error && <span role="alert">{error}</span>}
        </form>
      </details>
      {data.isPending ? (
        <Skeleton label="Loading cash flow" />
      ) : data.isError ? (
        <Status error retry={() => void data.refetch()}>
          Couldn’t load cash flow.
        </Status>
      ) : (
        <>
          <div className="flow-legend">
            <span>
              <i /> Income
            </span>
            <span>
              <i /> Expenses
            </span>
          </div>
          {max > 0n ? (
            <div className="flow-scroll">
              <div
                className="flow-bars"
                style={{
                  minWidth: Math.max(0, bars.length * (view === 'Weekly' ? 61 : 42)) + 'px',
                }}
              >
                {bars.map((b) => {
                  const caption =
                    formatDate(b.from) +
                    ' – ' +
                    formatDate(b.to) +
                    ' · Income ' +
                    cash(b.income) +
                    ' · Expenses ' +
                    cash(b.expenses) +
                    ' · Net ' +
                    cash(b.income - b.expenses);
                  return (
                    <button
                      key={b.from}
                      title={caption}
                      aria-label={caption}
                      aria-pressed={selected === b}
                      onClick={() => setPick(b.from)}
                    >
                      <span>
                        <i style={{ height: percentage(b.income, max) + '%' }} />
                        <i style={{ height: percentage(b.expenses, max) + '%' }} />
                      </span>
                      {b.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="flow-empty">
              No recorded cash flow for these dates. <Link to="/analyzer">Analyze a statement</Link>
            </div>
          )}
          <p className="muted">
            {formatDate(selected.from)} – {formatDate(selected.to)} · Excludes internal transfers
          </p>
          <div className="flow-reading" aria-live="polite">
            <Link to={'/transactions?' + query + '&type=INCOME'}>
              Income <ArrowUpRight size={13} />
              <b>{cash(selected.income)}</b>
            </Link>
            <Link to={'/transactions?' + query + '&type=EXPENSE'}>
              Expenses <ArrowUpRight size={13} />
              <b>{cash(selected.expenses)}</b>
            </Link>
            <div>
              Net cash flow<b>{cash(selected.income - selected.expenses)}</b>
            </div>
          </div>
          {selected.missing > 0 && (
            <Link
              className="flow-missing"
              to={'/transactions?' + query + '&unassigned=true&type=ACTIVITY'}
            >
              Review {selected.missing} uncategorized entries →
            </Link>
          )}
        </>
      )}
    </section>
  );
}

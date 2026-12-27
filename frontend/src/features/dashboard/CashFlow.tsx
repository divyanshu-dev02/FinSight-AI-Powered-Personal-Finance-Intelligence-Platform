import { chartHint } from '@/components/chartHint';
import { ChartArea } from '@/components/ChartArea';
import { memo, useMemo, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarDays } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import { Skeleton, Status, Switcher } from '@/components/Elements';
import { money, percentage } from '@/features/transactions/statementAnalysis';

import { date, range, series, useFlow, type View, type PlotMode, plotSeries } from './flowData';
import { FlowPlot } from './FlowPlot';

function watchTheme(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

export const CashFlow = memo(function CashFlow({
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
  const data = useFlow(userId, currency, start, end);
  const [chosen, setMode] = useState<PlotMode>();
  const dark = useSyncExternalStore(
    watchTheme,
    () => document.documentElement.dataset.theme === 'dark',
  );
  const mode = chosen ?? (dark ? 'Net' : 'Columns');
  const bars = useMemo(
    () =>
      series(data.data ?? [], start, end, view).map((b) => {
        const inflow = money(b.income, currency);
        const outflow = money(b.expenses, currency);
        const net = money(b.income - b.expenses, currency);
        return {
          ...b,
          hint: chartHint(formatDate(b.from) + ' – ' + formatDate(b.to), {
            Income: inflow,
            Expenses: outflow,
            'Net cash flow': net,
          }),
          caption: `${formatDate(b.from)} – ${formatDate(b.to)} · Income ${inflow} · Expenses ${outflow} · Net ${net}`,
        };
      }),
    [data.data, start, end, view, currency],
  );
  const max = bars.reduce(
    (m, b) => [b.income, b.expenses].reduce((a, n) => (n > a ? n : a), m),
    0n,
  );
  const plot = useMemo(() => plotSeries(bars, mode), [bars, mode]);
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
          <div className="flow-options">
            <div className="flow-legend">
              {mode === 'Net' ? (
                <span>
                  <i className="net-key" /> Net cash flow
                </span>
              ) : (
                <>
                  <span>
                    <i /> Income
                  </span>
                  <span>
                    <i /> Expenses
                  </span>
                </>
              )}
            </div>
            <Switcher
              label="Cash flow chart"
              values={['Net', 'Trends', 'Columns'] as const}
              current={mode}
              select={setMode}
            />
          </div>
          {max > 0n ? (
            <ChartArea className="flow-scroll">
              <div
                className="flow-bars"
                data-plot={mode}
                style={{
                  minWidth: Math.max(0, bars.length * (view === 'Weekly' ? 61 : 42)) + 'px',
                }}
              >
                {mode !== 'Columns' && <FlowPlot plot={plot} />}
                {bars.map((b, index) => {
                  return (
                    <button
                      key={b.from}
                      {...b.hint}
                      onKeyDown={(event) => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                        const next =
                          event.key === 'ArrowRight'
                            ? event.currentTarget.nextElementSibling
                            : event.currentTarget.previousElementSibling;
                        if (next instanceof HTMLButtonElement) {
                          event.preventDefault();
                          next.focus();
                          next.click();
                        }
                      }}
                      aria-label={b.caption}
                      aria-pressed={selected === b}
                      onClick={() => setPick(b.from)}
                    >
                      <span>
                        {mode === 'Columns' ? (
                          <>
                            <i style={{ height: percentage(b.income, max) + '%' }} />
                            <i style={{ height: percentage(b.expenses, max) + '%' }} />
                          </>
                        ) : (
                          plot.lines.map((line) => (
                            <span
                              key={line.color}
                              className="plot-dot"
                              aria-hidden
                              style={{ top: line.y[index] + '%', color: line.color }}
                            />
                          ))
                        )}
                      </span>
                      {b.label}
                    </button>
                  );
                })}
              </div>
            </ChartArea>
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
});

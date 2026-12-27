import { chartHint } from '@/components/chartHint';
import { ChartArea } from '@/components/ChartArea';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type ApiResponse } from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import type { FinancialAccount, FinancialSummary } from '@/types/finance';
import { PaperArt, Skeleton, Switcher } from '@/components/Elements';

const palette = ['#4169df', '#16a491', '#efad50', '#9173db', '#d7657c', '#7b91a7'].map(
  (color, i) => `var(--slice-${i + 1}, ${color})`,
);
export function Allocation({
  month,
  summary,
  pending,
}: {
  month: string;
  summary?: FinancialSummary;
  pending: boolean;
}) {
  const [view, setView] = useState<'Spending' | 'Accounts'>('Spending');
  const [expanded, setExpanded] = useState(false);
  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: async ({ signal }) =>
      (await api.get<ApiResponse<FinancialAccount[]>>('/accounts', { signal })).data.data,
  });
  const totals = new Map<string, number>();
  if (view === 'Accounts') {
    for (const account of accounts.data ?? []) {
      totals.set(
        account.currency,
        (totals.get(account.currency) ?? 0) + Math.abs(account.currentBalance),
      );
    }
  }
  const groups = summary?.categoryBreakdown ?? [];
  const total = summary?.totalExpense ?? 0;
  const remainder = Math.max(0, total - groups.reduce((t, g) => t + g.totalSpent, 0));
  const rows = groups.map((g) => ({ name: g.categoryName, id: g.categoryId, value: g.totalSpent }));
  if (remainder > 0.00005) rows.push({ name: 'Uncategorized', id: '', value: remainder });
  rows.sort((a, b) => b.value - a.value);
  const currency = summary?.currency ?? 'INR';
  const href = (id: string) =>
    '/transactions?spendingMonth=' +
    month +
    '&currency=' +
    currency +
    '&' +
    (id ? 'categoryId=' + id : 'unassigned=true');
  let running = 0;
  return (
    <section className="surface allocation">
      <div className="split">
        <h2>Breakdown</h2>
        <Switcher
          label="Breakdown"
          values={['Spending', 'Accounts'] as const}
          current={view}
          select={setView}
        />
      </div>
      {accounts.data?.length === 0 ? (
        <div className="journey">
          <PaperArt />
          <h3>Start with a financial account</h3>
          <p>
            Choose your currency, analyze a statement and review its entries before exploring your
            spending.
          </p>
          <Link className="action-button action-primary" to="/accounts">
            Add your first account
          </Link>
        </div>
      ) : view === 'Accounts' ? (
        <>
          <p className="muted my-3">Current balances · Share by currency and absolute balance</p>
          {accounts.isPending ? (
            <Skeleton label="Loading accounts" />
          ) : accounts.isError ? (
            <button onClick={() => void accounts.refetch()}>Retry accounts</button>
          ) : (
            <div className="distribution">
              {accounts.data.map((a, i) => {
                const sum = totals.get(a.currency) ?? 0;
                return (
                  <Link key={a.id} to={'/transactions?accountId=' + a.id} className="block mb-4">
                    <div className="split">
                      <span>{a.name}</span>
                      <b>{formatCurrency(a.currentBalance, a.currency)}</b>
                    </div>
                    <div className="mt-2 h-2 rounded bg-slate-100">
                      <div
                        className="h-full rounded"
                        style={{
                          width: (sum ? (100 * Math.abs(a.currentBalance)) / sum : 0) + '%',
                          background: palette[i % palette.length],
                        }}
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
          <Link className="panel-link" to="/accounts">
            Manage accounts →
          </Link>
        </>
      ) : pending ? (
        <Skeleton label="Loading categories" />
      ) : !summary ? (
        <p>Summary unavailable</p>
      ) : !total ? (
        <div className="journey">
          <PaperArt />
          <p>No {currency} expenses this month.</p>
          <Link className="panel-link" to="/transactions">
            Record a payment →
          </Link>
        </div>
      ) : (
        <>
          <ChartArea className="wheel">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              {rows.map((r, i) => {
                const pct = (r.value / total) * 100,
                  start = running;
                running += pct;
                return (
                  <Link key={r.id} to={href(r.id)} tabIndex={-1} aria-label={r.name}>
                    <circle
                      {...chartHint(r.name, {
                        Spent: formatCurrency(r.value, currency),
                        Share: pct.toFixed(1) + '%',
                      })}
                      pathLength="100"
                      cx="60"
                      cy="60"
                      r="51"
                      fill="none"
                      stroke={palette[i % palette.length]}
                      strokeWidth="13"
                      strokeDasharray={pct + ' 100'}
                      strokeDashoffset={-start}
                    />
                  </Link>
                );
              })}
            </svg>
            <div>
              <b>{rows.length}</b>
              <small>{rows.length === 1 ? 'Category' : 'Categories'}</small>
            </div>
          </ChartArea>
          {rows.slice(0, expanded ? rows.length : 4).map((r, i) => (
            <Link key={r.id} to={href(r.id)} className="slice">
              <i style={{ background: palette[i % palette.length] }} />
              <span>{r.name}</span>
              <small>{((r.value * 100) / total).toFixed(1)}%</small>
              <b>{formatCurrency(r.value, currency)}</b>
            </Link>
          ))}
          {rows.length > 4 && (
            <button className="panel-link mt-2" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Show less' : 'All ' + rows.length + ' categories'}
            </button>
          )}
        </>
      )}
    </section>
  );
}

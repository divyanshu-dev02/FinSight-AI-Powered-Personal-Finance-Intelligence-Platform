import { memo, useId, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ChartArea } from '@/components/ChartArea';
import { chartHint } from '@/components/chartHint';
import { money } from '@/features/transactions/statementAnalysis';
import { range, series, useFlow, type plotSeries } from './flowData';

function points(values: number[]) {
  return values.map((y, index) => ((index + 0.5) * 100) / values.length + ',' + y).join(' ');
}

export const FlowPlot = memo(function FlowPlot({ plot }: { plot: ReturnType<typeof plotSeries> }) {
  const id = useId();
  return (
    <svg className="flow-plot" aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--plot-violet)" stopOpacity=".44" />
          <stop offset="1" stopColor="var(--plot-indigo)" stopOpacity=".04" />
        </linearGradient>
      </defs>
      <line
        x2="100"
        y1={plot.zero}
        y2={plot.zero}
        stroke="var(--muted)"
        strokeOpacity=".6"
        vectorEffect="non-scaling-stroke"
      />
      {plot.lines.map(({ color, y }) => {
        const inset = 50 / y.length;
        const line = points(y);
        return (
          <g key={color}>
            {plot.lines.length === 1 && y.length > 1 && (
              <polygon
                points={
                  inset + ',' + plot.zero + ' ' + line + ' ' + (100 - inset) + ',' + plot.zero
                }
                fill={'url(#' + id + ')'}
              />
            )}
            <polyline
              points={line}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </svg>
  );
});

// Share the six-month cash flow request with the dashboard. Never infer historical
// balances or savings percentages from the current balance.
export function MetricTrend({
  month,
  userId,
  currency,
  field,
}: {
  month: string;
  userId?: string;
  currency: string;
  field: 'income' | 'expenses';
}) {
  const { start, end } = range(month, 'Monthly');
  const { data } = useFlow(userId, currency, start, end);
  const months = useMemo(
    () => (data ? series(data, start, end, 'Monthly') : []),
    [data, start, end],
  );
  const values = months.map((m) => m[field]);
  const peak = values.reduce((a, b) => (a > b ? a : b), 0n);
  if (!peak) return null;
  const label = field === 'income' ? 'Income' : 'Expenses';
  const query = new URLSearchParams({
    from: start,
    to: end,
    unit: currency,
    type: field === 'income' ? 'INCOME' : 'EXPENSE',
  });
  const amounts = Object.fromEntries(months.map((m) => [m.label, money(m[field], currency)]));
  return (
    <ChartArea className={'metric-spark ' + field}>
      <Link
        to={'/transactions?' + query}
        aria-label={label + ' transactions, ' + start + ' to ' + end}
        {...chartHint(label + ' · ' + start + ' – ' + end, amounts)}
      >
        <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none">
          <polyline
            points={points(values.map((n) => 100 - (100 * Number(n)) / Number(peak)))}
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
      </Link>
    </ChartArea>
  );
}

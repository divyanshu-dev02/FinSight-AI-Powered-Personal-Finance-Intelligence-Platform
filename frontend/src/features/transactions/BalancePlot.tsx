import { useMemo } from 'react';
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import type { Entry } from './statementAnalysis';

type Sample = { row: Entry; value: bigint };

// Convert to numbers for pixel coordinates only. Every displayed amount uses the original exact value.
export default function BalancePlot({
  balances,
  cash,
  day,
}: {
  balances: Sample[];
  cash: (n: bigint) => string;
  day: (r: Entry) => void;
}) {
  const data = useMemo(
    () =>
      balances.flatMap(({ row, value }, i) => {
        const point = { sample: { row, value }, y: Number(value), label: '#' + row.rowNumber };
        return i && balances[i - 1]!.row.rowNumber + 1 !== row.rowNumber
          ? [{ sample: null, y: null, label: '' }, point]
          : [point];
      }),
    [balances],
  );
  return (
    <div className="balance-plot" role="group" aria-label="Running balances in file order">
      <ResponsiveContainer width="100%" height={194} minWidth={0}>
        <LineChart
          data={data}
          accessibilityLayer
          margin={{ left: 14, right: 14, top: 10, bottom: 0 }}
          onClick={(s) => {
            const item = data[s.activeTooltipIndex ?? -1]?.sample;
            if (item) day(item.row);
          }}
        >
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            minTickGap={36}
            tick={{ fontSize: 11, fill: 'var(--muted)' }}
          />
          <ReferenceLine y={0} stroke="var(--muted)" strokeDasharray="3 4" />
          <Tooltip
            isAnimationActive={false}
            content={({ active, payload }) => {
              const sample: Sample | undefined = payload?.[0]?.payload?.sample;
              return active && sample ? (
                <div className="balance-hint">
                  #{sample.row.rowNumber} · {sample.row.date}
                  <br />
                  <strong>{cash(sample.value)}</strong>
                </div>
              ) : null;
            }}
          />
          <Line
            type="linear"
            dataKey="y"
            stroke="var(--blue)"
            strokeWidth={2}
            dot={balances.length < 60 ? { r: 2 } : false}
            isAnimationActive={false}
            connectNulls={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

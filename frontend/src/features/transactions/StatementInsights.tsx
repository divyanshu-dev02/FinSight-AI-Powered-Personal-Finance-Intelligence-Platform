import { chartHint } from '@/components/chartHint';
import { ChartArea } from '@/components/ChartArea';
import { lazy, Suspense, useMemo, useState } from 'react';
import {
  fraction,
  money,
  percentage,
  summarize,
  signed,
  figure,
  type Entry,
  type Filters,
} from './statementAnalysis';

const BalancePlot = lazy(() => import('./BalancePlot'));
export type Reconciliation = {
  status: string;
  opening?: string;
  closing?: string;
  expected?: string;
  compared: number;
  observedCredits?: string;
  observedDebits?: string;
  observedClosing?: string;
  failed?: number;
  unreadable?: number;
  difference?: string;
};
export function StatementQuality({
  rows,
  rec,
  currency,
  message,
}: {
  rows: Entry[];
  rec: Reconciliation;
  currency: string;
  message: string;
}) {
  const fields = rows[0]?.source?.fields;
  const pages = new Set(rows.map((r) => r.source?.page).filter(Boolean)).size;
  const gap = signed(rec.difference);
  const check = rec.status === 'PARTIAL' || rec.status === 'MISMATCH';
  return (
    <div className="space-y-2 text-sm">
      <div className="quality-grid">
        {[
          ['Entries', rows.length],
          ['Needs review', rows.filter((r) => r.validationError || r.duplicate).length],
          ['Duplicates to check', rows.filter((r) => r.duplicate).length],
          ['Failed', rows.filter((r) => r.failed).length],
          ['Opening', figure(rec.opening, currency)],
          ['Closing', figure(rec.closing, currency)],
        ].map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <strong className="break-words">{fields?.bank || 'Account activity'}</strong>
        <span className="text-xs text-slate-600">
          {[fields?.accountType, currency, pages && pages + ' pages', rows.length + ' entries']
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <div
        className={
          'rounded-xl border p-3 ' +
          (check ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-gray-200 bg-slate-50')
        }
      >
        <strong>{message}</strong>
        {gap !== null && gap !== 0n && (
          <p className="mt-1 text-xs">
            The amounts read from the file give a closing balance{' '}
            {money(gap < 0n ? -gap : gap, currency)} {gap < 0n ? 'below' : 'above'} the reported
            close. Check the original before importing.
          </p>
        )}
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold">
            Check the whole statement · {rec.compared} balance comparisons
          </summary>
          <p className="my-2 text-xs">
            Includes readable amounts held for review. The filtered report below excludes them.
          </p>
          {(
            [
              ['Opening', rec.opening],
              ['+ Credits read', rec.observedCredits],
              ['− Debits read', rec.observedDebits],
              ['Calculated close', rec.observedClosing],
              ['Reported close', rec.closing],
              ['Difference', rec.difference],
            ] as const
          ).map(([label, amount]) => (
            <div
              key={label}
              className="flex flex-wrap justify-between gap-1 border-t border-current/10 py-1 tabular-nums"
            >
              <span>{label}</span>
              <b>{figure(amount, currency)}</b>
            </div>
          ))}
          {!!rec.unreadable && (
            <p>{rec.unreadable} unresolved amounts or directions prevent a full comparison.</p>
          )}
        </details>
      </div>
    </div>
  );
}

type Props = {
  tab: string;
  rows: Entry[];
  currency: string;
  update: (patch: Partial<Filters>) => void;
  filters: Filters;
};
const panel = 'rounded-xl border border-gray-200 p-4';
const summary = 'cursor-pointer font-bold';
const item = 'block w-full rounded-lg px-2 py-2 text-left hover:bg-slate-50';
const normalize = (v: string) => v.trim().toLowerCase();

export function StatementInsights({ tab, rows, currency, filters, update }: Props) {
  const [balanceStart, setBalanceStart] = useState(0);
  const [mixPage, setMixPage] = useState(0);
  const [dayPage, setDayPage] = useState(0);
  const [kind, setKind] = useState('');
  const [count, setCount] = useState(false);
  const [selected, setSelected] = useState('');
  const cash = (v: bigint) => money(v, currency);
  const data = useMemo(() => {
    const report = summarize(rows, 0n);
    const creditRails = new Map<string, { amount: bigint; count: number }>();
    const days = new Map<string, number>();
    const composition = new Map<string, Map<string, bigint>>();
    const flow = new Map<string, bigint>();
    const people = new Map<string, Entry[]>();
    const balances: { row: Entry; value: bigint }[] = [];
    for (const r of rows) {
      if (!r.date || r.amount === null || !r.direction) continue;
      days.set(r.date, (days.get(r.date) ?? 0) + 1);
      const v = signed(r.source?.balance);
      if (v !== null) balances.push({ row: r, value: v });
      const party = r.narration?.counterparty || r.merchant;
      if (party && r.payee) {
        const key = normalize(r.payee);
        if (!people.has(key)) people.set(key, []);
        people.get(key)!.push(r);
      }
      const kind = r.reversal
        ? 'Refunds and reversals'
        : r.possibleTransferId || r.transfer
          ? 'Possible transfers'
          : /\b(emi|loan|repayment)\b/i.test(r.description ?? '')
            ? 'Loan-related'
            : r.channel === 'ATM'
              ? 'Cash withdrawals'
              : r.uncategorized
                ? 'Unclassified'
                : r.direction === 'DEBIT'
                  ? 'Categorized debits'
                  : 'Categorized credits';
      const movement = (r.direction === 'DEBIT' ? 'Out · ' : 'In · ') + kind;
      flow.set(movement, (flow.get(movement) ?? 0n) + r.amount);
      if (r.direction !== 'DEBIT') {
        const rail = creditRails.get(r.channel) ?? { amount: 0n, count: 0 };
        rail.amount += r.amount;
        rail.count++;
        creditRails.set(r.channel, rail);
        continue;
      }
      const m = r.date.slice(0, 7);
      if (!composition.has(m)) composition.set(m, new Map());
      const groups = composition.get(m)!;
      groups.set(r.group, (groups.get(r.group) ?? 0n) + r.amount);
    }
    return { report, days, composition, people, balances, flow, creditRails };
  }, [rows]);
  const { report, days, composition, people, balances, flow, creditRails } = data;
  const parties = [...people]
    .filter(([, v]) => !kind || (v[0]?.narration?.type ?? 'Unknown') === kind)
    .sort((a, b) => b[1].length - a[1].length);
  const profile = people.get(selected || normalize(filters.payee));
  const stats = profile && summarize(profile, 0n);
  const peak = Math.max(1, ...days.values());
  const frequency = report.channels.slice().sort((a, b) => b.count - a.count);
  const min = balances.reduce((a, b) => (a < b.value ? a : b.value), 0n);
  const day = (r: Entry) => update({ from: r.date, to: r.date });
  const dayKeys = [...days.keys()].sort();
  const dayOffset = Math.min(dayPage, Math.max(0, Math.ceil(days.size / 60) - 1));
  const firstBalance = Math.min(balanceStart, Math.max(0, Math.ceil(balances.length / 40) - 1));
  const mixOffset = Math.min(mixPage, Math.max(0, Math.ceil(composition.size / 6) - 1));
  return (
    <>
      {tab === 'People & merchants' && (
        <details open className={panel}>
          <summary className={summary}>People &amp; businesses</summary>
          <p className="my-2 text-xs text-slate-600">
            Grouped by displayed name and available payment address. Similar names may belong to
            different people.
          </p>
          <label className="my-3 flex flex-wrap items-center gap-2">
            Counterparty type
            <select
              className="rounded border bg-white px-3"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setSelected('');
              }}
            >
              <option value="">All types</option>
              {[
                ...new Set([...people.values()].map((g) => g[0]?.narration?.type ?? 'Unknown')),
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          {!parties.length && (
            <p>No named counterparties. Search the original transaction descriptions.</p>
          )}
          {profile && stats && (
            <div className="mb-3 space-y-2 rounded-xl bg-slate-50 p-3">
              <strong className="block break-all">{profile[0]!.payee}</strong>
              <p className="text-xs">
                {profile[0]!.narration?.type} · {profile.length} entries ·{' '}
                {[...new Set(profile.map((r) => r.channel))].join(', ')}
              </p>
              <p>
                Sent {cash(stats.debits)} · Received {cash(stats.credits)} · Net {cash(stats.net)}
              </p>
              <p>
                Mean payment size{' '}
                {cash(fraction(stats.credits + stats.debits, BigInt(profile.length)))}
              </p>
              {!!stats.debitCount && (
                <p>Average sent {cash(fraction(stats.debits, BigInt(stats.debitCount)))}</p>
              )}
              <div className="flex flex-wrap gap-3">
                {(['', 'CREDIT', 'DEBIT'] as const).map((d) => (
                  <button
                    type="button"
                    className="py-2 font-medium text-blue-700"
                    key={d}
                    onClick={() => update({ payee: profile[0]!.payee, direction: d })}
                  >
                    {d === 'CREDIT' ? 'Incoming' : d ? 'Outgoing' : 'All payments'}
                  </button>
                ))}
              </div>
              {stats.months.map((m) => (
                <button
                  className={item}
                  type="button"
                  key={m.name}
                  onClick={() => update({ month: m.name, payee: profile[0]!.payee })}
                >
                  {m.name} · In {cash(stats.incoming.get(m.name)?.total ?? 0n)} · Out{' '}
                  {cash(m.total)}
                </button>
              ))}
              <p className="text-xs">
                {stats.recurring.length ? 'Possible monthly pattern · ' : ''}Recent entries
              </p>
              {profile
                .slice()
                .sort((a, b) => b.date!.localeCompare(a.date!))
                .slice(0, 3)
                .map((r) => (
                  <button
                    type="button"
                    className={item}
                    key={r.rowNumber}
                    onClick={() => update({ payee: r.payee, from: r.date, to: r.date })}
                  >
                    {r.date} · #{r.rowNumber} · {r.direction} {cash(r.amount!)}
                  </button>
                ))}
            </div>
          )}
          <div className="max-h-64 overflow-auto">
            {parties.slice(0, 100).map(([key, group]) => (
              <button className={item} type="button" key={key} onClick={() => setSelected(key)}>
                <span className="flex flex-wrap justify-between gap-1">
                  <b className="break-all">{group[0]!.payee}</b>
                  <span>{group.length} payments</span>
                </span>
                <span
                  className="mt-1 block h-1.5 rounded-full bg-blue-600"
                  style={{
                    width: percentage(BigInt(group.length), BigInt(parties[0]![1].length)) + '%',
                  }}
                />
              </button>
            ))}
          </div>
          {parties.length > 100 && <p>Showing 100 most frequent names. Search to narrow down.</p>}
        </details>
      )}
      {tab === 'Spending' && (
        <details open className={panel}>
          <summary className={summary}>Payment activity &amp; channels</summary>
          <div className="my-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {[...flow].map(([k, v]) => (
              <span key={k}>
                {k} <b>{cash(v)}</b>
              </span>
            ))}
          </div>
          {frequency.length > 0 && (
            <>
              <p>
                Most frequent debit channel · {frequency[0]!.name} ({frequency[0]!.count})
              </p>
              <button
                type="button"
                className="py-2 font-medium text-blue-700"
                onClick={() => setCount(!count)}
              >
                Show by {count ? 'amount' : 'count'}
              </button>
              {(count ? frequency : report.channels).map((b) => (
                <button
                  type="button"
                  key={b.name}
                  className={item}
                  onClick={() => update({ channel: b.name, direction: 'DEBIT' })}
                >
                  {b.name} · {count ? b.count : cash(b.total)}
                  <span
                    className="mt-1 block h-1.5 rounded bg-blue-600"
                    style={{
                      width:
                        percentage(
                          count ? BigInt(b.count) : b.total,
                          count ? BigInt(report.debitCount) : report.debits,
                        ) + '%',
                    }}
                  />
                </button>
              ))}
            </>
          )}
          {!!creditRails.size && (
            <>
              <h5 className="my-2 font-semibold">Incoming payments by channel</h5>
              {[...creditRails].map(([name, rail]) => (
                <button
                  key={name}
                  className={item}
                  type="button"
                  onClick={() => update({ channel: name, direction: 'CREDIT' })}
                >
                  {name} · {rail.count} received · {cash(rail.amount)}
                  <span
                    className="mt-1 block h-1.5 rounded bg-emerald-600"
                    style={{ width: percentage(rail.amount, report.credits) + '%' }}
                  />
                </button>
              ))}
            </>
          )}
          {days.size > 1 && (
            <>
              <h5 className="my-2 font-semibold">Entries by active day</h5>
              <ChartArea className="flex max-h-48 flex-wrap gap-1 overflow-auto">
                {[...days]
                  .sort()
                  .slice(dayOffset * 60, dayOffset * 60 + 60)
                  .map(([date, n]) => (
                    <button
                      type="button"
                      key={date}
                      aria-label={date + ' · ' + n + ' entries'}
                      {...chartHint(date, { Entries: String(n) })}
                      onClick={() => update({ from: date, to: date })}
                      className="rounded-md bg-blue-600 px-2 py-2 text-xs text-white"
                      style={{
                        backgroundColor: 'rgb(29 78 216 / ' + (0.85 + (0.15 * n) / peak) + ')',
                      }}
                    >
                      {date.slice(5)} · {n}
                    </button>
                  ))}
              </ChartArea>
            </>
          )}
          {dayKeys.length > 60 && (
            <div className="split">
              <button disabled={!dayOffset} onClick={() => setDayPage(dayOffset - 1)}>
                Earlier days
              </button>
              <button
                disabled={(dayOffset + 1) * 60 >= days.size}
                onClick={() => setDayPage(dayOffset + 1)}
              >
                Later days
              </button>
            </div>
          )}
        </details>
      )}
      {tab === 'Overview' && balances.length > 1 && (
        <details open className={panel}>
          <summary className={summary}>Running balance</summary>
          <p className="mt-2 text-xs text-slate-600">
            Printed balances in file order. Gaps indicate missing, filtered or excluded rows. Choose
            a point to inspect its day.
          </p>
          <Suspense
            fallback={
              <div style={{ height: 194 }} role="status">
                Loading balance chart…
              </div>
            }
          >
            <BalancePlot balances={balances} day={day} cash={cash} />
          </Suspense>
          <div className="split text-xs my-2">
            <span>
              First {cash(balances[0]!.value)} · Last {cash(balances.at(-1)!.value)}{' '}
              {min < 0n && '· Negative balance ' + cash(min)}
            </span>
            {balances.length > 40 && (
              <>
                <button disabled={!firstBalance} onClick={() => setBalanceStart(firstBalance - 1)}>
                  Previous balances
                </button>
                <button
                  disabled={(firstBalance + 1) * 40 >= balances.length}
                  onClick={() => setBalanceStart(firstBalance + 1)}
                >
                  Next balances
                </button>
              </>
            )}
          </div>
          <div key={firstBalance} className="max-h-36 overflow-auto">
            {balances.slice(firstBalance * 40, firstBalance * 40 + 40).map(({ row, value }) => (
              <button type="button" className={item} key={row.rowNumber} onClick={() => day(row)}>
                #{row.rowNumber} · {row.date} · {cash(value)}
              </button>
            ))}
          </div>
        </details>
      )}
      {tab === 'Spending' && composition.size > 1 && (
        <details open className={panel}>
          <summary className={summary}>Monthly debit mix</summary>
          {composition.size > 6 && (
            <div className="split my-3">
              <button disabled={!mixOffset} onClick={() => setMixPage(mixOffset - 1)}>
                Earlier months
              </button>
              <button
                disabled={(mixOffset + 1) * 6 >= composition.size}
                onClick={() => setMixPage(mixOffset + 1)}
              >
                Later months
              </button>
            </div>
          )}
          {[...composition]
            .sort()
            .slice(mixOffset * 6, mixOffset * 6 + 6)
            .map(([month, groups]) => {
              const total = [...groups.values()].reduce((a, b) => a + b, 0n);
              return (
                <div className="my-3" key={month}>
                  <strong>{month}</strong>
                  <ChartArea className="my-2 flex h-3 overflow-hidden rounded-full">
                    {[...groups].map(([group, v]) => (
                      <button
                        key={group}
                        type="button"
                        style={{
                          width: percentage(v, total) + '%',
                          backgroundColor:
                            'hsl(' +
                            ([...group].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 0) % 360) +
                            ' 60% 50%)',
                        }}
                        aria-label={group + ' ' + cash(v)}
                        {...chartHint(group, { [month]: cash(v), Share: percentage(v, total) + '%' })}
                        onClick={() => update({ month, group, direction: 'DEBIT' })}
                      />
                    ))}
                  </ChartArea>
                  {[...groups].map(([group, v]) => (
                    <button
                      type="button"
                      className={item}
                      key={group}
                      onClick={() => update({ month, group, direction: 'DEBIT' })}
                    >
                      {group} · {cash(v)} · {percentage(v, total)}%
                    </button>
                  ))}
                </div>
              );
            })}
        </details>
      )}
    </>
  );
}

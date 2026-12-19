import { useMemo, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowDownLeft, ArrowUpRight, Printer, Search, SlidersHorizontal, X } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import { defaults, fraction, money, percentage, summarize, units } from './statementAnalysis';
import type { Bucket, Entry, Filters } from './statementAnalysis';
import './statementReport.css';

interface Props {
  rows: Entry[];
  matches: Entry[];
  currency: string;
  filters: Filters;
  update: (patch: Partial<Filters>) => void;
  error: string;
  balanceMessage?: string;
}

const field = 'min-w-0 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900';
const colors = ['blue', 'teal', 'violet', 'amber', 'cyan', 'other'];
const focusNames = { small: 'All small debits', tea: 'Tea & coffee', transfers: 'Possible transfers' };
const reviews = { errors: 'Errors', matches: 'Possible duplicates', uncategorized: 'Uncategorized' };
const monthDate = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit' });
// Compact mobile labels are approximate. The accessible label and drill-down retain all digits.
function compactAmount(amount: bigint) {
  if (amount < 10000n && amount > 0n) return '<1';
  for (const [size, suffix] of [[10000000000n, 'M'], [10000000n, 'k']] as const) {
    if (amount >= size) {
      const tenths = fraction(amount * 10n, size);
      return (tenths / 10n).toString() + (tenths % 10n ? '.' + tenths % 10n : '') + suffix;
    }
  }
  return fraction(amount, 10000n).toString();
}
const monthLabel = (name: string) => monthDate.format(new Date(name + '-01T00:00:00'));

function Breakdown({ title, buckets, total, select, currency }: {
  title: string; buckets: Bucket[]; total: bigint; select: (name: string) => void; currency: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!buckets.length) return null;
  return (
    <section className="min-w-0">
      <h5 className="mb-2 text-sm font-bold">{title}</h5>
      <div className={expanded ? 'max-h-72 overflow-y-auto' : ''}>
        {buckets.slice(0, expanded ? 100 : 5).map(({ name, total: amount, count }, index) => (
          <button key={name} type="button" className="block w-full rounded-lg p-2 text-left hover:bg-gray-50"
            onClick={() => select(name)}>
            <span className="flex flex-wrap items-baseline justify-between gap-1">
              <span className="min-w-0 truncate font-medium" title={name}>{name}</span>
              <strong className="break-all">{money(amount, currency)}</strong>
            </span>
            <span className="mt-1 flex items-center gap-3 text-xs text-slate-600">
              <span className="h-1.5 flex-1 rounded-full bg-gray-100">
                <span className="block h-full rounded-full" style={{ width: percentage(amount, total) + '%',
                  backgroundColor: 'var(--chart-' + colors[index % colors.length] + ')' }} />
              </span>
              {count} {count === 1 ? 'entry' : 'entries'} · {percentage(amount, total)}%
            </span>
          </button>
        ))}
      </div>
      {buckets.length > 5 && <button type="button" className="p-2 font-medium text-blue-700" onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show less' : 'Show top ' + Math.min(100, buckets.length)}
      </button>}
      {expanded && buckets.length > 100 && <p>Search to find other entries.</p>}
    </section>
  );
}

export function StatementReport({ rows, matches, currency, filters, update, error, balanceMessage }: Props) {
  const [printing, setPrinting] = useState(false);
  const threshold = units(filters.threshold) ?? 0n;
  const report = useMemo(() => summarize(matches, threshold), [matches, threshold]);
  const { debits, credits, net, months, small, debitCount, creditCount, flagged } = report;
  const valid = debitCount + creditCount;
  const max = months.reduce((largest, month) => largest > month.total ? largest : month.total, 0n);
  const cash = (value: bigint) => money(value, currency);
  const errors = rows.filter(row => row.validationError).length;
  const existing = rows.filter(row => row.duplicateReason === 'EXISTING').length;
  const repeated = rows.filter(row => row.duplicateReason === 'IN_FILE').length;
  const period = valid ? formatDate(report.first) + ' – ' + formatDate(report.last) : '';
  const chips = [
    { key: 'month', name: filters.month && monthLabel(filters.month) },
    { key: 'group', name: filters.group },
    { key: 'payee', name: filters.payee },
    { key: 'focus', name: filters.focus && focusNames[filters.focus] },
    { key: 'review', name: filters.review && reviews[filters.review] },
  ].filter(item => item.name);
  const range = [filters.from && 'From ' + filters.from, filters.to && 'To ' + filters.to,
    filters.minimum && 'Min ' + filters.minimum, filters.maximum && 'Max ' + filters.maximum].filter(Boolean);
  const labels = [filters.search && 'Search “' + filters.search + '”', filters.direction, ...range,
    ...chips.map(chip => chip.name)].filter(Boolean);
  const scope = filters.proposed ? 'Proposed import' : 'Statement';
  const idea = small.get('tea') ?? (small.has('transfers') ? undefined : small.get('small'));
  const repeatedPayee = report.payees.find(item => item.count > 1);
  const tip = idea && idea.total >= 5n
    ? 'If you reduced ' + (idea.name === 'tea' ? 'these tea & coffee payments' : 'these small payments')
      + ' by 20%, you would keep about ' + cash(fraction(idea.total, 5n)) + ' over the same period.'
    : '';
  const skippingAllMatches = filters.proposed && repeated + existing > 0 && !rows.some(row => row.duplicate && row.included);
  const quality = [
    errors > 0 && (errors === 1 ? '1 invalid row excluded' : errors + ' invalid rows excluded'),
    flagged > 0 && (flagged === 1 ? '1 possible duplicate included' : flagged + ' possible duplicates included'),
    skippingAllMatches && 'All flagged matches excluded',
  ].filter(Boolean).join(' · ');
  const leading = report.groups[0];
  const mainFinding = leading && leading.name !== 'Uncategorized'
    ? 'Largest group · ' + leading.name + ' · ' + percentage(leading.total, debits) + '% of money out (' + cash(leading.total) + ').'
    : leading ? 'Review uncategorized payments first. They account for ' + percentage(leading.total, debits) + '% of money out.' : '';
  const note = 'Debits include transfers and withdrawals. Credits can include refunds. Estimated groups use keywords and are never saved automatically.';
  function print() {
    flushSync(() => setPrinting(true));
    try { window.print(); } finally { setPrinting(false); }
  }

  return (
    <section aria-label="Statement analysis" className="space-y-3 text-sm tabular-nums sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-gray-100 p-1">
          {['Statement', 'Proposed import'].map((label, i) => (
            <button type="button" key={label} aria-pressed={scope === label}
              onClick={() => update({ proposed: i === 1, review: '' })}
              className={'rounded-lg px-3 py-2 text-xs font-semibold ' + (scope === label ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600')}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="action-button action-secondary" disabled={!valid} aria-label="Print / Save PDF" onClick={print}>
          <Printer size={16} aria-hidden="true" /><span className="hidden sm:inline">Print / Save PDF</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-48">
          <Search size={16} className="absolute left-3 top-3 text-gray-500" aria-hidden="true" />
          <input className={field + ' pl-9'} aria-label="Search payments" placeholder="Search payments or categories" type="search"
            value={filters.search} onChange={e => update({ search: e.target.value })} />
        </label>
        <select aria-label="Payment direction" className={field + ' !w-auto grow sm:grow-0'} value={filters.direction}
          onChange={e => update({ direction: e.target.value as Filters['direction'] })}>
          <option value="">Both directions</option><option value="DEBIT">Debits</option><option value="CREDIT">Credits</option>
        </select>
        <button type="button" className="px-2 py-2 text-blue-700 hover:underline" onClick={() => update(defaults)}>Reset filters</button>
      </div>
      <details className="rounded-xl border border-gray-200 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-gray-700">
          <SlidersHorizontal className="mx-1 inline" size={14} aria-hidden="true" /> Dates & amounts · {currency}
          {range.length > 0 && ' · ' + range.join(' · ')}
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {(['from', 'to', 'minimum', 'maximum'] as const).map((key, i) => (
            <label key={key} className="min-w-0">{['From', 'To', 'Minimum', 'Maximum'][i]}
              <input className={field + ' mt-1'} type={i < 2 ? 'date' : 'text'} inputMode={i >= 2 ? 'decimal' : undefined}
                value={filters[key]} onChange={e => update({ [key]: e.target.value })} />
            </label>
          ))}
        </div>
      </details>
      {!!chips.length && <div className="flex flex-wrap gap-2">{chips.map(chip => (
        <button type="button" key={chip.key} className="inline-flex max-w-full items-center gap-2 rounded-full bg-blue-50 px-3 py-2 text-xs text-blue-700"
          onClick={() => update({ [chip.key]: '' })}><span className="truncate">{chip.name}</span><X size={14} aria-label="Remove" /></button>
      ))}</div>}

      {!!(errors || repeated || existing) && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
          {!!quality && <p className="font-semibold">{quality}</p>}
          {errors > 0 && <button type="button" className="mr-4 font-semibold underline" onClick={() => update({ ...defaults, review: 'errors' })}>
            Review {errors} errors
          </button>}
          {repeated + existing > 0 && <button type="button" className="font-semibold underline" onClick={() => update({ ...defaults, review: 'matches' })}>
            Review matches · {[repeated > 0 && repeated + ' repeated in file', existing > 0 && existing + ' matching saved rows'].filter(Boolean).join(' · ')}
          </button>}
        </div>
      )}
      {error ? <p role="alert" className="text-red-700">{error}</p> : !valid ? (
        <p role="status" className="rounded-xl bg-gray-50 p-4">No valid transactions in this selection. Check the rows below or reset the filters.</p>
      ) : <>
        <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-600">{period} · {valid} of {rows.length} rows · {currency}</p>
          <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-1">
              <dt className="flex items-center gap-1 text-xs font-semibold text-slate-600"><ArrowUpRight size={15} /> Money out · {debitCount}</dt>
              <dd className="mt-1 break-all text-2xl font-bold tracking-tight text-heading">{cash(debits)}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 text-xs font-semibold text-slate-600"><ArrowDownLeft size={15} /> Money in · {creditCount}</dt>
              <dd className="mt-1 break-all text-lg font-bold text-emerald-700 sm:text-2xl">{cash(credits)}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate-600">Net cash flow</dt>
              <dd className={'mt-1 break-all text-lg font-bold sm:text-2xl ' + (net < 0n ? 'text-rose-700' : 'text-heading')}>{cash(net)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs leading-5 text-slate-600">{note}</p>
        </div>

        {debitCount > 0 && <>
          {months.length > 1 && <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="font-bold">Monthly debits</h5>
              <span className="text-xs text-gray-600">Avg. {cash(fraction(debits, BigInt(months.length) * 100n) * 100n)} per month with records</span>
            </div>
            <div className="mt-2 flex gap-0.5 overflow-x-auto sm:gap-1">
              {months.map(month => (
                <button type="button" key={month.name} onClick={() => update({ month: month.name })}
                  aria-label={monthLabel(month.name) + ' · ' + cash(month.total)}
                  title={cash(month.total)}
                  className="group flex min-w-10 flex-1 flex-col items-center gap-2 rounded-xl py-2 text-[11px] hover:bg-blue-50 sm:min-w-fit sm:px-2 sm:text-xs">
                  <span className="hidden whitespace-nowrap font-semibold sm:inline">{cash(month.total)}</span>
                  <span className="whitespace-nowrap font-semibold sm:hidden">{compactAmount(month.total)}</span>
                  <span className="flex h-20 w-7 items-end">
                    <span className="w-full rounded-lg bg-blue-600 group-hover:bg-emerald-600"
                      style={{ height: percentage(month.total, max) + '%' }} />
                  </span>
                  <span className="whitespace-nowrap text-gray-600">{monthLabel(month.name).replace('Sept', 'Sep')}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-600 sm:hidden">Rounded chart labels · Tap a month for exact amounts.</p>
          </div>}
          {report.groups.length > 1 && <p className="break-words rounded-lg bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">{mainFinding}</p>}
          <div className="grid gap-4 border-t border-gray-100 pt-4 sm:grid-cols-2 sm:gap-6">
            <Breakdown title="Where money went" buckets={report.groups} total={debits} currency={currency}
              select={group => update({ group, direction: 'DEBIT' })} />
            <Breakdown title="Payees or descriptions" buckets={report.payees} total={debits} currency={currency}
              select={payee => update({ payee, direction: 'DEBIT' })} />
          </div>
        </>}
      </>}
      <section className="space-y-3 rounded-2xl border border-gray-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="font-bold">Small payments</h5>
          <label className="flex items-center gap-2 text-xs text-gray-600">Up to {currency}
            <input inputMode="decimal" className={field + ' max-w-24'} value={filters.threshold}
              onChange={e => update({ threshold: e.target.value })} />
          </label>
        </div>
        {!error && (small.size > 0 ? <>
          <div className="flex flex-wrap gap-2">
            {(['small', 'tea', 'transfers'] as const).map(key => {
              const item = small.get(key);
              return item && <button type="button" key={key} className="min-w-0 flex-1 basis-40 rounded-xl bg-slate-50 p-3 text-left hover:bg-blue-50"
                aria-pressed={filters.focus === key} onClick={() => update({ focus: filters.focus === key ? '' : key })}>
                <span className="block text-xs text-slate-600">{focusNames[key]} · {item.count}</span>
                <strong className="mt-1 block break-all text-lg">{cash(item.total)}</strong>
                <span className="text-xs text-slate-600">{percentage(item.total, debits)}% of debits</span>
              </button>;
            })}
          </div>
          <p className="text-xs text-gray-600">These groups can overlap. Open a group to verify the payment descriptions.</p>
          {tip && <p className="text-sm font-medium text-emerald-700">{tip}</p>}
        </> : <p className="text-xs text-gray-600">No matching debits at or below this limit.</p>)}
        {repeatedPayee && <button type="button" className="block break-words text-left text-xs text-blue-700 underline"
          onClick={() => update({ payee: repeatedPayee.name, direction: 'DEBIT' })}>
          Review {repeatedPayee.count} payments to “{repeatedPayee.name}” totaling {cash(repeatedPayee.total)} across all amounts in this selection
        </button>}
      </section>
      {printing && createPortal(
        <article className="statement-print">
          <h1>FinSight · {scope} report</h1>
          <p>{period} · {currency} · {valid} of {rows.length} rows</p>
          {!!labels.length && <p>Filters · {labels.join(' · ')}</p>}
          {!!quality && <p>{quality}</p>}
          {balanceMessage && <p>Full statement check · {balanceMessage}</p>}
          <h2>Cash flow</h2>
          <p>Debits ({debitCount}) {cash(debits)} · Credits ({creditCount}) {cash(credits)} · Net {cash(net)}</p>
          {mainFinding && <p><strong>{mainFinding}</strong></p>}
          <p>{note}</p>
          {([['Monthly debits', months], ['Debit categories', report.groups], ['Top payees or descriptions', report.payees.slice(0, 10)]] as const).map(([title, groups]) => groups.length > 0 && <section key={title}>
            <h2>{title}</h2>
            <table><thead><tr><th>Group</th><th>Count</th><th>Amount</th><th>Share</th></tr></thead>
              <tbody>{groups.map(item => <tr key={item.name}><td>{item.name}</td><td>{item.count}</td>
                <td>{cash(item.total)}</td><td>{percentage(item.total, debits)}%</td></tr>)}</tbody>
            </table>
          </section>)}
          {!!small.size && <section className="statement-print-habits"><h2>Payments up to {cash(threshold)} · groups may overlap</h2>
            {Object.entries(focusNames).map(([key, title]) => {
              const item = small.get(key);
              return item && <p key={key}>{title} ({item.count}) · {cash(item.total)}</p>;
            })}
            <p>{tip}</p></section>}
          <p>Check the original statement for missing rows and balances before relying on these figures.</p>
        </article>, document.body)}
    </section>
  );
}

import { chartHint } from '@/components/chartHint';
import { ChartArea } from '@/components/ChartArea';
import { useMemo, useState, useEffect, useRef } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ArrowDownLeft, ArrowUpRight, Printer, Search, SlidersHorizontal, X } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import { askSelection, defaults, fraction, money, percentage, summarize, units } from './statementAnalysis';
import type { Bucket, Entry, Filters } from './statementAnalysis';
import { StatementInsights } from './StatementInsights';
import './statementReport.css';

interface Props {
  tab: 'Overview'|'Spending'|'People & merchants'|'Transactions'|'Review';
  rows: Entry[];
  matches: Entry[];
  currency: string;
  filters: Filters;
  update: (patch: Partial<Filters>) => void;
  error: string;
  balanceMessage?: string;
}

const field = 'min-w-0 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900';
function SearchPayments({value,update,pending}:{value:string;update:Props['update'];pending:(busy:boolean)=>void}) {
 const [draft,setDraft]=useState(value);
 const handle=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 useEffect(()=>{setDraft(value);pending(false);return ()=>clearTimeout(handle.current)},[value,pending])
 return <input className={field + ' pl-9'} aria-label="Search payments" placeholder="Search payments or categories" type="search"
  value={draft} onChange={e=>{
    const search=e.target.value;setDraft(search);clearTimeout(handle.current);
    pending(search !== value);
    if (search !== value) handle.current=setTimeout(()=>{update({search});pending(false)},180)
  }} />
}
const colors = ['blue', 'teal', 'violet', 'amber', 'cyan', 'other'];
const focusNames = { small: 'All small debits', tea: 'Tea & café payments', transfers: 'Possible transfers' };
const reviews = { failed: "Failed", reversals: "Refunds or reversals", errors: 'Errors', matches: 'Possible duplicates', uncategorized: 'Uncategorized' };
const monthDate = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit' });
// Compact mobile labels are approximate. The accessible label and drill-down retain all digits.
function compactAmount(amount: bigint) {
  if (amount === 0n) return '0';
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
              <span className="min-w-0 break-words font-medium" title={name}>{name}</span>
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

export function StatementReport({ tab, rows, matches, currency, filters, update, error, balanceMessage }: Props) {
  const [searchPending, setSearchPending] = useState(false);
  const [printing, setPrinting] = useState(false);
  const overview=tab==='Overview';
  const spending=tab==='Spending';
  const people=tab==='People & merchants';
  const threshold = units(filters.threshold) ?? 0n;
  const report = useMemo(() => summarize(matches, threshold), [matches, threshold]);
  const [reset,setReset]=useState(0);
  const [question, setQuestion] = useState('');
  const answer = /^why does my closing balance not match\??$/i.test(question.trim()) && balanceMessage
    ? { text: balanceMessage + ' Review the marked rows against their printed running balances. Missing amounts or inconsistent bank data can cause differences.', filter: undefined }
    : question.trim() ? askSelection(question, report, currency, threshold) : null;
  const { debits, credits, net, months, small, debitCount, creditCount, flagged } = report;
  const valid = debitCount + creditCount;
  const max = months.reduce((largest, month) => [largest,month.total,report.incoming.get(month.name)?.total ?? 0n].reduce((a,b)=>a>b?a:b), 0n);
  const cash = (value: bigint) => money(value, currency);
  const errors = rows.filter(row => row.validationError).length;
  const existing = rows.filter(row => row.duplicateReason === 'EXISTING').length;
  const repeated = rows.filter(row => row.duplicateReason === 'IN_FILE').length;
  const period = valid ? formatDate(report.first) + ' – ' + formatDate(report.last) : '';
  const chips = [
    { key: 'channel', name: filters.channel },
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
  const idea = small.get('tea');
  const repeatedPayee = report.payees.find(item => item.count > 1);
  const business = /current|business/i.test(rows[0]?.source?.fields?.accountType ?? '');
  const tip = !business && idea && idea.total >= 5n
    ? 'If you reduced ' + (idea.name === 'tea' ? 'these tea and café payments' : 'these small payments')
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
  const note = 'Debits include transfers and withdrawals. Credits can include refunds. Estimated categories use bank descriptions and merchant names. Review them before saving.';
  function print() {
    flushSync(() => setPrinting(true));
    try { window.print(); } finally { setPrinting(false); }
  }

  const channels = useMemo(()=>[...new Set(rows.map(row => row.channel))].sort(),[rows]);
  const dates=useMemo(()=>rows.reduce((range,r)=>{
    if(r.date&&(!range.start||r.date<range.start))range.start=r.date;
    if(r.date&&r.date>range.end)range.end=r.date;
    return range;
  },{start:'',end:''}),[rows]);
  return (
    <section aria-label="Statement analysis" className="space-y-3 text-sm tabular-nums sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {dates.start&&<span className="muted">File period · {formatDate(dates.start)} – {formatDate(dates.end)}</span>}
        <div className="inline-flex rounded-xl bg-gray-100 p-1">
          {['Statement', 'Proposed import'].map((label, i) => (
            <button type="button" key={label} aria-pressed={scope === label}
              onClick={() => update({ proposed: i === 1, review: '' })}
              className={'rounded-lg px-3 py-2 text-xs font-semibold ' + (scope === label ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600')}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="action-button action-secondary" disabled={!valid || searchPending} aria-label="Print / Save PDF" onClick={print}>
          <Printer size={16} aria-hidden="true" /><span>Print / Save PDF</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-48">
          <Search size={16} className="absolute left-3 top-3 text-gray-500" aria-hidden="true" />
          <SearchPayments pending={setSearchPending} key={reset} value={filters.search} update={update}/>
        </label>
        <select aria-label="Payment direction" className={field + ' !w-auto grow sm:grow-0'} value={filters.direction}
          onChange={e => update({ direction: e.target.value as Filters['direction'] })}>
          <option value="">Both directions</option><option value="DEBIT">Debits</option><option value="CREDIT">Credits</option>
        </select>
        {channels.length > 1 && <select aria-label="Payment channel" value={filters.channel}
          className={field + ' !w-auto grow sm:grow-0'} onChange={e => update({ channel: e.target.value })}>
          <option value="">All channels</option>
          {channels.map(name => <option key={name}>{name}</option>)}
        </select>}
        <select aria-label="Payment status" className={field + ' !w-auto grow sm:grow-0'} value={filters.review}
          onChange={e => update({review:e.target.value as Filters['review']})}>
          <option value="">All statuses</option>{Object.entries(reviews).map(([v,label])=><option key={v} value={v}>{label}</option>)}
        </select>
        <button type="button" className="px-2 py-2 text-blue-700 hover:underline" onClick={() => {setReset(n=>n+1);update(defaults)}}>Reset filters</button>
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
          {rows.some(r=>r.failed) && <button type="button" className="mr-3 font-semibold underline" onClick={()=>update({...defaults,review:'failed'})}>{rows.filter(r=>r.failed).length} failed payments</button>}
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
        <div className="statement-totals rounded-2xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-600">{period} · {valid} of {rows.length} rows · {currency}</p>
          <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
            <div className="min-w-0">
              <dt className="flex items-center gap-1 text-xs font-semibold text-slate-600"><ArrowUpRight size={15} /> Money out · {debitCount}</dt>
              <dd className="mt-1 break-words text-xl md:text-2xl font-bold tracking-tight text-heading">{cash(debits)}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 text-xs font-semibold text-slate-600"><ArrowDownLeft size={15} /> Money in · {creditCount}</dt>
              <dd className="mt-1 break-words text-xl font-bold text-emerald-700 sm:text-2xl">{cash(credits)}</dd>
            </div>
            <div className="cash-net">
              <dt className="text-xs font-semibold text-slate-600">Net cash flow</dt>
              <dd className={'mt-1 break-words text-xl font-bold sm:text-2xl ' + (net < 0n ? 'negative-net' : '')}>{cash(net)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs leading-5 text-slate-600">{note}</p>
          {report.largest && <button type="button" className="mt-2 text-left text-sm font-semibold text-blue-700" onClick={()=>update({direction:'DEBIT',minimum:report.largest?.exactAmount,maximum:report.largest?.exactAmount})}>
            Largest debit · {report.largest.narration?.counterparty || report.largest.merchant || report.largest.channel} · {cash(report.largest.amount!)}</button>}
        </div>

        {(overview||spending)&& <>
          {overview && months.length > 1 && <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="font-bold">Monthly cash flow</h5>
              <span className="text-xs text-gray-600">Avg. out {cash(fraction(debits, BigInt(months.length) * 100n) * 100n)} per month with records</span>
            </div>
            <ChartArea className="mt-2 flex gap-0.5 overflow-x-auto sm:gap-1">
              {months.map(month => {
                const incoming = report.incoming.get(month.name)?.total ?? 0n;
                const label = monthLabel(month.name) + ' · In ' + cash(incoming) + ' · Out ' + cash(month.total) + ' · Net ' + cash(incoming-month.total);
                return <button type="button" key={month.name} onClick={()=>update({month:month.name})}
                  aria-label={label} {...chartHint(monthLabel(month.name), { In: cash(incoming), Out: cash(month.total), Net: cash(incoming-month.total) })} className="flex min-w-20 flex-1 flex-col items-center gap-1 rounded-xl py-2 text-xs hover:bg-slate-50">
                  <span className="flex h-24 items-end gap-1">
                    <span className="w-5 rounded-t bg-emerald-600" style={{height:percentage(incoming,max)+'%'}}/>
                    <span className="w-5 rounded-t bg-blue-600" style={{height:percentage(month.total,max)+'%'}}/>
                  </span>
                  <strong>{monthLabel(month.name)}</strong>
                  <span className="text-emerald-700">In {compactAmount(incoming)}</span>
                  <span className="text-blue-700">Out {compactAmount(month.total)}</span>
                  <span>Net {incoming<month.total?'−':''}{compactAmount(incoming<month.total?month.total-incoming:incoming-month.total)}</span>
                </button>;
              })}
            </ChartArea>
            <p className="text-xs text-slate-600">Rounded chart labels · Tap a month for exact amounts.</p>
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
      {overview && !error && valid > 0 && <details className="rounded-xl border border-gray-200 p-4">
        <summary className="cursor-pointer font-bold">Ask about this selection</summary>
        <p className="mt-2 text-xs text-slate-600">Uses the filtered preview on this device. Errors are excluded. Payees may be bank descriptions.</p>
        <div className="my-3 flex flex-wrap gap-2">
          {['Summary', 'Top payee', 'Largest payment', 'Small payments', 'Reversals', 'Why does my closing balance not match?'].map(q =>
            <button type="button" key={q} onClick={() => setQuestion(q)}
              className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-blue-700">{q}</button>)}
        </div>
        <input className={field} aria-label="Statement question" placeholder="How much did I send to Rahul?"
          value={question} maxLength={180} autoComplete="off" onChange={e => setQuestion(e.target.value)} />
        <div role="status" className="mt-2 break-words font-medium">
          {answer?.text}
          {answer?.filter && <button type="button" className="ml-2 py-2 text-blue-700 underline"
            onClick={() => { update(answer.filter!); setQuestion(''); }}>Filter entries</button>}
        </div>
      </details>}
      {(people||spending) && !error && valid > 0 && <details open className="rounded-xl border border-gray-200 p-4">
        <summary className="cursor-pointer font-bold">Sources, channels &amp; repeating payments</summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Breakdown title="Money received from" buckets={report.sources} total={credits} currency={currency}
            select={payee => update({ payee, direction: 'CREDIT' })} />
          <Breakdown title="Debit channels" buckets={report.channels} total={debits} currency={currency}
            select={channel => update({ channel, direction: 'DEBIT' })} />
        </div>
        <div className="mt-3 divide-y divide-gray-100">
          {months.map(m => <button key={m.name} type="button" onClick={() => update({month: m.name})}
            className="flex w-full flex-wrap justify-between gap-2 py-2 text-xs">
            <span>{monthLabel(m.name)}</span><span className="text-emerald-700">+ {cash(report.incoming.get(m.name)?.total ?? 0n)}</span>
            <span className="text-rose-700">− {cash(m.total)}</span></button>)}
        </div>
        <h5 className="mt-3 font-semibold">Possible monthly payments</h5>
        <p className="text-xs text-slate-600">Same payee and amount on three dates 26–35 days apart. Check the purpose before treating these as bills.</p>
        {!report.recurring.length && <p className="mt-2 text-xs">No matching pattern in this selection.</p>}
        {report.recurring.slice(0,5).map((item,i) => <button key={i} type="button"
          className="block py-1 text-blue-700 underline" onClick={() => update({payee:item.name, direction:'DEBIT'})}>
          {item.name} · {cash(item.total)} in matching payments
        </button>)}
      </details>}
      {(overview||people||spending)&& !error && valid > 0 && <StatementInsights key={tab} tab={tab} rows={matches} filters={filters} currency={currency} update={update}/>}
      {spending&&<section className="space-y-3 rounded-2xl border border-gray-200 p-4">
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
          <p className="text-xs text-gray-600">A café payment may include food or other items. Open a group to check the entries.</p>
          {tip && <p className="text-sm font-medium text-emerald-700">{tip}</p>}
        </> : <p className="text-xs text-gray-600">No matching debits at or below this limit.</p>)}
        {repeatedPayee && <button type="button" className="block break-words text-left text-xs text-blue-700 underline"
          onClick={() => update({ payee: repeatedPayee.name, direction: 'DEBIT' })}>
          Review {repeatedPayee.count} payments to “{repeatedPayee.name}” totaling {cash(repeatedPayee.total)} across all amounts in this selection
        </button>}
      </section>}
      {printing && createPortal(
        <article className="statement-print">
          <h1>FinSight · {scope} report</h1>
          <p>{period} · {currency} · {valid} of {rows.length} rows</p>
          {rows.some(row => row.scanPage) && <p>Scanned PDF · {errors > 0 && 'Partial report · '}Verify entries against the original pages.</p>}
          {!!labels.length && <p>Filters · {labels.join(' · ')}</p>}
          {!!quality && <p>{quality}</p>}
          {balanceMessage && <p>Full statement check · {balanceMessage}</p>}
          {balanceMessage&&<p>Whole file · {balanceMessage}</p>}
          <h2>Cash flow</h2>
          <p>Debits ({debitCount}) {cash(debits)} · Credits ({creditCount}) {cash(credits)} · Net {cash(net)}</p>
          {report.sources.length > 0 && <p>Top credit sources · {report.sources.filter(b => !b.name.includes('@') && !/\d{6}/.test(b.name)).slice(0,5).map(b => b.name + ' ' + cash(b.total)).join(' · ')}</p>}
          {report.channels.length > 0 && <p>Debit channels · {report.channels.map(b => b.name + ' ' + cash(b.total)).join(' · ')}</p>}
          {report.recurring.filter(r=>!r.name.includes('@')).slice(0,5).map((r,i) => <p key={i}>Possible monthly pattern · {r.name} · {cash(r.total)} in matching payments</p>)}
          {mainFinding && <p><strong>{mainFinding}</strong></p>}
          <p>{note}</p>
          {([['Monthly debits', months], ['Debit categories', report.groups], ['Payees or descriptions', report.payees.filter(b => !b.name.includes('@') && !/\d{6}/.test(b.name)).slice(0, 10)]] as const).map(([title, groups]) => groups.length > 0 && <section key={title}>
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

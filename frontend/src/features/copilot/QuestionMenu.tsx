import { useState } from 'react';
import { CalendarDays, ArrowUpRight, ArrowDownLeft, Scale, Store, ChartPie, Receipt, Hash } from 'lucide-react';

const questions = [
  ['Spending', 'कुल खर्च'],
  ['Income', 'कुल आय'],
  ['Net cash flow', 'शुद्ध नकदी प्रवाह'],
  ['Top merchants', 'व्यापारी के अनुसार खर्च'],
  ['Spending by category', 'श्रेणी के अनुसार खर्च'],
  ['Largest expense', 'सबसे बड़ा खर्च'],
  ['Expense count', 'खर्चों की संख्या'],
];
const icons = [ArrowUpRight, ArrowDownLeft, Scale, Store, ChartPie, Receipt, Hash];
const periods = [
  ['This month', 'इस महीने'], ['Last month', 'पिछले महीने'], ['Last 7 days', 'पिछले 7 दिन'],
  ['Last 30 days', 'पिछले 30 दिन'], ['This year', 'इस साल'], ['Custom dates', 'तारीख चुनें'],
];

export function QuestionMenu({ hindi, changeLanguage, ask, busy }: {
  busy: boolean; hindi: boolean; changeLanguage: (value: boolean) => void; ask: (question: string) => void;
}) {
  const [period, setPeriod] = useState(0);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const custom = period === periods.length - 1;
  const valid = !custom || !!(start && end && end >= start);
  const lang = hindi ? 1 : 0;
  const range = custom ? [start, end].join(' to ') : periods[period]![lang];
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3" lang={hindi ? 'hi' : 'en'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800">
          <CalendarDays size={16} className="text-blue-700" aria-hidden />
          <span className="sr-only">{hindi ? 'अवधि' : 'Time period'}</span>
          <select className="min-h-10 bg-transparent" value={period} onChange={event => setPeriod(Number(event.target.value))}>
            {periods.map((pair, i) => <option key={pair[0]} value={i}>{pair[lang]}</option>)}
          </select>
        </label>
        <div className="inline-flex rounded-xl bg-slate-100 p-1" role="group" aria-label="Language">
          {['English', 'हिन्दी'].map((label, i) => (
            <button key={label} type="button" aria-pressed={lang === i} onClick={() => changeLanguage(i === 1)}
              className="min-h-9 rounded-lg px-3 text-sm font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-blue-700 aria-pressed:shadow-sm">
              {label}
            </button>
          ))}
        </div>
      </div>
      {custom && <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">{hindi ? 'शुरू' : 'From'}
          <input type="date" value={start} onChange={e => setStart(e.target.value)}
            className="min-w-0 rounded-lg border border-slate-300 bg-white p-2" /></label>
        <label className="grid gap-1 text-sm">{hindi ? 'अंत' : 'To'}
          <input type="date" value={end} min={start} onChange={e => setEnd(e.target.value)}
            className="min-w-0 rounded-lg border border-slate-300 bg-white p-2" /></label>
        {start && end && !valid && <p role="alert" className="text-sm text-red-700">
          {hindi ? 'अंतिम तारीख जाँचें।' : 'End date must be on or after the start date.'}</p>}
      </div>}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {questions.map((pair, i) => {
          const Icon = icons[i]!;
          return (
            <button key={pair[0]} type="button" disabled={!valid}
              onClick={() => ask([pair[lang], range].join(' '))}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-left text-xs last:col-span-2 sm:gap-2 sm:px-3 sm:text-sm font-medium text-slate-800 motion-safe:transition-colors hover:border-blue-500 hover:bg-blue-50 disabled:opacity-50">
              <Icon size={16} className="shrink-0 text-blue-700" aria-hidden />{pair[lang]}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

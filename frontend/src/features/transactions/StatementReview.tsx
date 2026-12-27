import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { api, type ApiResponse } from '@/lib/api';
import type { Category, TransactionDirection } from '@/types/finance';
import type { Entry } from './statementAnalysis';

const field = 'w-full min-w-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900';
type Rule = { merchant: string; direction: TransactionDirection; categoryId: string | null };

export function RuleManager() {
  const [open, setOpen] = useState(false);
  const rules = useQuery({ queryKey: ['statement-rules'], enabled: open, gcTime: 0,
    queryFn: async () => (await api.get<ApiResponse<Rule[]>>('/transactions/import/rules')).data.data });
  const categories = useQuery({ queryKey: ['categories'], enabled: open,
    queryFn: async () => (await api.get<ApiResponse<Category[]>>('/categories')).data.data });
  const save = useMutation({ gcTime: 0, mutationFn: async (rule: Rule) => api.put('/transactions/import/rules', rule),
    onSuccess: () => void rules.refetch() });
  return <details onToggle={e => setOpen(e.currentTarget.open)} className="mt-3 rounded-xl border border-gray-200 p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Saved category rules</summary>
    <p className="my-2 text-xs text-slate-600">Changes apply to future previews only. Choose a category or remove a rule.</p>
    {rules.isError || categories.isError || save.isError ? <p role="alert">Could not update rules. Reopen to refresh.</p>
      : rules.isPending ? <p>Loading rules…</p> : !rules.data.length && <p>No saved rules yet.</p>}
    {rules.data?.map(rule => <div key={rule.merchant+rule.direction} className="flex flex-wrap items-center gap-2 border-t border-gray-100 py-2">
      <span className="min-w-0 flex-1 break-all">{rule.merchant} · {rule.direction.toLowerCase()}</span>
      <select className={field + ' sm:w-48'} aria-label={'Category for ' + rule.merchant + ' ' + rule.direction}
        value={rule.categoryId ?? ''} disabled={save.isPending} onChange={e => save.mutate({ ...rule, categoryId: e.target.value })}>
        {categories.data?.filter(c => c.type === (rule.direction === 'CREDIT' ? 'INCOME' : 'EXPENSE'))
          .map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button type="button" disabled={save.isPending} className="text-rose-700 underline" onClick={() => {
        if (window.confirm('Remove this rule for future statements?')) save.mutate({ ...rule, categoryId: null });
      }}>Remove</button>
    </div>)}
  </details>;
}

export function RowDetails({ row }: { row: Entry }) {
  const n = row.narration;
  const s = row.source;
  return <>
    <span className="block font-semibold">{n?.counterparty || row.merchant || n?.vpa || n?.channel || row.description || 'Unreadable entry'}</span>
    <span className="block text-xs text-slate-600">{[n?.channel, n?.type !== 'Unknown' && n?.type,
      row.failed ? 'Failed' : row.reversal ? 'Refund or reversal' : row.validationError ? 'Needs review' : row.direction === 'DEBIT' ? 'Money sent' : 'Money received', s?.original && 'Corrected'].filter(Boolean).join(' · ')}</span>
    <details className="mt-1 whitespace-normal break-words text-xs leading-5">
      <summary className="cursor-pointer text-blue-700">Bank details</summary>
      <div className="source-fields max-w-72 break-all">
        <p>{row.description}</p>
        {s?.original && <p>Before correction · {s.original}</p>}
        {n?.vpa && <p>UPI · {n.vpa}</p>}
        {n?.reference && <p>Reference · {n.reference}</p>}
        {n?.bank && <p>Bank code · {n.bank}</p>}
        {n?.remark && <p>Remark · {n.remark}</p>}
        {n?.evidence && <p>{n.evidence}</p>}
        {s?.method && <p>{s.method} {s.page && '· page ' + s.page}</p>}
        {s?.fields?.transactionId && <p>Transaction ID · {s.fields.transactionId}</p>}
        {s?.fields?.valueDate && <p>Value date · {s.fields.valueDate}</p>}
        {s?.fields?.amount && <p>Read from file · {s.fields.side} {s.fields.amount}</p>}
        {s?.balance && <p>Running balance · {s.balance}</p>}
        {s?.recognition != null && <p>Average OCR word score · {s.recognition}/100. Check figures separately.</p>}
      </div>
    </details>
  </>;
}

export function EditRow({ row, cancel, submit, busy }: {
  row: Entry; cancel: () => void; submit: (changes: object) => void; busy: boolean;
}) {
  return <form className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm" onSubmit={e => {
    e.preventDefault();
    submit({ ...Object.fromEntries(new FormData(e.currentTarget)), rowNumber: row.rowNumber, confirmed: true });
  }}>
    <h5 className="font-bold">Review row {row.rowNumber}{row.source?.page && ' · Page ' + row.source.page}</h5>
    <p className="break-words text-xs">{row.description}</p>
    <div className="grid gap-2 sm:grid-cols-3">
      <label>Date<input className={field} name="date" type="date" defaultValue={row.date ?? ''} required /></label>
      <label>Amount<input className={field} name="amount" inputMode="decimal" pattern="[0-9]{1,15}([.][0-9]{1,4})?"
        defaultValue={row.exactAmount ?? ''} required /></label>
      <label>Direction<select name="direction" className={field} defaultValue={row.direction ?? ''} required>
        <option value="">Choose…</option><option value="DEBIT">Debit</option><option value="CREDIT">Credit</option>
      </select></label>
      <label>Counterparty<input className={field} name="merchant" defaultValue={row.merchant ?? ''} maxLength={100} /></label>
      <label className="sm:col-span-2">Description<input className={field} name="description" defaultValue={row.description ?? ''} maxLength={255} required /></label>
    </div>
    <label className="block text-xs"><input type="checkbox" required /> I checked these values against the statement. Recheck duplicates, category and transfer choices after editing.</label>
    <div className="flex gap-2"><button className="action-button action-primary" disabled={busy}>Update preview</button>
      <button className="action-button action-secondary" type="button" disabled={busy} onClick={cancel}>Cancel edit</button></div>
  </form>;
}

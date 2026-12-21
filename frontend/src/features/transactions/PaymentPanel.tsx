import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiResponse } from '@/lib/api';
import { Panel, Skeleton, Status } from '@/components/Elements';
import { TransactionAmount } from '@/components/TransactionAmount';
import type { Category, Transaction } from '@/types/finance';
import { formatDate, formatCurrency } from '@/lib/utils';
import { fraction, money, percentage, units } from './statementAnalysis';

type Month = { period: string; income: string; expenses: string; payments: number };
export function PaymentPanel({
  tx,
  categories,
  close,
  done,
}: {
  tx: Transaction;
  categories: Category[];
  close: () => void;
  done: () => void;
}) {
  const client = useQueryClient();
  const [merchant, setMerchant] = useState(tx.merchant || tx.narration?.counterparty || '');
  const [category, setCategory] = useState(tx.categoryId ?? '');
  const [remember, setRemember] = useState(false);

  const editable = !tx.isTransfer && tx.accountActive !== false;
  const enabled = !!tx.merchant && editable;
  const filters = new URLSearchParams({
    merchant: tx.merchant ?? '',
    unit: tx.currency,
    type: 'ACTIVITY',
  });
  const monthly = useQuery({
    queryKey: ['transactions', 'party', tx.id, tx.merchant],
    enabled,
    queryFn: async ({ signal }) =>
      (
        await api.get<ApiResponse<Month[]>>('/dashboard/counterparty', {
          params: { transactionId: tx.id },
          signal,
        })
      ).data.data,
  });
  const recent = useQuery({
    queryKey: ['transactions', 'party-recent', tx.id, tx.merchant],
    enabled,
    queryFn: async ({ signal }) =>
      (
        await api.get<ApiResponse<{ content: Transaction[] }>>('/transactions', {
          params: { ...Object.fromEntries(filters), size: 4 },
          signal,
        })
      ).data.data.content,
  });
  const rows = (monthly.data ?? []).map((m) => ({
    ...m,
    received: units(m.income)!,
    sent: units(m.expenses)!,
  }));
  const count = rows.reduce((n, m) => n + m.payments, 0);
  const received = rows.reduce((n, m) => n + m.received, 0n),
    sent = rows.reduce((n, m) => n + m.sent, 0n);
  const peak = rows.reduce((n, m) => (m.received + m.sent > n ? m.received + m.sent : n), 0n);
  const cash = (n: bigint) => money(n, tx.currency);
  const save = useMutation({
    mutationFn: async () => {
      await api.patch('/transactions/' + tx.id, {
        merchant: merchant.trim(),
        categoryId: category || undefined,
        rememberCategory: !!(remember && merchant.trim() && category),
      });
    },
    onSuccess: done,
    onSettled: () => {
      for (const key of [
        'transactions',
        'recent-transactions',
        'transaction-evidence',
        'dashboard-summary',
        'statement-rules',
        'planning',
        'copilot-spending',
        'spending-brief',
      ])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
  return (
    <Panel title="Payment details" close={close}>
      <div className="party">
        <h3>{tx.narration?.counterparty || tx.merchant || tx.description}</h3>
        <TransactionAmount
          amount={tx.amount}
          currency={tx.currency}
          direction={tx.direction}
          isTransfer={tx.isTransfer}
        />
        <p>
          {formatDate(tx.transactionDate)} · {tx.accountName} · {tx.narration?.channel || tx.source}
        </p>
        <details>
          <summary>Original description</summary>
          <p>{tx.description}</p>
        </details>
        {enabled && (
          <section>
            <h3>History with {tx.merchant}</h3>
            <p className="muted">
              Same saved name · {tx.currency} · Active accounts · Internal transfers excluded
            </p>
            {monthly.isPending ? (
              <Skeleton label="Loading payment history" />
            ) : monthly.isError ? (
              <Status error retry={() => void monthly.refetch()}>
                History unavailable
              </Status>
            ) : (
              count > 0 && (
                <>
                  <div className="party-facts">
                    <span>
                      Received<b>{cash(received)}</b>
                    </span>
                    <span>
                      Sent<b>{cash(sent)}</b>
                    </span>
                    <span>
                      Payments<b>{count}</b>
                    </span>
                    <span>
                      Average size<b>{cash(fraction(received + sent, BigInt(count)))}</b>
                    </span>
                  </div>
                  <div className="max-h-60 overflow-y-auto">
                    {rows.slice(0, 12).map((m) => {
                      const url = new URLSearchParams(filters);
                      const [year, month] = m.period.split('-').map(Number);
                      url.set('from', m.period + '-01');
                      url.set(
                        'to',
                        new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10),
                      );
                      return (
                        <Link
                          key={m.period}
                          className="block py-2"
                          onClick={close}
                          to={'/transactions?' + url}
                        >
                          <span className="split">
                            {m.period}
                            <span>
                              +{cash(m.received)} / −{cash(m.sent)}
                            </span>
                          </span>
                          <span className="flex overflow-hidden rounded-full h-2 mt-1">
                            <i
                              style={{
                                background: 'var(--bar-in)',
                                width: percentage(m.received, peak) + '%',
                              }}
                            />
                            <i
                              style={{
                                background: 'var(--bar-out)',
                                width: percentage(m.sent, peak) + '%',
                              }}
                            />
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                  <div className="split">
                    {['ACTIVITY', 'INCOME', 'EXPENSE'].map((type, i) => (
                      <Link
                        className="panel-link"
                        key={type}
                        onClick={close}
                        to={
                          '/transactions?' +
                          new URLSearchParams({ ...Object.fromEntries(filters), type })
                        }
                      >
                        {['All payments', 'Received', 'Sent'][i]}
                      </Link>
                    ))}
                  </div>
                  <h4 className="mt-4 font-semibold">Latest payments</h4>
                  {recent.isError && (
                    <Status error retry={() => void recent.refetch()}>
                      Could not load recent payments.
                    </Status>
                  )}
                  {recent.isPending && <Skeleton label="Loading latest payments" />}
                  {recent.data?.map((r) => (
                    <Link
                      key={r.id}
                      className="split py-2"
                      to={'/transactions?evidence=' + r.id}
                      onClick={close}
                    >
                      {formatDate(r.transactionDate)} · {r.narration?.channel || r.source}
                      <b>
                        {r.direction === 'DEBIT' ? '−' : '+'}
                        {formatCurrency(r.amount, r.currency)}
                      </b>
                    </Link>
                  ))}
                </>
              )
            )}
          </section>
        )}
        {editable && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <label>
              Counterparty name
              <input
                maxLength={100}
                value={merchant}
                onChange={(e) => setMerchant(e.target.value)}
              />
            </label>
            <label>
              Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option disabled={!!tx.categoryId} value="">
                  Uncategorized
                </option>
                {categories
                  .filter(
                    (c) =>
                      c.active && c.type === (tx.direction === 'CREDIT' ? 'INCOME' : 'EXPENSE'),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            {merchant.trim() && category && (
              <label>
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />{' '}
                Remember this category for future matching {tx.direction.toLowerCase()} imports
              </label>
            )}
            {save.isError && (
              <Status error>Could not save this payment. Check your changes and retry.</Status>
            )}
            <button disabled={save.isPending} className="action-button action-primary">
              Save changes
            </button>
          </form>
        )}
      </div>
    </Panel>
  );
}

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, CalendarDays,
  ChevronLeft, ChevronRight, ScanLine, ReceiptText, Target, Wallet, Utensils, ShoppingBag, House, ShoppingCart, Car, Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { TransactionAmount } from '@/components/TransactionAmount';
import { useAuth } from '@/features/auth/AuthContext';
import { PlanningSnapshot } from '@/features/planning/PlanningSnapshot';
import { api, ApiResponse } from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/utils';
import { MetricTrend } from './FlowPlot';
import { CashFlow } from './CashFlow';
import { Allocation } from './Allocation';
import { FinancialSummary, Transaction } from '@/types/finance';
import { SpendingBrief } from './SpendingBrief';
import { SpendingTrend } from './SpendingTrend';

const categoryIcons = new Map<string, typeof ReceiptText>([
  ['Rent & Housing', House], ['Shopping', ShoppingBag], ['Groceries', ShoppingCart],
  ['Dining Out', Utensils], ['Transportation', Car], ['Utilities', Zap],
]);

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthDate(month: string, offset = 0) {
  const [year = new Date().getFullYear(), number = 1] = month.split('-').map(Number);
  return new Date(year, number - 1 + offset, 1);
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(monthDate(month));
}

const metricDefinitions = [
  { label: 'Net worth', key: 'totalNetWorth', icon: Wallet, tone: 'metric-blue', detail: 'Assets minus liabilities' },
  { label: 'Income', key: 'totalIncome', icon: ArrowDownLeft, tone: 'metric-green', detail: 'Money in this month' },
  { label: 'Expenses', key: 'totalExpense', icon: ArrowUpRight, tone: 'metric-orange', detail: 'Money out this month' },
  { label: 'Savings rate', key: 'savingsRatePercentage', icon: Target, tone: 'metric-purple', detail: 'Share of income saved' },
] as const;

export function DashboardPage() {
  const { user } = useAuth();
  const currentMonth = monthKey(new Date());
  const [month, setMonth] = useState(currentMonth);
  const summary = useQuery({
    queryKey: ['dashboard-summary', month, user?.id],
    queryFn: async ({ signal }) => {
      const response = await api.get<ApiResponse<FinancialSummary>>('/dashboard/summary', { params: { month }, signal });
      return response.data.data;
    },
  });
  const recent = useQuery({
    queryKey: ['recent-transactions', user?.id],
    queryFn: async ({ signal }) => {
      const response = await api.get<ApiResponse<Transaction[]>>('/dashboard/recent-transactions', { params: { limit: 6 }, signal });
      return response.data.data;
    },
  });

  const currency = summary.data?.currency ?? user?.baseCurrency ?? 'INR';

  const changes = {
    totalNetWorth: null,
    totalIncome: summary.data?.incomeChangePercentage,
    totalExpense: summary.data?.expenseChangePercentage,
    savingsRatePercentage: summary.data?.savingsRateChange,
  };

  return (
    <div className="dashboard">
      <section className="overview" aria-labelledby="overview-title">
        <div className="dashboard-section-heading">
          <div><h1 id="overview-title">Financial overview</h1><p>Monthly activity in {currency} · Net worth as of today</p></div>
          <div className="month-tools">
            {month !== currentMonth && <button type="button" className="dashboard-text-button" onClick={() => setMonth(currentMonth)}>This month</button>}
            <div className="month-picker">
              <button type="button" aria-label="Previous month" disabled={month<='1001-01'} onClick={() => setMonth(monthKey(monthDate(month, -1)))}><ChevronLeft size={18} /></button>
              <label className="month-input"><CalendarDays size={16} aria-hidden="true" /><span>{monthLabel(month)}</span>
                <input type="month" aria-label="Reporting month" value={month} min="1001-01" max="9998-12" onChange={event => {const value=event.target.value;if(/^\d{4}-(0[1-9]|1[0-2])$/.test(value)&&value>='1001-01'&&value<='9998-12')setMonth(value)}} />
              </label>
              <button type="button" aria-label="Next month" disabled={month>='9998-12'} onClick={() => setMonth(monthKey(monthDate(month, 1)))}><ChevronRight size={18} /></button>
            </div>
            <Link className="action-button action-primary" to="/analyzer"><ScanLine size={17}/> Analyze statement</Link>
          </div>
        </div>
        {summary.isError && <p role="alert" className="dashboard-error">Couldn’t load your overview. <button type="button" onClick={() => void summary.refetch()}>Retry</button></p>}
        <dl className="metric-grid" aria-busy={summary.isPending}>
          {metricDefinitions.map(({ label, key, icon: Icon, tone, detail }) => {
            const value = summary.data?.[key];
            const change = changes[key];
            const amountTone = !value ? '' : key === 'totalExpense' || value < 0 ? 'amount-negative' : key === 'totalIncome' ? 'amount-positive' : '';
            const sign = key === 'totalIncome' && value && value > 0 ? '+' : key === 'totalExpense' && value && value > 0 ? '−' : '';
            const favorableChange = key === 'totalExpense' ? (change ?? 0) < 0 : (change ?? 0) > 0;
            return (
              <div className="metric-card" data-metric={key} key={key}>
                <dt><span className={`metric-icon ${tone}`}><Icon size={18} aria-hidden="true" /></span>{label}
                  {(key === 'totalIncome' || key === 'totalExpense') &&
                    <MetricTrend month={month} userId={user?.id} currency={currency}
                      field={key === 'totalIncome' ? 'income' : 'expenses'} />}
                </dt>
                <dd className="metric-value"><span className={amountTone}>
                  {value == null ? '—' : key === 'savingsRatePercentage' ? `${value}%` : `${sign}${formatCurrency(value, currency)}`}
                </span></dd>
                <dd className="metric-detail">
                  {change == null ? detail : <>
                    <span className={`metric-change ${change === 0 ? '' : favorableChange ? 'amount-positive' : 'amount-negative'}`}>
                      {change > 0 ? '+' : change < 0 ? '−' : ''}{Math.abs(change)}{key === 'savingsRatePercentage' ? ' pp' : '%'}
                    </span>{' '}vs last month
                  </>}
                </dd>
                {key === 'totalNetWorth' && summary.data && (
                  <dd className="sr-only">Assets {formatCurrency(summary.data.totalAssets, currency)} · Liabilities {formatCurrency(summary.data.totalLiabilities, currency)}</dd>
                )}
              </div>
            );
          })}
        </dl>
      </section>

      <div className="overview-charts">
        <CashFlow key={month} month={month} currency={currency} userId={user?.id} />
        <Allocation month={month} summary={summary.data} pending={summary.isPending}/>
      </div>
      <div className="overview-pair">

      <section className="dashboard-panel" aria-labelledby="transactions-title">
        <header className="panel-heading">
          <div><h2 id="transactions-title">Recent transactions</h2><p>Latest activity across your accounts</p></div>
          <Link to="/transactions" className="panel-link">View all <ArrowRight size={16} aria-hidden="true" /></Link>
        </header>
        {recent.isPending ? <div className="grid place-items-center p-8" role="status"><LoadingSpinner /><span className="sr-only">Loading transactions</span></div>
          : recent.isError ? <p role="alert" className="panel-empty">Couldn’t load transactions. <button type="button" className="dashboard-text-button" onClick={() => void recent.refetch()}>Retry</button></p>
          : recent.data?.length ? (
            <ul className="recent-list">
              {recent.data.map(transaction => {
                const Icon = transaction.isTransfer ? ArrowLeftRight : transaction.direction === 'CREDIT' ? ArrowDownLeft : categoryIcons.get(transaction.categoryName ?? '') ?? ReceiptText;
                return (
                  <li key={transaction.id}>
                    <span className={`metric-icon ${transaction.direction === 'CREDIT' && !transaction.isTransfer ? 'metric-green' : 'metric-blue'}`}><Icon size={17} aria-hidden="true" /></span>
                    <div><strong><Link to={'/transactions?evidence='+transaction.id}>{transaction.narration?.counterparty || transaction.merchant || transaction.description}</Link></strong><small>{formatDate(transaction.transactionDate)} · {transaction.accountName}{transaction.isTransfer && ' · Transfer'}</small></div>
                    <TransactionAmount amount={transaction.amount} currency={transaction.currency} direction={transaction.direction} isTransfer={transaction.isTransfer} />
                  </li>
                );
              })}
            </ul>
          ) : <p className="panel-empty">No transactions yet. <Link className="dashboard-text-button" to="/transactions">Add your first transaction</Link></p>}
      </section>

      {user && <PlanningSnapshot month={month} userId={user.id} />}
      </div>
      <SpendingTrend month={month} currency={currency} userId={user?.id} />
      {user && <SpendingBrief month={month} userId={user.id} />}
    </div>
  );
}

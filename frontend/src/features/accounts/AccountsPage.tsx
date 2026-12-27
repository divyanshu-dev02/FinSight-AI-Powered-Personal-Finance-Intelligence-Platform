import { Link } from 'react-router-dom';
import { Landmark, CreditCard, Wallet, Banknote, Receipt, Folder, Eye, EyeOff } from 'lucide-react';
import { archivedInclusiveAccountsQuery } from './accountQueries';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, ApiResponse } from '@/lib/api';
import { FinancialAccount, AccountType } from '@/types/finance';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Panel, PaperArt } from '@/components/Elements';
import { LoadingSpinner } from '@/components/LoadingSpinner';

const accountSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  type: z.enum(['CASH', 'BANK_ACCOUNT', 'CREDIT_CARD', 'DIGITAL_WALLET', 'LOAN', 'OTHER']),
  currency: z.string().length(3, 'Must be 3-character ISO code').default('INR'),
  openingBalance: z.coerce.number().min(0, 'Balance must be non-negative'),
  institutionLabel: z.string().max(100).optional(),
});

type AccountFormData = z.infer<typeof accountSchema>;

export function AccountsPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const { data: allAccounts, isLoading, isError, refetch } = useQuery(archivedInclusiveAccountsQuery);

  const createMutation = useMutation({
    mutationFn: async (data: AccountFormData) => {
      const res = await api.post<ApiResponse<FinancialAccount>>('/accounts', data);
      return res.data.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setIsModalOpen(false);
      reset();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: { message?: string } } } };
      setErrorMessage(error.response?.data?.error?.message || 'Failed to create account');
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/accounts/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['recent-transactions'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/accounts/${id}/restore`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['recent-transactions'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/accounts/${id}/permanent`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['recent-transactions'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: { message?: string } } } };
      alert(error.response?.data?.error?.message || 'Failed to permanently delete account');
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof accountSchema>, unknown, AccountFormData>({
    resolver: zodResolver(accountSchema),
    defaultValues: {
      type: 'BANK_ACCOUNT',
      currency: 'INR',
      openingBalance: 0,
    },
  });

  const onSubmit = (data: AccountFormData) => {
    setErrorMessage(null);
    createMutation.mutate(data);
  };

  const getAccountTypeLabel = (type: AccountType) => {
    switch (type) {
      case 'BANK_ACCOUNT': return { label: 'Bank Account', icon: <Landmark size={15} aria-hidden/> };
      case 'CREDIT_CARD': return { label: 'Credit Card', icon: <CreditCard size={15} aria-hidden/> };
      case 'DIGITAL_WALLET': return { label: 'Digital Wallet', icon: <Wallet size={15} aria-hidden/> };
      case 'CASH': return { label: 'Cash', icon: <Banknote size={15} aria-hidden/> };
      case 'LOAN': return { label: 'Loan / Liability', icon: <Receipt size={15} aria-hidden/> };
      default: return { label: 'Other', icon: <Folder size={15} aria-hidden/> };
    }
  };

  const activeAccounts = allAccounts?.filter((a) => a.active) || [];
  const archivedAccounts = allAccounts?.filter((a) => !a.active) || [];
  const currentList = activeTab === 'ACTIVE' ? activeAccounts : archivedAccounts;

  const [hidden, setHidden] = useState(false);
  const showAmount = (n: number, currency: string) => hidden ? "••••••" : formatCurrency(n,currency);
  const currencies=[...new Set(activeAccounts.map(a=>a.currency))].sort();
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-gray-200 pb-5 gap-4">
        <div>
          <h1 className="page-title">Financial Accounts</h1>
          <p className="mt-1 text-sm text-gray-500">
            Active balances are grouped by currency. Liabilities reduce your net balance.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        <button type="button" className="action-button action-secondary" onClick={()=>setHidden(!hidden)}>
          {hidden ? <Eye size={16}/> : <EyeOff size={16}/>}{hidden ? 'Show balances' : 'Hide balances'}
        </button>
        <button
          onClick={() => {
            reset();
            setErrorMessage(null);
            setIsModalOpen(true);
          }}
          className="action-button action-primary"
        >
          <span>+</span>
          <span>Add Account</span>
        </button></div>
      </div>

      <div className="account-summary">
        {currencies.map(unit=>{
          const group=activeAccounts.filter(a=>a.currency===unit);
          const assets=group.reduce((v,a)=>v+(a.type==='LOAN'?0:Math.max(a.currentBalance,0)),0);
          const debt=group.reduce((v,a)=>v+(a.type==='LOAN'?Math.abs(a.currentBalance):Math.max(-a.currentBalance,0)),0);
          return <section key={unit} className="surface"><h2>{unit} · Net balance</h2>
           <b>{showAmount(assets-debt,unit)}</b>
           <div className="split muted"><span>Assets {showAmount(assets,unit)}</span><span>Liabilities {showAmount(debt,unit)}</span></div>
          </section>
        })}
        {!currencies.length&&!isLoading&&!isError&&<div className="surface split"><PaperArt/><p>Add a financial account to start tracking payments.</p></div>}
      </div>

      {/* Tabs */}
      <div className="flex border-b border-gray-200 gap-6">
        <button
          onClick={() => setActiveTab('ACTIVE')}
          className={`pb-3 text-sm font-semibold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'ACTIVE'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Active Accounts
          <span className="rounded-full bg-blue-100 text-blue-700 px-2 py-0.5 text-xs font-bold">
            {activeAccounts.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('ARCHIVED')}
          className={`pb-3 text-sm font-semibold border-b-2 transition-all flex items-center gap-2 cursor-pointer ${
            activeTab === 'ARCHIVED'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Archived & History
          <span className="rounded-full bg-gray-100 text-gray-600 px-2 py-0.5 text-xs font-bold">
            {archivedAccounts.length}
          </span>
        </button>
      </div>

      {isError ? <p className="notice notice-error" role="alert">Accounts unavailable. <button onClick={()=>void refetch()}>Retry</button></p> : isLoading ? (
        <div className="flex justify-center p-12">
          <LoadingSpinner size="lg" />
        </div>
      ) : currentList.length > 0 ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {currentList.map((acc) => {
            const typeInfo = getAccountTypeLabel(acc.type);
            const isLoan = acc.type === 'LOAN';
            return (
              <div
                key={acc.id}
                className={`wallet-account relative overflow-hidden rounded-2xl bg-white p-5 shadow-xs border flex flex-col justify-between ${
                  acc.active
                    ? isLoan
                      ? 'border-amber-200 bg-amber-50/20'
                      : 'border-gray-200'
                    : 'border-gray-200 bg-gray-50/70 opacity-90'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
                        isLoan
                          ? 'bg-amber-50 text-amber-800 ring-amber-700/20'
                          : acc.active
                          ? 'bg-blue-50 text-blue-700 ring-blue-700/10'
                          : 'bg-gray-100 text-gray-600 ring-gray-600/10'
                      }`}
                    >
                      <span>{typeInfo.icon}</span>
                      <span>{typeInfo.label}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      {!acc.active && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          Archived
                        </span>
                      )}
                      {acc.institutionLabel && (
                        <span className="text-xs text-gray-400 font-medium">{acc.institutionLabel}</span>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-3 text-lg font-bold text-gray-900">{acc.active ? <Link to={'/transactions?accountId='+acc.id}>{acc.name} ↗</Link> : acc.name}</h3>
                  <p className={`mt-2 text-2xl font-black ${isLoan ? 'text-red-600' : 'text-gray-900'}`}>
                    {showAmount(isLoan?-Math.abs(acc.currentBalance):acc.currentBalance, acc.currency)}
                  </p>
                  <p className="text-xs text-gray-400 mt-1">
                    Opening: {showAmount(acc.openingBalance, acc.currency)}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-gray-100 pt-3">
                  <span className="text-xs text-gray-400">
                    {acc.active ? `Added ${formatDate(acc.createdAt)}` : 'Historical Account'}
                  </span>

                  {acc.active ? (
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            `Archive "${acc.name}"?\n\nThis will safely hide the account from active entries, while preserving all past transactions, income, and expense records in your financial history.`
                          )
                        ) {
                          archiveMutation.mutate(acc.id);
                        }
                      }}
                      className="text-xs font-semibold text-amber-600 hover:text-amber-700 transition-colors cursor-pointer"
                    >
                      Archive account
                    </button>
                  ) : (
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => restoreMutation.mutate(acc.id)}
                        className="text-xs font-bold text-blue-600 hover:text-blue-700 transition-colors cursor-pointer"
                      >
                        Restore
                      </button>
                      <details className="text-xs">
                        <summary className="cursor-pointer font-semibold text-slate-600 hover:text-slate-900">More options</summary>
                        <button
                          onClick={() => {
                            if (
                              confirm(
                                `PERMANENTLY DELETE "${acc.name}"?\n\n⚠️ WARNING: This will permanently erase this account and ALL transactions recorded under it. This action CANNOT be undone.`
                              )
                            ) {
                              permanentDeleteMutation.mutate(acc.id);
                            }
                          }}
                          className="mt-2 block text-xs font-bold text-red-600 hover:text-red-800 transition-colors cursor-pointer"
                        >
                          Delete Permanently
                        </button>
                      </details>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border-2 border-dashed border-gray-300 p-12 text-center bg-white">
          {activeTab === 'ACTIVE' ? (
            <>
              <div className="text-3xl mb-2">🏦</div>
              <h3 className="text-sm font-semibold text-gray-900">No active accounts</h3>
              <p className="mt-1 text-sm text-gray-500">Get started by creating your primary financial account.</p>
              <div className="mt-6">
                <button
                  onClick={() => setIsModalOpen(true)}
                  className="action-button action-primary"
                >
                  + Create Account
                </button>
              </div>
            </>
          ) : (
            <>
              <h3 className="text-sm font-semibold text-gray-900">No archived accounts</h3>
              <p className="mt-1 text-sm text-gray-500">
                When you archive an account, it will appear here with its historical records preserved.
              </p>
            </>
          )}
        </div>
      )}

      {/* Modal Dialog */}
      {isModalOpen && (
        <Panel title="Add financial account" close={()=>setIsModalOpen(false)}>
            {errorMessage && (
              <div className="mt-3 rounded-lg bg-red-50 p-3 border border-red-200 text-xs text-red-700">
                {errorMessage}
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
              <div>
                <label htmlFor="field-name" className="block text-xs font-semibold text-gray-700">Account Name</label>
                <input id="field-name"
                  type="text"
                  placeholder="e.g. HDFC Salary Account, Car Loan, SBI Savings"
                  {...register('name')}
                  className="mt-1 block w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
              </div>

              <div>
                <label htmlFor="field-type" className="block text-xs font-semibold text-gray-700">Account Type</label>
                <select id="field-type"
                  {...register('type')}
                  className="mt-1 block w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                >
                  <option value="BANK_ACCOUNT">Bank Account (Asset)</option>
                  <option value="CREDIT_CARD">Credit Card (Liability)</option>
                  <option value="DIGITAL_WALLET">Digital Wallet (UPI / Paytm)</option>
                  <option value="CASH">Cash in Hand</option>
                  <option value="LOAN">Loan (Liability - Subtracted from Net Worth)</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>

              <div>
                <label htmlFor="field-institutionLabel" className="block text-xs font-semibold text-gray-700">Institution Label (Optional)</label>
                <input id="field-institutionLabel"
                  type="text"
                  placeholder="e.g. HDFC Bank, SBI, ICICI"
                  {...register('institutionLabel')}
                  className="mt-1 block w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="field-currency" className="block text-xs font-semibold text-gray-700">Currency</label>
                  <input id="field-currency"
                    type="text"
                    maxLength={3}
                    {...register('currency')}
                    className="mt-1 block w-full rounded-xl border border-gray-300 px-3 py-2 text-sm uppercase focus:border-blue-500 focus:outline-none"
                  />
                  {errors.currency && (
                    <p className="mt-1 text-xs text-red-600">{errors.currency.message}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="field-openingBalance" className="block text-xs font-semibold text-gray-700">Opening Balance</label>
                  <input id="field-openingBalance"
                    type="number"
                    step="0.01"
                    {...register('openingBalance')}
                    className="mt-1 block w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                  />
                  {errors.openingBalance && (
                    <p className="mt-1 text-xs text-red-600">{errors.openingBalance.message}</p>
                  )}
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3 border-t border-gray-100 pt-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="action-button action-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || createMutation.isPending}
                  className="action-button action-primary"
                >
                  {createMutation.isPending ? <LoadingSpinner size="sm" className="mr-2" /> : null}
                  Save Account
                </button>
              </div>
            </form>
        </Panel>
      )}
    </div>
  );
}

import { Panel, PaperArt, Switcher } from '@/components/Elements';
import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiResponse } from '@/lib/api';
import { Link } from 'react-router-dom';
import { Category, FinancialAccount } from '@/types/finance';
import { formatCurrency, formatDate } from '@/lib/utils';
import { LoadingSpinner } from '@/components/LoadingSpinner';

import { CircleAlert, ChartNoAxesCombined, FileSpreadsheet, FileText } from 'lucide-react';
import { checkBalances, figure, defaults, filterStatement, money, prepareRows, units } from './statementAnalysis';
import type { CsvPreviewRow, Filters, RowReview } from './statementAnalysis';
import { EditRow, RowDetails, RuleManager } from './StatementReview';
import { StatementQuality, type Reconciliation } from './StatementInsights';
import { demoStatement } from './demoStatement';
import { StatementIndex } from './StatementIndex';
import { StatementReport } from './StatementReport';

interface CsvColumnMapping {
  dateColumn?: string;
  descriptionColumn?: string;
  merchantColumn?: string;
  amountColumn?: string;
  debitColumn?: string;
  creditColumn?: string;
  categoryColumn?: string;
  dateFormat?: string;
}

interface CsvPreviewResponse {
  fileToken: string;
  fileName: string;
  fileHash: string;
  detectedHeaders: string[];
  suggestedMapping: CsvColumnMapping;
  previewRows: CsvPreviewRow[];
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  errorRows: number;
  reconciliation?: Reconciliation;
}

interface AnalysisJob { id: string; state: string; message?: string; preview?: CsvPreviewResponse }

async function analyzeLargeFile(form: FormData, signal: AbortSignal, progress: (text: string) => void) {
  const base = '/transactions/import/jobs';
  progress('Uploading statement…');
  const start = await api.post<ApiResponse<AnalysisJob>>(base, form, { signal, headers: { 'Content-Type': 'multipart/form-data' } });
  const path = base + '/' + start.data.data.id;
  progress('Uploaded · Waiting for validation…');
  const deadline = Date.now() + 130_000;
  let complete = false;
  try {
    for (let i = 0; Date.now() < deadline && !signal.aborted; i++) {
      await new Promise(resolve => setTimeout(resolve, Math.min(200 + i * 100, 1500)));
      if (signal.aborted) break;
      const job = (await api.get<ApiResponse<AnalysisJob>>(path,{signal})).data.data;
      if (signal.aborted) break;
      if (job.preview) {
        complete = true;
        return job.preview;
      }
      if (job.state !== 'PENDING' && job.state !== 'PROCESSING') {
        complete = true;
        throw new Error(job.message || 'Analysis stopped. Upload the statement again.');
      }
      progress(job.state === 'PENDING' ? 'Waiting for validation…' : 'Checking entries and balances…');
    }
    throw new Error(signal.aborted ? 'Statement analysis cancelled.' : 'Validation timed out. Try a smaller file.');
  } finally {
    if (!complete) await api.delete(path).catch(() => undefined);
  }
}

interface ImportBatch {
  id: string;
  fileName: string;
  status: string;
  successfulRows: number;
  duplicateRows: number;
  failedRows: number;
  startedAt: string;
  rejectionDetails?: { rowNumber: number; message: string }[];
}

interface StatementImportModalProps {
  temporaryDemo?: boolean;
  isOpen: boolean;
  onClose: () => void;
}

export function StatementImportModal({ isOpen, onClose, temporaryDemo = false }: StatementImportModalProps) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<'UPLOAD' | 'PREVIEW' | 'SUCCESS' | 'HISTORY'>('UPLOAD');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pdfPassword, setPdfPassword] = useState('');
  const [ack, setAck] = useState(false);
  const [linkRows, setLinkRows] = useState<number[]>([]);
  const [editing, setEditing] = useState<number>();
  const scanAbort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => scanAbort.current?.abort(), []);
  const [scanProgress, setScanProgress] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [previewData, setPreviewData] = useState<CsvPreviewResponse | null>(null);
  const [tab,setTab]=useState<'Overview'|'Spending'|'People & merchants'|'Transactions'|'Review'>('Overview');
  const [confirming,setConfirming]=useState(false);
  const [dragging,setDragging]=useState(false);
  const [expires,setExpires]=useState(0);
  const [expired,setExpired]=useState(false);
  const [notice,setNotice]=useState('');
  const [reviews, setReviews] = useState<Record<number, RowReview>>({});
  const [page, setPage] = useState(0);
  const [batch, setBatch] = useState<ImportBatch>();
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [filters, setFilters] = useState<Filters>(defaults);
  const [balances, setBalances] = useState({ opening: '', closing: '' });
  const [keep, setKeep] = useState<Set<number>>(new Set());
  const showRows = (review=false) => {
    setTab(review?'Review':'Transactions');
    requestAnimationFrame(()=>document.getElementById('report-sections')?.scrollIntoView?.({block:'start'}));
  };
  const update = (patch: Partial<Filters>) => {
    if (patch.review) showRows(true);
    else if (patch.month || patch.group || patch.payee || patch.focus || patch.from && patch.to ||
      patch.channel && patch.direction || patch.minimum && patch.maximum) showRows();
    setPage(0);
    setFilters(current => ({ ...current, ...patch }));
  };
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Fetch accounts for account selector
  const { data: accounts, isError: accountsError, refetch: retryAccounts } = useQuery({
    queryKey: ['accounts'],
    queryFn: async ({signal}) => {
      const res = await api.get<ApiResponse<FinancialAccount[]>>('/accounts',{signal});
      return res.data.data;
    },
    enabled: isOpen,
  });

  const { data: categories } = useQuery({
    queryKey: ['categories'],
    queryFn: async ({signal}) => (await api.get<ApiResponse<Category[]>>('/categories', {signal})).data.data,
    enabled: isOpen && (step === 'PREVIEW' || !!selectedFile),
  });
  const history = useQuery({
    queryKey: ['statement-import-history'],
    queryFn: async ({signal}) => (await api.get<ApiResponse<ImportBatch[]>>('/transactions/imports', {signal})).data.data,
    enabled: isOpen && step === 'HISTORY',
  });
  const pocket = temporaryDemo ? accounts?.find(item =>
    item.name === 'Demo Pocket' && item.type === 'DIGITAL_WALLET' && item.currency === 'INR'
    && item.institutionLabel === 'Synthetic demo' && item.currentBalance === 2000
  ) : undefined;
  const sample = useMemo(() => pocket && demoStatement(pocket.createdAt), [pocket]);
  const account = accounts?.find(item => item.id === selectedAccountId);
  const rows = useMemo(() => prepareRows(previewData?.previewRows ?? [], reviews, categories ?? [],
    skipDuplicates, keep), [previewData, reviews, categories, skipDuplicates, keep]);
  const balanceCheck = useMemo(() => account && checkBalances(rows, balances.opening, balances.closing, account.currency),
    [rows, balances, account]);
  const selection = useMemo(() => filterStatement(rows, filters), [rows, filters]);
  const pages = Math.max(1, Math.ceil(selection.rows.length / 25));
  const currentPage = Math.min(page, pages - 1);
  const pageRows = selection.rows.slice(currentPage * 25, (currentPage + 1) * 25);
  React.useEffect(()=>()=>scanAbort.current?.abort(),[]);
  React.useEffect(()=>{
    if(!expires || !previewData)return;
    const expire=()=>{setExpired(true);setConfirming(false)};
    const timer=window.setTimeout(expire,Math.max(0,expires-Date.now()));
    const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',guard);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('beforeunload',guard)};
  },[expires,previewData]);
  React.useEffect(()=>{
    if(!notice)return;
    const t=window.setTimeout(()=>setNotice(''),3200);
    return ()=>window.clearTimeout(t);
  },[notice]);
  const included = rows.filter(row => row.included).length;
  const uncategorized = rows.filter(row => !row.validationError && row.uncategorized).length;

  const getFileFormat = (file: File | null) => {
    if (!file) return null;
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf')) return 'PDF';
    if (name.endsWith('.xlsx') || name.endsWith('.xls')) return 'EXCEL';
    if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt')) return 'CSV';
    return 'UNKNOWN';
  };

  const fileFormat = getFileFormat(selectedFile);

  const previewMutation = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      if (!selectedFile || !selectedAccountId) {
        throw new Error('Please select a target account and a statement file');
      }
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('accountId', selectedAccountId);
      formData.append('includeAllRows', 'true');
      const controller = new AbortController();
      scanAbort.current = controller;
      requestAnimationFrame(() => document.getElementById('analysis-live')?.scrollIntoView?.({block: 'nearest'}));
      setScanProgress('Checking file…');
      if (fileFormat === 'PDF') {
        if (pdfPassword) formData.append('password', pdfPassword);
        setScanProgress('Checking PDF…');
        const { scanPdf } = await import('./scanPdf');
        const pages = await scanPdf(selectedFile, pdfPassword, text => {
          if (!controller.signal.aborted) setScanProgress(text);
        }, controller.signal);
        if (controller.signal.aborted) throw new Error("Statement analysis cancelled.");
        if (pages) formData.append('scan', JSON.stringify(pages));
      }

      if (formData.has('scan') || selectedFile.size > 1024 * 1024)
        return analyzeLargeFile(formData, controller.signal, setScanProgress);
      setScanProgress('Uploading statement…');
      const res = await api.post<ApiResponse<CsvPreviewResponse>>(
        '/transactions/import/preview',
        formData,
        { signal: controller.signal, headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: ({loaded,total}) => {
            if (total && loaded === total && !controller.signal.aborted && controller === scanAbort.current)
              setScanProgress('Uploaded · Waiting for validation…');
          } }
      );
      return res.data.data;
    },
    onSuccess: (data) => {
      if (data.previewRows.length !== data.totalRows || data.previewRows.some(row =>
        !row.validationError && (!row.date || !row.direction || !units(row.exactAmount ?? '')))) {
        setErrorMessage('This preview is incomplete. Refresh FinSight and try the upload again.');
        return;
      }
      setTab('Overview');
      setExpires(Date.now()+20*60*1000);
      setExpired(false);
      setAck(false);
      setLinkRows([]);
      setKeep(new Set());
      setEditing(undefined);
      setBalances({ opening: '', closing: '' });
      setPreviewData(data);
      setPage(0);
      setReviews({});
      setFilters(defaults);
      setSkipDuplicates(true);
      setKeep(new Set());
      setShowPassword(false);
      setPdfPassword('');
      setStep('PREVIEW');
      requestAnimationFrame(() => document.getElementById('statement-import-title')?.focus());
      setErrorMessage(null);
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      const reason=error.response?.data?.error?.message;
      setErrorMessage(scanAbort.current?.signal.aborted ? 'Analysis stopped. Choose Analyze to retry.'
        : reason || (err instanceof Error && !('isAxiosError' in err) && error.message?.length && error.message.length<180
          ? error.message : 'Could not read the statement. Check your connection and PDF password, then retry or use a CSV export.'));
    },
  });

  const editRow = editing ? rows[editing - 1] : undefined;
  const scanPages = new Set(rows.map(r => r.scanPage).filter(Boolean)).size;
  const needsReview = !!(previewData?.errorRows || scanPages || rows.some(r => r.source?.original));
  const rec = previewData?.reconciliation;
  const integrity = rec?.status === 'MATCH' ? 'Opening and closing balances reconcile.'
    : rec?.status === 'MISMATCH' ? 'Closing balance mismatch. Check the original before importing.'
    : rec?.status === 'PARTIAL' ? 'Partial totals. Excluded entries may change these figures.'
    : 'A full opening and closing balance check is unavailable.';
  const correct = useMutation({
    gcTime: 0,
    mutationFn: async (changes: object) => (await api.post<ApiResponse<CsvPreviewResponse>>(
      '/transactions/import/previews/' + previewData!.fileToken + '/correct', changes)).data.data,
    onSuccess: data => {
      setNotice('Preview corrected. Check the updated matches and totals.');
      setPreviewData(data);
      setReviews(previous => Object.fromEntries(Object.entries(previous).filter(([n]) => Number(n) !== editing)));
      setAck(false);
      setEditing(undefined);
      setLinkRows([]);
      setKeep(new Set());
      setFilters(defaults);
      setPage(Math.floor(((editing ?? 1)-1)/25));
      setErrorMessage(null);
    },
  });

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (!previewData) return;
      const payload = {
        fileToken: previewData.fileToken,
        accountId: selectedAccountId,
        mapping: previewData.suggestedMapping,
        skipDuplicates,
        reviewedExceptions: ack,
        transferRows: linkRows.filter(n => rows[n-1]?.included),
        keepDuplicateRows: skipDuplicates ? [...keep] : [],
        reviews: Object.values(reviews).filter(review => rows[review.rowNumber - 1]?.included),
      };
      const res = await api.post<ApiResponse<ImportBatch>>('/transactions/import/confirm', payload);
      return res.data.data;
    },
    onSuccess: (data) => {
      setBatch(data);
      void queryClient.invalidateQueries({queryKey:['planning-posting-candidates']});
      void queryClient.invalidateQueries({queryKey:['statement-rules']});
      setBalances({ opening: '', closing: '' });
      setPreviewData(null);
      previewMutation.reset();
      setSelectedFile(null);
      setErrorMessage(null);
      void queryClient.invalidateQueries({ queryKey: ['statement-import-history'] });
      void queryClient.invalidateQueries({ queryKey: ['copilot-spending'] });
      void queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['recent-transactions'] });
      setStep('SUCCESS');
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      setErrorMessage(error.response?.data?.error?.message || 'Could not confirm. Check import history before retrying.');
    },
  });

  if (!isOpen) return null;

  const chooseFile = (file?:File) => {
    if (file && !previewMutation.isPending) {
      if (file.size > 10 * 1024 * 1024 || getFileFormat(file) === 'UNKNOWN') {
        setSelectedFile(null);
        setErrorMessage('Use a PDF, Excel or delimited text file up to 10 MB.');
        setPdfPassword('');
        return;
      }
      setSelectedFile(file);
      setPdfPassword('');
      setShowPassword(false);
      setErrorMessage(null);
    }
  };

  const handleReset = () => {
    setStep('UPLOAD');
    correct.reset();
    setEditing(undefined);
    setAck(false);
    setLinkRows([]);
    previewMutation.reset();
    setBalances({ opening: '', closing: '' });
    setShowPassword(false);
    setKeep(new Set());
    setFilters(defaults);
    setSelectedFile(null);
    setPdfPassword('');
    setPreviewData(null);
    setReviews({});
    setPage(0);
    setBatch(undefined);
    setSkipDuplicates(true);
    setErrorMessage(null);
    onClose();
  };

  return (
    <div className={'analyzer analyzer-'+step}>
      {notice&&<div role="status" className="fs-toast">{notice}</div>}
      <div aria-labelledby="statement-import-title" className="analyzer-body">
        <div className="split statement-head">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-xl text-blue-600">
              <ChartNoAxesCombined size={22} aria-hidden="true" />
            </div>
            <div>
              <h1 tabIndex={-1} id="statement-import-title" className="text-lg font-bold text-gray-900">{step === 'PREVIEW' ? 'Statement report' : 'Statement analyzer'}</h1>
              <p className="text-xs text-gray-500">
                {step === 'PREVIEW' ? [previewData?.fileName,account?.name,'Unsaved preview'].join(' · ') : 'Review a statement before deciding what to save.'}
              </p>
            </div>
          </div>
          {step==='PREVIEW'&&<button type="button" className="action-button action-primary ml-auto" onClick={()=>showRows(true)}>Review &amp; import</button>}
          <button
            onClick={handleReset}
            aria-label="Close statement import"
            disabled={confirmMutation.isPending || previewMutation.isPending || correct.isPending}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"
          >
            ✕
          </button>
        </div>

        {step==='UPLOAD'&&<ol className="steps">{['Upload','Analyze','Review','Explore','Import (optional)'].map((item,i)=><li key={item} aria-current={i===(previewMutation.isPending?1:0)?'step':undefined}>{item}</li>)}</ol>}
        {accountsError&&<p className="notice notice-error" role="alert">Accounts unavailable. <button onClick={()=>void retryAccounts()}>Retry</button></p>}
        {previewMutation.isPending && <div id="analysis-live" role="status" className="notice flex-col !items-start sm:flex-row sm:!items-center">
          <div className="flex items-center gap-3"><LoadingSpinner/><strong>{scanProgress || 'Reading statement…'}</strong></div>
          <p className="flex-1 text-sm">Review categories and balances before saving. Leaving this page stops the preview.</p>
          <button className="min-h-11 text-sm font-semibold underline" type="button" onClick={() => {
            scanAbort.current?.abort(); setScanProgress('Stopping analysis…');
          }}>Cancel analysis</button></div>}
        {errorMessage && (
          <div role="alert" className="mt-4 rounded-xl bg-red-50 p-4 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <CircleAlert size={18} aria-hidden/>
            <span>{errorMessage}</span>
          </div>
        )}

        {(step === 'UPLOAD' || step === 'SUCCESS') && (
          <button type="button" disabled={previewMutation.isPending} onClick={() => { setStep('HISTORY'); setErrorMessage(null); }}
            className="mt-4 text-sm font-semibold text-blue-700 underline">
            View import history
          </button>
        )}
        {step === 'HISTORY' && (
          <section className="mt-4 space-y-3" aria-label="Import history">
            <button type="button" onClick={() => setStep('UPLOAD')} className="text-sm text-blue-700 underline">
              Back to upload
            </button>
            {history.isPending && <p role="status">Loading history…</p>}
            {history.isError && <p role="alert">Could not load import history. <button type="button" onClick={() => void history.refetch()} className="underline">Retry</button></p>}
            {history.data?.length === 0 && <p>No statements imported yet.</p>}
            <ul className="divide-y divide-gray-200">
              {history.data?.map(item => (
                <li key={item.id} className="space-y-1 py-3 text-sm">
                  <p className="break-words font-semibold">{item.fileName}</p>
                  <p className="text-gray-600">{formatDate(item.startedAt)} · {item.status.toLowerCase()}</p>
                  <p>{item.successfulRows} imported · {item.duplicateRows} duplicate rows · {item.failedRows} rejected</p>
                  {!!item.rejectionDetails?.length && (
                    <details>
                      <summary className="cursor-pointer text-blue-700">View rejected rows</summary>
                      <ul className="space-y-1 py-1">
                        {item.rejectionDetails.map(issue => <li key={issue.rowNumber}>Row {issue.rowNumber} · {issue.message}</li>)}
                      </ul>
                      {item.failedRows > item.rejectionDetails.length && <p>Showing the first {item.rejectionDetails.length} rejections.</p>}
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* STEP 1: UPLOAD */}
        {step === 'UPLOAD' && (
          <fieldset disabled={previewMutation.isPending} className="surface upload-form min-w-0 space-y-4">
            <legend className="sr-only">Analyze your statement</legend>
            {sample && pocket && !selectedFile && (
              <div className="split rounded-xl bg-blue-50 p-3">
                <div className="text-sm text-slate-800">
                  <strong>Try a sample statement</strong>
                  <p className="mt-1 text-xs text-slate-600">8 entries · Demo Pocket · ₹2,000.00 opening balance</p>
                </div>
                <button type="button" className="action-button action-secondary" onClick={() => {
                  setSelectedAccountId(pocket.id);
                  chooseFile(sample);
                }}>Use sample</button>
              </div>
            )}
            {/* Target Account Picker */}
            <div>
              <label htmlFor="statement-target-account" className="block text-xs font-semibold uppercase tracking-wider text-gray-600">
                Target Financial Account
              </label>
              <select
                id="statement-target-account"
                value={selectedAccountId}
                onChange={(e) => {
                  if (selectedFile === sample) setSelectedFile(null);
                  setSelectedAccountId(e.target.value);
                }}
                className="mt-1.5 block w-full rounded-xl border border-gray-300 px-3.5 py-2.5 text-sm font-medium text-gray-800 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all"
              >
                <option value="">Choose an account</option>
                {accounts?.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatCurrency(acc.currentBalance, acc.currency)})
                  </option>
                ))}
              </select>
              {accounts?.length === 0 && (
                <p className="mt-2 text-sm text-slate-700">
                  <Link to="/accounts" className="dashboard-text-button" onClick={handleReset}>Add a financial account</Link>
                  {' '}in your statement currency, then return here to upload your file.
                </p>
              )}
            </div>

            <p className="text-xs leading-5 text-gray-600">
              Use a single account and currency. Numeric dates are day first or ISO. For best results, export separate debit and credit columns or include DR/CR.
            </p>
            <label className={'drop'+(dragging?' dragging':'')}
              onDragOver={e=>{e.preventDefault();setDragging(true)}} onDragLeave={()=>setDragging(false)}
              onDrop={e=>{e.preventDefault();setDragging(false);
                if(previewMutation.isPending)return;
                if(e.dataTransfer.files.length!==1){setErrorMessage('Choose one statement at a time.');return}
                chooseFile(e.dataTransfer.files[0])}}>
              <input className="sr-only" aria-label="Click to select file" type="file" accept=".pdf,.xlsx,.xls,.csv,.tsv,.txt"
                onChange={e=>{chooseFile(e.target.files?.[0]);e.target.value=''}}/>
              {selectedFile?<>
                {fileFormat==='PDF'?<FileText size={32}/>:<FileSpreadsheet size={32}/>}
                <strong>{selectedFile.name}</strong>
                <span>{fileFormat} · {(selectedFile.size/1024).toLocaleString('en-IN',{maximumFractionDigits:1})} KB</span>
              </>:<><PaperArt/><strong>Drop a statement here</strong>
               <span>PDF, Excel, CSV, TSV or TXT · 10 MB · 10,000 rows</span></>}
              <span className="action-button action-secondary">{selectedFile?'Choose another file':'Browse files'}</span>
            </label>
            <p className="text-xs leading-5 text-gray-600">
              Compare row counts and balances with your statement before importing.
              FinSight processes your file on the server. The preview expires after 20 minutes. No transactions are saved until you confirm.
            </p>
            {fileFormat === 'PDF' && (
              <div className="rounded-xl bg-amber-50/70 p-4 border border-amber-200/80 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                    <span>Statement Password (Optional)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-xs font-medium text-amber-700 hover:text-amber-900"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                <input
                  aria-label="Statement password" type={showPassword ? 'text' : 'password'}
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  placeholder="Enter password if your PDF is password-protected"
                  className="block w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
                <p className="text-[11px] text-amber-800">
                  Only enter a password for protected PDFs. Supported INR scans (up to 12 pages) are read on this device. FinSight receives the file, password if required and extracted rows for validation.
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
              <button
                type="button"
                onClick={handleReset}
                className="action-button action-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!selectedFile || !account || fileFormat === 'UNKNOWN' || previewMutation.isPending}
                onClick={() => previewMutation.mutate()}
                className="action-button action-primary"
              >
                {previewMutation.isPending ? 'Analysis in progress' : 'Parse & Preview Statement'}
              </button>
            </div>
          </fieldset>
        )}

        {step==='UPLOAD'&&<aside className="guide surface"><h2>Before you start</h2>
         <p>For the clearest results, use the original digital PDF or spreadsheet from your bank.</p>
         <p>Choose the same account and currency as your statement. Compare uncertain entries with the original.</p>
         <p>Scanned PDFs need a supported layout. A CSV export can help when a scan is unclear.</p>
         <RuleManager/></aside>}
        {step === 'PREVIEW' && previewData && account && (
          <div className="mt-4 space-y-4">
            {rec && <StatementQuality rows={rows} rec={rec} message={integrity} currency={account.currency} />}
            {expired&&<p className="notice notice-error" role="alert">This preview has expired. <button onClick={()=>{setStep('UPLOAD');setPreviewData(null)}}>Analyze the file again</button></p>}
            <div className="split" id="report-sections">
             <Switcher values={['Overview','Spending','People & merchants','Transactions','Review'] as const} current={tab} select={setTab} label="Statement sections"/>
             <span className="muted">{selection.rows.length} of {rows.length} rows · {previewData.errorRows} excluded</span>
            </div>
            <StatementReport tab={tab} rows={rows} matches={selection.rows} filters={filters}
              currency={account.currency} update={update} error={selection.error}
              balanceMessage={[rec && integrity, rec?.difference != null && ('Calculated ' + figure(rec.observedClosing,account.currency) + ' · Reported ' + figure(rec.closing,account.currency) + ' · Difference ' + figure(rec.difference,account.currency)), balanceCheck?.message].filter(Boolean).join(' ')} />
            {(tab==='Review'||tab==='Transactions')&&<>
            {tab==='Review'&&<div className="surface"><h2>Review before saving</h2>
            <p className="muted my-2">Check the original for errors and repeated payments. Filters change the list, while saving uses all included entries.</p>
            <div className="flex flex-wrap gap-2">{([['errors','Errors'],['failed','Failed'],['matches','Possible duplicates'],['uncategorized','Uncategorized'],['','All rows']] as const).map(([review,label])=>
              <button key={review} className="action-button action-secondary" type="button" aria-pressed={filters.review===review} onClick={()=>update({...defaults,review})}>{label}</button>)}</div></div>}
            <details className="rounded-xl border border-gray-200 p-3 text-sm">
              <summary className="cursor-pointer font-semibold">Check bank balances · optional</summary>
              <p className="mt-2 text-xs leading-5 text-gray-600">
                Enter the opening and closing balances printed on the bank statement in {account.currency}.
                This uses all valid rows, including matches, regardless of filters. Equal balances can still hide offsetting errors.
              </p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                {(['opening', 'closing'] as const).map(key => (
                  <label key={key} className="min-w-0 flex-1 basis-32 text-xs">
                    {key === 'opening' ? 'Opening balance' : 'Closing balance'}
                    <input type="text" value={balances[key]} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
                      onChange={event => setBalances({ ...balances, [key]: event.target.value })} />
                  </label>
                ))}
                <button type="button" className="action-button action-quiet" onClick={() => setBalances({ opening: '', closing: '' })}>
                  Clear balances
                </button>
              </div>
            </details>
            {balanceCheck && <p role="status" className={'text-sm font-semibold ' + (balanceCheck.matches ? 'text-emerald-700' : 'text-rose-700')}>
              {balanceCheck.message}
            </p>}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-4">
              <h4 className="font-bold">Payment history · {selection.rows.length} {selection.rows.length === 1 ? 'row' : 'rows'}</h4>
              {uncategorized > 0 && <button type="button" className="text-xs font-semibold text-blue-700 underline"
                onClick={() => update({ ...defaults, review: 'uncategorized' })}>
                Review {uncategorized} uncategorized
              </button>}
            </div>
            {previewData.duplicateRows > 0 && (
              <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                <p>Matches share a date, amount, direction and description. Repeated purchases can be legitimate. Keep them individually below.</p>
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={skipDuplicates} disabled={confirmMutation.isPending}
                    onChange={e => setSkipDuplicates(e.target.checked)} />
                  Skip matches unless individually kept
                </label>
              </div>
            )}
            {pages > 1 && <StatementIndex key={JSON.stringify(filters)} rows={selection.rows} currency={account.currency}
              inspect={index => {
                const entry = selection.rows[index];
                if (!entry) return;
                setPage(Math.floor(index / 25));
                requestAnimationFrame(() => {
                  const target = document.getElementById('statement-row-' + entry.rowNumber);
                  target?.focus({preventScroll:true});
                  target?.scrollIntoView?.({block:'center',inline:'nearest'});
                });
              }} />}
            {pages > 1 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>Page {currentPage + 1} of {pages}</span>
              <div className="flex gap-3">
                <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)} className="action-button action-secondary">Previous</button>
                <button type="button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)} className="action-button action-secondary">Next</button>
              </div>
            </div>}
              {/* Statement rows */}
              {editRow && <div id="statement-edit">
                <EditRow key={editRow.rowNumber} row={editRow} cancel={() => setEditing(undefined)}
                  submit={v => correct.mutate(v)} busy={correct.isPending} />
                {correct.isError && <p className="mt-2 text-sm text-red-700" role="alert">
                  {(correct.error as {response?:{data?:{error?:{message:string}}}}).response?.data?.error?.message || 'Check the date, direction and exact amount.'}
                </p>}
              </div>}
              <div key={currentPage} className="statement-rows max-h-[60vh] overflow-auto rounded-xl border border-gray-200">
                <table className="min-w-full divide-y divide-gray-200 text-xs">
                  <thead className="bg-gray-50 text-gray-600 uppercase tracking-wider text-left font-semibold sticky top-0">
                    <tr>
                      <th className="px-3.5 py-2.5">#</th>
                      <th className="px-3.5 py-2.5">Date</th>
                      <th className="px-3.5 py-2.5">Description</th>
                      <th className="px-3.5 py-2.5">Category</th>
                      <th className="px-3.5 py-2.5 text-right">Amount</th>
                      <th className="px-3.5 py-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {pageRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center py-8 text-gray-400">
                          No transactions found matching this filter.
                        </td>
                      </tr>
                    ) : (
                      pageRows.map((row) => {
                        const uncategorized = row.uncategorized;
                        const review = reviews[row.rowNumber];
                        return (
                          <tr
                            key={row.rowNumber}
                            id={'statement-row-' + row.rowNumber}
                            tabIndex={-1}
                            className={`hover:bg-gray-50/70 transition-colors ${
                              row.duplicate ? 'bg-amber-50/30' : row.validationError ? 'bg-red-50/30' : ''
                            }`}
                          >
                            <td className="px-3.5 py-2.5 text-gray-400 font-mono">{row.rowNumber}
                              {row.source?.page && <span className="block whitespace-nowrap text-gray-600">p. {row.source.page}</span>}
                            </td>
                            <td className="px-3.5 py-2.5 text-gray-700 whitespace-nowrap">
                              {row.date ? formatDate(row.date) : '—'}
                            </td>
                            <td className="px-3.5 py-2.5 text-gray-900 font-medium break-words max-w-xs">
                              <RowDetails row={row} />
                              {!row.failed && <button type="button" className="mt-1 block text-blue-700 underline" disabled={correct.isPending || confirmMutation.isPending}
                                onClick={() => {
                                  correct.reset(); setEditing(row.rowNumber);
                                  requestAnimationFrame(() => document.getElementById('statement-edit')?.scrollIntoView?.({ block:'center' }));
                                }}>Edit row {row.rowNumber}</button>}
                              {row.possibleTransferId && <div className="my-2 rounded-lg bg-amber-50 p-2 text-amber-900">
                                <Link target="_blank" rel="noopener" className="underline" to={'/transactions?evidence=' + row.possibleTransferId}>Check opposite movement</Link>
                                <label className="mt-1 block"><input type="checkbox" checked={linkRows.includes(row.rowNumber)}
                                  disabled={!row.included || confirmMutation.isPending}
                                  onChange={e => setLinkRows(e.target.checked ? [...linkRows,row.rowNumber] : linkRows.filter(n => n !== row.rowNumber))} />
                                  Link both as my own transfer on import. Both leave ledger income and spending totals.</label>
                              </div>}
                              {row.validationError && <span className="block whitespace-normal text-red-700">{row.validationError}</span>}
                            </td>
                            <td className="px-3.5 py-2.5">
                              {!row.validationError && (
                                <div className="min-w-44 space-y-1">
                                  <select
                                    aria-label={`Category for row ${row.rowNumber}`}
                                    disabled={!row.included || confirmMutation.isPending}
                                    className="w-full rounded border border-slate-300 px-2 py-1"
                                    value={review
                                      ? review.categoryId ?? ''
                                      : row.savedRule || row.categoryName ? row.suggestedCategoryId ?? 'original' : 'original'}
                                    onChange={event => {
                                      setNotice('Category updated in this preview.');
                                      const categoryId = event.target.value;
                                      setReviews(current => {
                                        const next = { ...current };
                                        if (categoryId === 'original') delete next[row.rowNumber];
                                        else next[row.rowNumber] = { rowNumber: row.rowNumber, categoryId: categoryId || undefined, saveRule: false };
                                        return next;
                                      });
                                    }}
                                  >
                                    <option value="original">{row.savedRule ? 'Use saved rule' : row.categoryName || 'Default category'}</option>
                                    <option value="">Uncategorized</option>
                                    {categories?.filter(category => category.type === (row.direction === 'CREDIT' ? 'INCOME' : 'EXPENSE'))
                                      .map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                                  </select>
                                  {row.uncategorized && row.group !== 'Uncategorized' &&
                                    <p className="text-slate-600">{row.group}</p>}
                                  {!review && row.categoryEvidence && (
                                    <p className="text-xs text-slate-600">{row.categoryEvidence}</p>
                                  )}
                                  {!review && row.suggestedCategoryName && (
                                    <p className="text-slate-600">{row.savedRule ? 'Saved rule' : 'Suggested'} · {row.suggestedCategoryName}</p>
                                  )}
                                  {row.suggestedCategoryId && !row.savedRule && !row.categoryName && !review && (
                                    <button type="button" disabled={confirmMutation.isPending || !row.included}
                                      className="text-blue-700 underline disabled:text-slate-400"
                                      onClick={() => setReviews(current => ({
                                        ...current, [row.rowNumber]: { rowNumber: row.rowNumber, categoryId: row.suggestedCategoryId, saveRule: false },
                                      }))}>
                                      Use suggestion for row {row.rowNumber}
                                    </button>
                                  )}
                                  {row.normalizedMerchant && review?.categoryId && row.included && (
                                    <button type="button" className="text-left text-blue-700 underline"
                                      disabled={confirmMutation.isPending}
                                      onClick={() => setReviews(current => {
                                        const next = { ...current };
                                        for (const other of selection.rows) {
                                          if (other.included && other.direction === row.direction && other.uncategorized
                                            && !next[other.rowNumber] && other.normalizedMerchant?.toLowerCase() === row.normalizedMerchant?.toLowerCase()) {
                                            next[other.rowNumber] = { rowNumber: other.rowNumber, categoryId: review.categoryId, saveRule: false };
                                          }
                                        }
                                        return next;
                                      })}>
                                      Apply to uncategorized {row.normalizedMerchant} rows of this type in this selection
                                    </button>
                                  )}
                                  {row.normalizedMerchant && review?.categoryId && (
                                    <label className="flex items-start gap-1">
                                      <input type="checkbox" checked={review.saveRule}
                                        disabled={confirmMutation.isPending || !row.included}
                                        onChange={event => setReviews(current => ({
                                          ...current, [row.rowNumber]: { ...review, saveRule: event.target.checked },
                                        }))} />
                                      Use for future {row.normalizedMerchant} charges of this type
                                    </label>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="px-3.5 py-2.5 font-bold text-right whitespace-nowrap">
                              {row.amount !== null ? (
                                <span className={row.direction === 'CREDIT' ? 'text-emerald-700' : 'text-rose-700'}>
                                  {row.direction === 'CREDIT' ? '+' : '-'} {money(row.amount, account.currency)}
                                </span>
                              ) : '—'}
                            </td>
                            <td className="space-y-2 px-3.5 py-2.5 text-center whitespace-nowrap">
                              {row.validationError ? (
                                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                                  Error
                                </span>
                              ) : row.duplicate ? (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                  {row.duplicateReason === 'IN_FILE' ? 'Repeated in file' : 'Existing match'}
                                </span>
                              ) : uncategorized ? (
                                <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800">
                                  Uncategorized
                                </span>
                              ) : (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  Valid
                                </span>
                              )}
                              {row.duplicate && skipDuplicates && (
                                <label className="flex items-center justify-center gap-2">
                                  <input type="checkbox" checked={keep.has(row.rowNumber)} disabled={confirmMutation.isPending}
                                    onChange={() => setKeep(current => {
                                      const next = new Set(current);
                                      if (next.has(row.rowNumber)) next.delete(row.rowNumber);
                                      else next.add(row.rowNumber);
                                      return next;
                                    })} />
                                  Keep row {row.rowNumber}
                                </label>
                              )}
                              {row.matchingTransactionId && (
                                <Link to={`/transactions?evidence=${row.matchingTransactionId}`}
                                  target="_blank" rel="noopener" className="block text-blue-700 underline">View match</Link>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {needsReview && <label className="block rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /> I checked scanned and edited rows against the original and understand that {previewData.errorRows} unresolved entries will be excluded.
              </label>}
              <p className="rounded-xl bg-blue-50 p-3 text-xs leading-5 text-blue-900">
                <strong>Ready to import {included} of {rows.length} rows into {account.name}.</strong>{' '}
                Filters only change the report. Confirmation covers the whole file with your duplicate choices.
                Close the preview to leave without importing.
                {balanceCheck?.matches === false && <strong className="block text-rose-700">Review or clear the bank balances to continue.</strong>}
              </p>
              <div className="flex justify-between gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => { setStep('UPLOAD'); setErrorMessage(null); setPreviewData(null); previewMutation.reset(); }}
                  disabled={correct.isPending || confirmMutation.isPending}
                  className="action-button action-secondary"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={expired || confirmMutation.isPending || !!editing || (needsReview && !ack) || rec?.status === 'MISMATCH' || !included || !!selection.error || balanceCheck?.matches === false}
                  onClick={() => setConfirming(true)}
                  className="action-button action-primary"
                >
                  {confirmMutation.isPending ? <LoadingSpinner size="sm" className="mr-2 border-white" /> : null}
                  Confirm import
                </button>
              </div>
              {confirming&&<Panel compact title="Save transactions?" close={()=>setConfirming(false)}>
                <p className="py-4 text-sm">Save {included} of {rows.length} entries to {account.name} ({account.currency}). {rows.length-included} will be skipped. This includes all selected entries even when filters hide them.</p>
                <div className="split"><button className="action-button action-secondary" onClick={()=>setConfirming(false)}>Keep reviewing</button>
                <button className="action-button action-primary" disabled={expired||confirmMutation.isPending}
                 onClick={()=>{setConfirming(false);confirmMutation.mutate()}}>Save {included} {included===1?'entry':'entries'}</button></div>
              </Panel>}
            </>}
          </div>
        )}

        {/* STEP 3: SUCCESS */}
        {step === 'SUCCESS' && (
          <div className="py-10 text-center space-y-4">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 text-3xl shadow-xs">
              ✓
            </div>
            <h4 className="text-xl font-extrabold text-gray-900">Statement import complete</h4>
            <p className="text-sm text-gray-500 max-w-md mx-auto leading-relaxed">
              {batch && `${batch.successfulRows} imported · ${batch.duplicateRows} skipped as duplicates · ${batch.failedRows} rejected`}
            </p>
            <div className="pt-4">
              <button
                onClick={handleReset}
                className="action-button action-primary"
              >
                Return to Transactions
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import type { Category, TransactionDirection } from '@/types/finance';

export interface CsvPreviewRow {
  rowNumber: number;
  scanPage?: number;
  source?: {page?: number; method?: string; balance?: string; original?: string; recognition?: number; top?: number; bottom?: number;
    fields?: { bank?: string; accountType?: string; valueDate?: string; transactionId?: string; amount?: string; side?: string }};
  narration?: {channel?: string; counterparty?: string; vpa?: string; type?: string; evidence?: string;
    reference?: string; bank?: string; remark?: string};
  possibleTransferId?: string;
  date?: string;
  description?: string;
  merchant?: string;
  exactAmount?: string;
  direction?: TransactionDirection;
  categoryName?: string;
  duplicate: boolean;
  validationError?: string;
  normalizedMerchant?: string;
  duplicateReason?: 'IN_FILE' | 'EXISTING';
  matchingTransactionId?: string;
  suggestedCategoryId?: string;
  suggestedCategoryName?: string;
  estimatedCategory?: string;
  categoryEvidence?: string;
  savedRule: boolean;
}

export interface RowReview {
  rowNumber: number;
  categoryId?: string;
  saveRule: boolean;
}

// A unit is 1/10,000 of the account currency, matching PostgreSQL numeric(19,4).
const scale = 10000n;
const grouped = new Intl.NumberFormat('en-IN');

export function units(text: string): bigint | null {
  if (!/^\d{1,15}(?:\.\d{1,4})?$/.test(text)) return null;
  const [whole = '', fraction = ''] = text.split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(4, '0'));
}

export function money(value: bigint, currency: string): string {
  const magnitude = value < 0n ? -value : value;
  const decimals = (magnitude % scale).toString().padStart(4, '0').replace(/0{1,2}$/, '');
  const prefix = currency === 'INR' ? '₹' : currency + ' ';
  return (value < 0n ? '−' : '') + prefix + grouped.format(magnitude / scale) + '.' + decimals;
}

// Round once, half up. Only percentages and bar lengths are converted to numbers.
export function fraction(value: bigint, divisor: bigint): bigint {
  return divisor > 0n ? (value + divisor / 2n) / divisor : 0n;
}

export function percentage(part: bigint, total: bigint): number {
  return Number(fraction(part * 1000n, total)) / 10;
}

const clean = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const tea = /(?:^|[^\p{L}\p{N}])(tea|chai|chaiwala|coffee|café|cafe)(?![\p{L}\p{N}])/u;
const transfer = /\b(transfers?|neft|rtgs|imps|own account|self transfer)\b/;
const hints: [RegExp, string][] = [
  [tea, 'Tea & coffee'],
  [/\b(groceries|grocery|supermarket|bigbasket|blinkit)\b/, 'Groceries'],
  [/\b(swiggy|zomato|restaurant|dining|bakery)\b/, 'Dining'],
  [/\b(uber|ola|metro|railway|parking|irctc)\b/, 'Transport'],
  [/\b(electricity|broadband|utility bill|recharge)\b/, 'Utilities'],
  [/\b(amazon|flipkart|myntra)\b/, 'Shopping'],
  [/\b(atm|cash withdrawal)\b/, 'Cash withdrawals'],
  [transfer, 'Possible transfers'],
];

export function prepareRows(rows: CsvPreviewRow[], reviews: Record<number, RowReview>,
                            categories: Category[], skipDuplicates: boolean, keep: Set<number>) {
  const names = new Map(categories.map(category => [category.id, category.name]));
  return rows.map(row => {
    const review = reviews[row.rowNumber];
    const source = row.categoryName?.trim();
    const category = review ? names.get(review.categoryId ?? '')
      : row.savedRule ? row.suggestedCategoryName
      : source && clean(source) !== 'uncategorized' ? row.suggestedCategoryName || source : undefined;
    const failed = /\b(failed|declined|unsuccessful)\b/i.test(row.description ?? '');
    const reversal = /\b(refund|reversal|reversed|chargeback|returned)\b/i.test(row.description ?? '');
    const n = row.narration;
    const channel = n?.channel || 'Other';
    const merchant = n?.counterparty || row.merchant || row.normalizedMerchant || row.description || '';
    // Do not merge two people with the same display name but different addresses.
    const payee = n?.vpa && n.counterparty && n.type !== 'Merchant' ? merchant + ' · ' + n.vpa : merchant;
    const description = clean([row.description, merchant].join(' '));
    // A server explanation without a category means the classifier deliberately abstained.
    const hint = !category && !review && !row.validationError
      ? row.categoryEvidence ? row.estimatedCategory
      : row.direction === 'DEBIT' ? hints.find(([pattern]) => pattern.test(description))?.[1] : undefined
      : undefined;
    const group = category || (hint ? hint + ' · estimated' : 'Uncategorized');
    const haystack = clean([description, group, channel, n?.reference, n?.vpa, n?.bank, row.source?.fields?.transactionId, row.source?.original].join(' '));
    const amount = row.validationError ? null : units(row.exactAmount ?? '');
    const included = amount !== null && (!row.duplicate || !skipDuplicates || keep.has(row.rowNumber));
    return { ...row, failed, reversal, amount, included, group, haystack, uncategorized: !category,
      channel, payee: payee.trim().replace(/\s+/g, ' '), tea: category ? tea.test(clean(category)) : !!hint && (hint === 'Café purchases' || hint === 'Tea & coffee'),
      transfer: category ? transfer.test(clean(category)) : hint === 'Possible transfers' };
  });
}

export type Entry = ReturnType<typeof prepareRows>[number];

export interface Filters {
  search: string;
  from: string;
  to: string;
  minimum: string;
  maximum: string;
  direction: '' | TransactionDirection;
  group: string;
  payee: string;
  channel: string;
  month: string;
  focus: '' | 'small' | 'tea' | 'transfers';
  review: '' | 'failed' | 'reversals' | 'matches' | 'errors' | 'uncategorized';
  proposed: boolean;
  threshold: string;
}

export const defaults: Filters = {
  search: '', from: '', to: '', minimum: '', maximum: '', direction: '', group: '',
  payee: '', channel: '', month: '', focus: '', review: '', proposed: false, threshold: '100',
};

export function filterStatement(rows: Entry[], filters: Filters) {
  const { from, to, minimum, maximum, proposed, focus, review, month, group, direction, payee } = filters;
  const min = units(minimum || '0');
  const max = units(maximum || '999999999999999.9999');
  const threshold = units(filters.threshold);
  const empty: Entry[] = [];
  if (from && to && from > to) return { rows: empty, error: 'Start date must be on or before the end date.' };
  if (min === null || max === null || !threshold) {
    return { rows: empty, error: 'Enter amounts without commas, up to four decimal places. The small payment limit must be positive.' };
  }
  if (min > max) return { rows: empty, error: 'Minimum amount must be at most the maximum amount.' };
  const search = clean(filters.search);
  const filtered = rows.filter(row => {
    if (proposed && !row.included) return false;
    if (review === 'failed' && !row.failed) return false;
    if (review === 'reversals' && !row.reversal) return false;
    if (review === 'errors' && !row.validationError) return false;
    if (review === 'matches' && !row.duplicate) return false;
    if (review === 'uncategorized' && (!row.uncategorized || row.validationError)) return false;
    if (search && !row.haystack.includes(search)) return false;
    if (month && row.date?.slice(0, 7) !== month) return false;
    if (from && (!row.date || row.date < from)) return false;
    if (to && (!row.date || row.date > to)) return false;
    if (direction && row.direction !== direction) return false;
    if (group && clean(group) !== clean(row.group)) return false;
    if (filters.channel && row.channel !== filters.channel) return false;
    if (payee && clean(payee) !== clean(row.payee)) return false;
    if ((minimum || maximum) && (row.amount === null || row.amount < min || row.amount > max)) return false;
    if (focus && (row.direction !== 'DEBIT' || row.amount === null || row.amount > threshold)) return false;
    if (focus === 'tea' && !row.tea) return false;
    if (focus === 'transfers' && !row.transfer) return false;
    return true;
  });
  return { rows: filtered, error: '' };
}

export interface Bucket { name: string; total: bigint; count: number }
function add(groups: Map<string, Bucket>, name: string, amount: bigint) {
  const key = clean(name);
  const bucket = groups.get(key) ?? { name, total: 0n, count: 0 };
  bucket.total += amount;
  bucket.count++;
  groups.set(key, bucket);
}

function ranking(groups: Map<string, Bucket>) {
  return [...groups.values()].sort((a, b) => a.total === b.total
    ? b.count - a.count || a.name.localeCompare(b.name) : a.total > b.total ? -1 : 1);
}

export function summarize(rows: Entry[], threshold: bigint) {
  let largest: Entry | undefined;
  const reversals = { count: 0, credits: 0n, debits: 0n };
  const outgoing = new Map<string, Bucket>();
  const businesses = new Map<string, Bucket>();
  const months = new Map<string, Bucket>();
  const groups = new Map<string, Bucket>();
  const payees = new Map<string, Bucket>();
  const channels = new Map<string, Bucket>();
  const sources = new Map<string, Bucket>();
  const incoming = new Map<string, Bucket>();
  const repeats = new Map<string, { name: string; total: bigint; dates: Set<string> }>();
  const small = new Map<string, Bucket>();
  let debits = 0n, credits = 0n;
  let debitCount = 0, creditCount = 0, flagged = 0;
  let first = '', last = '';
  for (const row of rows) {
    if (row.amount === null || !row.date || !row.direction) continue;
    if (!first || row.date < first) first = row.date;
    if (row.date > last) last = row.date;
    if (row.duplicate) flagged++;
    if (row.reversal) {
      reversals.count++;
      if (row.direction === 'DEBIT') reversals.debits += row.amount;
      else reversals.credits += row.amount;
    }
    const month = row.date.slice(0, 7);
    if (row.direction === 'CREDIT') {
      if (row.narration?.type === 'Organization' && row.payee) add(businesses, row.payee, row.amount);
      credits += row.amount;
      creditCount++;
      add(incoming, month, row.amount);
      if (row.payee) add(sources, row.payee, row.amount);
      if (!months.has(month)) months.set(month, { name: month, total: 0n, count: 0 });
      continue;
    }
    if (!largest || row.amount > largest.amount!) largest = row;
    debits += row.amount;
    if (row.narration?.counterparty) add(outgoing, row.payee, row.amount);
    debitCount++;
    add(months, month, row.amount);
    add(channels, row.channel, row.amount);
    if (row.payee && (row.narration?.counterparty || row.normalizedMerchant || row.merchant)) {
      const key = clean(row.payee) + '|' + row.exactAmount;
      const series = repeats.get(key) ?? { name: row.payee, dates: new Set<string>(), total: 0n };
      series.total += row.amount;
      series.dates.add(row.date);
      repeats.set(key, series);
    }
    add(groups, row.group, row.amount);
    if (row.payee) add(payees, row.payee, row.amount);
    if (row.amount <= threshold) {
      add(small, 'small', row.amount);
      if (row.tea) add(small, 'tea', row.amount);
      if (row.transfer) add(small, 'transfers', row.amount);
    }
  }
  const byMonth = [...months.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { largest, reversals, businesses: ranking(businesses), identified: ranking(outgoing), debits, credits, debitCount, creditCount, flagged, first, last, net: credits - debits,
    months: byMonth, average: fraction(debits, BigInt(byMonth.length)), small,
    sources: ranking(sources), channels: ranking(channels), incoming,
    recurring: [...repeats.values()].filter(s => {
      const dates = [...s.dates].sort().slice(-3).map(d => Date.parse(d) / 86400000);
      return dates.length === 3 && dates.slice(1).every((d, i) => d - dates[i]! >= 26 && d - dates[i]! <= 35);
    }).sort((a,b) => a.total === b.total ? 0 : a.total > b.total ? -1 : 1),
    groups: ranking(groups), payees: ranking(payees) };
}

function signedUnits(value: string) {
  const amount = units(value.replace(/^[+-]/, ''));
  return amount !== null && value.startsWith('-') ? -amount : amount;
}

// Reconcile the original bank movements, independent of filters and ledger overlap.
export function checkBalances(rows: Entry[], opening: string, closing: string, currency: string) {
  if (!opening && !closing) return null;
  const start = signedUnits(opening);
  const end = signedUnits(closing);
  if (start === null || end === null) {
    return { matches: false, message: 'Enter both balances without commas, with up to four decimal places.' };
  }
  let expected = start;
  for (const row of rows) {
    if (row.amount !== null) expected += row.direction === 'DEBIT' ? -row.amount : row.amount;
  }
  const difference = end - expected;
  const message = difference === 0n
    ? 'The closing balance matches the net change from all valid statement rows.'
    : 'Expected closing balance ' + money(expected, currency) + '. Bank minus expected is ' + money(difference, currency) + '. Review missing, repeated or reversed entries.';
  return { matches: difference === 0n, message };
}

// Preview questions never leave the browser. Only answer complete, recognized
// requests so an unsupported qualifier cannot silently broaden a calculation.
export function askSelection(input: string, report: ReturnType<typeof summarize>, currency: string,
                             threshold: bigint): { text: string; filter?: Partial<Filters> } {
  const q = clean(input).replace(/[?!.]+$/, '').trim();
  const cash = (amount: bigint) => money(amount, currency);
  const answer = (bucket: Bucket | undefined, label: string, filter: Partial<Filters>) =>
    bucket ? { text: label + ' · ' + cash(bucket.total) + ' across ' + bucket.count +
      (bucket.count === 1 ? ' entry.' : ' entries.'), filter } : { text: 'No matching entries in this selection.' };
  if (/^(?:analy[sz]e (?:my |this )?(?:uploaded )?(?:bank )?statement|summary|net change)$/.test(q))
    return { text: 'Money out ' + cash(report.debits) + ' · Money in ' + cash(report.credits) + ' · Net ' + cash(report.net) };
  if (/^(?:who received (?:the )?most(?: of my money)?|top payee|most frequent payee)$/.test(q)) {
    const top = q.startsWith('most frequent')
      ? report.payees.slice().sort((a,b) => b.count - a.count)[0] : report.payees[0];
    return answer(top, top?.name ?? '', { payee: top?.name, direction: 'DEBIT' });
  }
  if (/^(?:small payments|how much did i spend in small transactions)$/.test(q))
    return answer(report.small.get('small'), 'Debits up to ' + cash(threshold), { focus: 'small', direction: 'DEBIT' });
  const channel = q.match(/^(?:show all |how much did i spend through |how much did i send through )(upi|neft|rtgs|imps|atm|pos|cheque|nach)(?: payments)?$/);
  if (channel) {
    const name = channel[1]!.toUpperCase();
    if (q.startsWith('show all ')) return { text: 'Filter this selection to incoming and outgoing ' + name + ' entries.', filter: { channel: name } };
    return answer(report.channels.find(b => b.name === name), name + ' debits', { direction: 'DEBIT', channel: name });
  }
  if (/^(?:which transactions appear to be reversals|reversals|show reversals)$/.test(q))
    return {text: report.reversals.count + ' possible refunds or reversals · In ' + cash(report.reversals.credits)
      + ' · Out ' + cash(report.reversals.debits), filter: {review:'reversals'}};
  if (q === 'which businesses paid me the most') {
    const top = report.businesses[0];
    return answer(top, top?.name ?? '', { direction:'CREDIT', payee: top?.name });
  }
  if (/^(?:largest payment|what were my largest outgoing payments|largest outgoing payment)$/.test(q)) {
    const r = report.largest;
    if (!r) return {text: 'No outgoing payments in this selection.'};
    return {text: 'Largest debit · ' + cash(r.amount!) + ' · ' + (r.narration?.counterparty || r.merchant || r.channel) +
      ' · Row ' + r.rowNumber, filter: {direction:'DEBIT',minimum:r.exactAmount,maximum:r.exactAmount}};
  }
  const sent = q.match(/^(?:how much (?:money )?did i (?:send|pay) to |paid to |sent to )(.+)$/);
  const received = q.match(/^how much did (.+) send me$/) ?? q.match(/^received from (.+)$/);
  if (sent || received) {
    const name = (sent ?? received)![1]!.replace(/^"(.+)"$/, '$1');
    const buckets = received ? report.sources : report.payees;
    const exact = buckets.filter(b => clean(b.name.split(' · ')[0]!) === name || clean(b.name) === name);
    if (exact.length > 1) return { text: 'Several payment addresses share that name. Select a full payee in the report.' };
    const match = exact[0];
    if (!match) return { text: 'No exact match. Use a full name from this selection.' };
    return answer(match, (received ? 'From ' : 'To ') + match.name,
      { payee: match.name, direction: received ? 'CREDIT' : 'DEBIT' });
  }
  return { text: 'Try a suggested question, “Paid to Rahul” or “Received from Rahul”. Use filters for dates and channels.' };
}

export function signed(s?: string) {
  if (!s) return null;
  const value = units(s.replace(/^-/, ''));
  return value === null ? null : s.startsWith('-') ? -value : value;
}
export function figure(s: string | undefined, currency: string) {
  const v = signed(s);
  return v === null ? s ?? 'Unavailable' : money(v, currency);
}

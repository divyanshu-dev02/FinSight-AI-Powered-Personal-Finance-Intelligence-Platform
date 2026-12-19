import type { Category, TransactionDirection } from '@/types/finance';

export interface CsvPreviewRow {
  rowNumber: number;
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
    const merchant = row.normalizedMerchant || row.merchant || row.description || '';
    const description = clean([row.description, merchant].join(' '));
    const hint = !category && row.direction === 'DEBIT'
      ? hints.find(([pattern]) => pattern.test(description))?.[1] : undefined;
    const group = category || (hint ? hint + ' · estimated' : 'Uncategorized');
    const haystack = clean([description, group].join(' '));
    const amount = row.validationError ? null : units(row.exactAmount ?? '');
    const included = amount !== null && (!row.duplicate || !skipDuplicates || keep.has(row.rowNumber));
    return { ...row, amount, included, group, haystack, uncategorized: !category,
      payee: merchant.trim().replace(/\s+/g, ' '), tea: tea.test(haystack), transfer: transfer.test(haystack) };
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
  month: string;
  focus: '' | 'small' | 'tea' | 'transfers';
  review: '' | 'matches' | 'errors' | 'uncategorized';
  proposed: boolean;
  threshold: string;
}

export const defaults: Filters = {
  search: '', from: '', to: '', minimum: '', maximum: '', direction: '', group: '',
  payee: '', month: '', focus: '', review: '', proposed: false, threshold: '100',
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
    if (review === 'errors' && !row.validationError) return false;
    if (review === 'matches' && !row.duplicate) return false;
    if (review === 'uncategorized' && (!row.uncategorized || row.validationError)) return false;
    if (search && !row.haystack.includes(search)) return false;
    if (month && row.date?.slice(0, 7) !== month) return false;
    if (from && (!row.date || row.date < from)) return false;
    if (to && (!row.date || row.date > to)) return false;
    if (direction && row.direction !== direction) return false;
    if (group && clean(group) !== clean(row.group)) return false;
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
  const months = new Map<string, Bucket>();
  const groups = new Map<string, Bucket>();
  const payees = new Map<string, Bucket>();
  const small = new Map<string, Bucket>();
  let debits = 0n, credits = 0n;
  let debitCount = 0, creditCount = 0, flagged = 0;
  let first = '', last = '';
  for (const row of rows) {
    if (row.amount === null || !row.date || !row.direction) continue;
    if (!first || row.date < first) first = row.date;
    if (row.date > last) last = row.date;
    if (row.duplicate) flagged++;
    const month = row.date.slice(0, 7);
    if (row.direction === 'CREDIT') {
      credits += row.amount;
      creditCount++;
      if (!months.has(month)) months.set(month, { name: month, total: 0n, count: 0 });
      continue;
    }
    debits += row.amount;
    debitCount++;
    add(months, month, row.amount);
    add(groups, row.group, row.amount);
    if (row.payee) add(payees, row.payee, row.amount);
    if (row.amount <= threshold) {
      add(small, 'small', row.amount);
      if (row.tea) add(small, 'tea', row.amount);
      if (row.transfer) add(small, 'transfers', row.amount);
    }
  }
  const byMonth = [...months.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { debits, credits, debitCount, creditCount, flagged, first, last, net: credits - debits,
    months: byMonth, average: fraction(debits, BigInt(byMonth.length)), small,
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

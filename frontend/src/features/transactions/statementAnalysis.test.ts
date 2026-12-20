import { describe, expect, it } from 'vitest';
import {
  askSelection, checkBalances, defaults, filterStatement, money, percentage, prepareRows, summarize, units,
  type CsvPreviewRow, type Entry, type Filters,
} from './statementAnalysis';

function row(rowNumber: number, exactAmount: string, fields: Partial<CsvPreviewRow> = {}): CsvPreviewRow {
  return {
    rowNumber, exactAmount, date: '2025-06-01', description: 'Payment', direction: 'DEBIT',
    duplicate: false, savedRule: false, ...fields,
  };
}

function entries(...rows: CsvPreviewRow[]) {
  return prepareRows(rows, {}, [], true, new Set());
}

function select(rows: Entry[], filters: Partial<Filters>) {
  const result = filterStatement(rows, { ...defaults, ...filters });
  expect(result.error).toBe('');
  return result.rows.map(entry => entry.rowNumber);
}

describe('statement report', () => {
  it('preserves all four decimal places beyond safe integer precision and across sums', () => {
    const maximum = '999999999999999.9999';
    expect(units(maximum)).toBe(9_999_999_999_999_999_999n);
    const report = summarize(entries(row(1, maximum), row(2, '0.0001'), row(3, '0.10'), row(4, '0.2')), 0n);
    expect(report.debits).toBe(10_000_000_000_000_003_000n);
    expect(money(report.net, 'INR')).toBe('−₹1,00,00,00,00,00,00,000.30');
    expect(money(10_001n, 'USD')).toBe('USD 1.0001');
    expect(percentage(1n, 16n)).toBe(6.3);
    expect(percentage(1n, 0n)).toBe(0);
  });

  it('checks the entire file against the bank even when matches would be skipped', () => {
    const all = entries(
      row(1, '125.0001', { direction: 'CREDIT' }),
      row(2, '20'), row(3, '20', { duplicate: true }), row(4, '200', { validationError: 'invalid' })
    );
    expect(checkBalances(all, '', '', 'INR')).toBeNull();
    expect(checkBalances(all, '-5', '80.0001', 'INR')?.matches).toBe(true);
    expect(checkBalances(all, '-5', '80.0002', 'INR')?.message).toContain('₹0.0001');
    for (const value of ['--1', '50,000', '0.00001', '']) {
      expect(checkBalances(all, value, '80', 'INR')?.matches).toBe(false);
    }
  });

  it('matches accented café names and ignores words containing tea', () => {
    const all = entries(row(1, '15', { description: 'UPI/Café' }), row(2, '40', { description: 'Team gift' }));
    expect(select(all, { focus: 'tea' })).toEqual([1]);
  });

  it('sorts observed months and counts credit-only months at zero in the debit average', () => {
    const report = summarize(entries(
      row(1, '14.0001', { date: '2025-06-30' }),
      row(2, '100', { date: '2025-04-01', direction: 'CREDIT' }),
      row(3, '5', { date: '2025-06-30', direction: 'CREDIT' }),
    ), 1_000_000n);
    expect(report).toMatchObject({
      first: '2025-04-01', last: '2025-06-30', debits: 140_001n, credits: 1_050_000n,
      debitCount: 1, creditCount: 2, net: 909_999n, average: 70_001n,
      months: [
        { name: '2025-04', count: 0, total: 0n },
        { name: '2025-06', count: 1, total: 140_001n },
      ],
    });
    expect(report.groups).toEqual([{ name: 'Uncategorized', count: 1, total: 140_001n }]);
    expect(summarize([], 0n)).toMatchObject({ average: 0n, months: [], net: 0n });
  });

  it('separates the statement from the proposed import and retains only selected matches', () => {
    const source = [
      row(1, '20'), row(2, '20', { duplicate: true, duplicateReason: 'IN_FILE' }),
      row(3, '50', { duplicate: true, duplicateReason: 'EXISTING' }),
      row(4, '500', { validationError: 'Invalid date' }),
    ];
    const rows = prepareRows(source, {}, [], true, new Set([2]));
    expect(summarize(rows, 0n)).toMatchObject({ debits: 900_000n, flagged: 2, debitCount: 3 });
    expect(select(rows, { review: 'matches' })).toEqual([2, 3]);
    expect(select(rows, { review: 'errors' })).toEqual([4]);
    expect(select(rows, { proposed: true })).toEqual([1, 2]);
    expect(select(entries(...source), { proposed: true })).toEqual([1]);
    expect(select(prepareRows(source, {}, [], false, new Set()), { proposed: true })).toEqual([1, 2, 3]);
  });

  it('applies reviews, explicit clearing, saved rules and source labels before estimates', () => {
    const saved = { savedRule: true, suggestedCategoryName: 'Dining', categoryName: 'Travel' };
    const rows = prepareRows([
      row(1, '10', saved), row(2, '20', saved), row(3, '30', saved),
      row(4, '40', { categoryName: 'Travel' }),
      row(5, '50', { description: 'Metro', suggestedCategoryName: 'Travel' }),
    ], {
      1: { rowNumber: 1, categoryId: 'food', saveRule: false },
      2: { rowNumber: 2, saveRule: false },
    }, [{ id: 'food', name: 'Food', type: 'EXPENSE', active: true, isSystem: true, createdAt: '2025-01-01' }],
    true, new Set());
    expect(rows.map(entry => entry.group)).toEqual([
      'Food', 'Uncategorized', 'Dining', 'Travel', 'Transport · estimated',
    ]);
    expect(select(rows, { review: 'uncategorized' })).toEqual([2, 5]);
  });

  it('combines inclusive date and amount limits with month, search, payee and category', () => {
    const shop = { merchant: 'North  Market', categoryName: 'Groceries' };
    const rows = entries(
      row(1, '10.0001', shop), row(2, '10.0002', { ...shop, date: '2025-06-30' }),
      row(3, '10.0003', shop), row(4, '10.0001', { ...shop, date: '2025-07-01' }),
      row(5, '10.0001', { ...shop, direction: 'CREDIT' }), row(6, '10.0001', { merchant: 'South Market' }),
    );
    expect(select(rows, {
      from: '2025-06-01', to: '2025-06-30', minimum: '10.0001', maximum: '10.0002',
      search: ' NORTH market ', payee: 'north market', group: 'GROCERIES', direction: 'DEBIT',
    })).toEqual([1, 2]);
    expect(select(rows, { month: '2025-07' })).toEqual([4]);
    expect(select(rows, { search: 'grocer', direction: 'CREDIT' })).toEqual([5]);
  });

  it('rejects reversed ranges, malformed amounts and zero thresholds without returning partial results', () => {
    const rows = entries(row(1, '50'));
    for (const filters of [
      { from: '2025-06-02', to: '2025-06-01' }, { minimum: '20', maximum: '19' },
      { minimum: '-1' }, { maximum: '1,000' }, { maximum: '100.00001' },
      { maximum: '1000000000000000' }, { threshold: '0' },
    ]) {
      const result = filterStatement(rows, { ...defaults, ...filters });
      expect(result.error).toBeTruthy();
      expect(result.rows).toEqual([]);
    }
  });

  it('counts small debit patterns at the limit without assuming all UPI payments are transfers', () => {
    const rows = entries(
      row(1, '20', { merchant: 'Chai  Point' }), row(2, '30', { merchant: 'CHAI POINT' }),
      row(3, '100', { description: 'IMPS/123' }), row(4, '100.0001', { description: 'Coffee' }),
      row(5, '20', { description: 'Tea', direction: 'CREDIT' }),
      row(6, '10', { description: 'UPI/Steam' }), row(7, '5', { description: 'Self transfer' }),
    );
    expect(select(rows, { focus: 'small' })).toEqual([1, 2, 3, 6, 7]);
    expect(select(rows, { focus: 'tea' })).toEqual([1, 2]);
    expect(select(rows, { focus: 'transfers' })).toEqual([3, 7]);
    expect(select(rows, { focus: 'tea', threshold: '20' })).toEqual([1]);
    const { small, payees } = summarize(rows, 1_000_000n);
    expect(small.get('small')).toMatchObject({ count: 5, total: 1_650_000n });
    expect(small.get('tea')).toMatchObject({ count: 2, total: 500_000n });
    expect(small.get('transfers')).toMatchObject({ count: 2, total: 1_050_000n });
    expect(payees).toContainEqual({ name: 'Chai Point', count: 2, total: 500_000n });
  });
});

it('respects an abstention, a café estimate and a user correction over the payment channel', () => {
  const all = entries(
    row(1, '20', { description: 'NEFT/UPI/Tea', categoryEvidence: 'Conflicting category signals' }),
    row(2, '40', { description: 'IMPS/chaayos', estimatedCategory: 'Café purchases', categoryEvidence: 'Merchant' }),
    row(3, '40', { description: 'IMPS/Tea', savedRule: true, suggestedCategoryName: 'Transportation' }),
  );
  expect(all.map(item => item.group)).toEqual(['Uncategorized', 'Café purchases · estimated', 'Transportation']);
  expect(select(all, { focus: 'tea' })).toEqual([2]);
  expect(select(all, { focus: 'transfers' })).toEqual([]);
});

it('separates credits and debit channels and treats repeats only as candidates', () => {
  const sample = { narration: { counterparty: 'Rahul Kumar', channel: 'NEFT' } };
  const rows = entries(row(1, '25.0000', sample), row(2, '25.0000', { ...sample, date:'2025-07-01' }),
    row(3, '25.0000', { ...sample, date:'2025-08-01' }), row(4, '100.0000', { ...sample, direction: 'CREDIT' }));
  expect(select(rows, {channel:'NEFT',direction:'DEBIT'})).toEqual([1,2,3]);
  const result = summarize(rows, 1000000n);
  expect(result.channels[0]).toEqual({ name:'NEFT', count:3, total:750000n });
  expect(result.sources[0]?.total).toBe(1000000n);
  expect(result.recurring).toHaveLength(1);
  expect(result.small.has('tea')).toBe(false);
});

describe('local preview questions', () => {
  const items = entries(row(1, '1.0001', {merchant:'Rahul'}), row(2, '5.10', {merchant:'Rahul'}),
    row(3, '999', {merchant:'Rahul', validationError:'Review'}),
    row(4, '8.70', {merchant:'Rahul', direction:'CREDIT'}), row(5, '10', {merchant:'Rahul Sharma'}));
  const ask = (q:string) => askSelection(q, summarize(items, 20000n), 'INR', 20000n);
  it('keeps directions separate, ignores errors and only totals exact matches', () => {
    expect(ask('How much did I send to Rahul?').text).toContain('₹6.1001');
    expect(ask('How much money did I send to Rahul?').text).toContain('₹6.1001');
    expect(ask('How much did Rahul send me?').text).toContain('₹8.70');
    expect(ask('Most frequent payee').filter?.payee).toBe('Rahul');
    expect(ask('Who received most of my money?').filter?.payee).toBe('Rahul Sharma');
    expect(ask('Small payments').text).toContain('₹1.0001');
    expect(ask('How much did I send to Rahul last month?').filter).toBeUndefined();
  });
  it('declines to merge different UPI addresses or broaden a filter', () => {
    const people = entries(...['one@upi','two@upi'].map((vpa,i) =>
      row(i+1, '2', {narration: {counterparty:'Raj', vpa}})));
    expect(askSelection('Paid to Raj', summarize(people, 0n), 'INR', 0n).text).toContain('Several');
    expect(ask('Top payee last week').filter).toBeUndefined();
  });
});

it('separates unsuccessful rows from posted refunds and preserves channel direction', () => {
  const rows = entries(
    row(1,'99',{description:'FAILED-INSUFFICIENT FUNDS', validationError:'Check'}),
    row(2,'7.05',{description:'REVERSAL',direction:'CREDIT',narration:{channel:'UPI'}}),
    row(3,'40.10',{narration:{channel:'UPI'}}),
    row(4,'99.00',{narration:{channel:'NEFT'}})
  );
  expect(select(rows,{review:'failed'})).toEqual([1]);
  expect(select(rows,{review:'reversals'})).toEqual([2]);
  const ask = (q:string) => askSelection(q,summarize(rows,0n),'INR',0n);
  expect(ask('How much did I spend through UPI?').text).toContain('₹40.10');
  expect(ask('Largest payment').text).toContain('₹99.00');
  expect(ask('Show all NEFT payments').filter).toEqual({channel:'NEFT'});
  expect(ask('Which transactions appear to be reversals?').text).toContain('₹7.05');
});

describe('synthetic personal account and card movements', () => {
  it('separates everyday UPI, rent, investment and monthly subscriptions from incoming salary', () => {
    const personal = entries(
      row(1, '40000', {direction:'CREDIT', description:'Salary', categoryName:'Salary'}),
      row(2, '8500', {description:'Rent',categoryName:'Rent',narration:{channel:'NEFT'}}),
      row(3, '121.05', {merchant:'Swiggy',narration:{channel:'UPI'}}),
      row(4, '400', {merchant:'Grocer',narration:{channel:'UPI'}}),
      row(5, '2500', {description:'SIP',categoryName:'Investments'}),
      row(6, '999', {description:'Online shopping',narration:{channel:'POS'}}),
      row(7, '850', {description:'Fuel',narration:{channel:'POS'}}),
      ...['04','05','06'].map((m,i)=>row(i+8,'149',{date:'2025-'+m+'-02',merchant:'Example subscription'}))
    );
    const result = summarize(personal,0n);
    expect(result.credits).toBe(units('40000'));
    expect(result.debits).toBe(units('13817.05'));
    expect(result.recurring[0]?.total).toBe(units('447'));
    expect(select(personal,{channel:'UPI'})).toEqual([3,4]);
  });
  it('retains refunds, purchase and card payments as distinct entries', () => {
    const card = entries(
      row(1,'500.25',{description:'Card purchase'}),
      row(2,'250.25',{direction:'CREDIT',description:'Refund'}),
      row(3,'250.00',{direction:'CREDIT',description:'Card bill paid',categoryName:'Transfers'})
    );
    const result = summarize(card,0n);
    expect(result.net).toBe(0n);
    expect(result.reversals.credits).toBe(units('250.25'));
    expect(select(card,{review:'reversals'})).toEqual([2]);
  });
});

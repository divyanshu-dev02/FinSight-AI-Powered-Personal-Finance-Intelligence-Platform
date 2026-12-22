// Date the file from the demo wallet's creation so repeated previews are identical,
// even if the session crosses midnight. Amounts and running balances are in INR.
export function demoStatement(createdAt: string): File {
  const rows = [
    'NEFT/Design fee,Demo Studio,Freelance,,800.00,2800.00',
    'UPI/DR/Demo Chai,Demo Chai,Dining Out,25.50,,2774.50',
    'UPI/DR/City Metro,City Metro,Transportation,240.00,,2534.50',
    'UPI/DR/Demo Chai,Demo Chai,Dining Out,25.50,,2509.00',
    'POS/Green Market,Green Market,Groceries,450.75,,2058.25',
    'UPI/DR/Cafe Lane,Cafe Lane,Dining Out,120.00,,1938.25',
    'UPI/DR/Demo Chai,Demo Chai,Dining Out,25.50,,1912.75',
    'UPI/DR/Demo Music,Demo Music,Entertainment,99.00,,1813.75',
  ];
  const lines = rows.map((row, index) => {
    const date = new Date(createdAt);
    date.setUTCDate(date.getUTCDate() - rows.length + index);
    return [date.toISOString().slice(0, 10), row, 'INR', index === 0 ? '2000.00' : '',
      index === rows.length - 1 ? '1813.75' : ''].join(',');
  });
  const header = 'Date,Description,Merchant,Category,Debit,Credit,Balance,Currency,Opening Balance,Statement Closing Balance';
  return new File([[header, ...lines].join('\n')], 'demo-pocket.csv', { type: 'text/csv' });
}

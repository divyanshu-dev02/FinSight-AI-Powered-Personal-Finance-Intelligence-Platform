import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { StatementImportModal } from './StatementImportModal';

it('submits a reviewed suggestion as a merchant rule and displays the confirmed counts', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { data: url === '/accounts'
      ? [{ id: 'account-1', name: 'Checking', currency: 'USD', currentBalance: 500 }]
      : [{ id: 'groceries', name: 'Groceries', type: 'EXPENSE' }] },
  }));
  const post = vi.spyOn(api, 'post').mockImplementation(async (url) => ({
    data: { data: url === '/transactions/import/preview' ? {
      fileToken: 'test-preview', suggestedMapping: {}, totalRows: 2, validRows: 1, duplicateRows: 1, errorRows: 0,
      previewRows: [
        {
          rowNumber: 1, date: '2025-06-02', description: 'Market transaction',
          normalizedMerchant: 'Local Market', amount: 75, exactAmount: '75.0000', direction: 'DEBIT', duplicate: false,
          suggestedCategoryId: 'groceries', suggestedCategoryName: 'Groceries', savedRule: false,
        },
        { rowNumber: 2, date: '2025-06-02', direction: 'DEBIT', exactAmount: '75.0000', duplicate: true, duplicateReason: 'IN_FILE' },
      ],
    } : { id: 'batch-1', successfulRows: 1, duplicateRows: 1, failedRows: 0 } },
  }));
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <StatementImportModal isOpen onClose={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>
    );
    await screen.findByRole('option', { name: /Checking/ });
    fireEvent.change(screen.getByLabelText('Target Financial Account'), { target: { value: 'account-1' } });
    fireEvent.change(screen.getByLabelText('Click to select file'), {
      target: { files: [new File(['test'], 'statement.csv', { type: 'text/csv' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Parse & Preview Statement' }));
    fireEvent.click(await screen.findByRole('button',{name:'Review'}));
    fireEvent.click(await screen.findByRole('button', { name: 'Use suggestion for row 1' }));
    expect(screen.getByText('Repeated in file')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /Use for future Local Market/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }));
    expect(post).not.toHaveBeenCalledWith('/transactions/import/confirm',expect.anything());
    fireEvent.click(screen.getByRole('button',{name:/Save 1 entr/}));
    expect(await screen.findByText('1 imported · 1 skipped as duplicates · 0 rejected')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/transactions/import/confirm', expect.objectContaining({
      fileToken: 'test-preview',
      skipDuplicates: true,
      reviews: [{ rowNumber: 1, categoryId: 'groceries', saveRule: true }],
    }));
  } finally {
    get.mockRestore();
    post.mockRestore();
  }
});

it('filters the complete preview before paging, checks balances and prints without saving', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async url => ({
    data: { data: url === '/accounts'
      ? [{ id: 'bank', name: 'Checking', currency: 'INR', currentBalance: 0 }] : [] },
  }));
  const previewRows = Array.from({ length: 26 }, (_, index) => ({
    rowNumber: index + 1, date: index === 25 ? '2026-12-01' : '2026-11-01',
    description: index === 25 ? 'Corner Chai' : 'Bus ' + index,
    direction: 'DEBIT', exactAmount: index === 25 ? '25.0001' : '10.0000', duplicate: false,
  }));
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { data: {
    fileToken: 'all-rows', totalRows: 26, previewRows, duplicateRows: 0, errorRows: 0,
  } } });
  post.mockResolvedValueOnce({ data: { data: {
    fileToken: 'partial', totalRows: 26, previewRows: previewRows.slice(0, 25),
  } } });
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    const report = document.querySelector('.statement-print');
    expect(report).toHaveTextContent('₹25.0001');
    expect(report).toHaveTextContent('Corner Chai');
    expect(report).not.toHaveTextContent('Bus 1');
  });
  try {
    render(<QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><StatementImportModal isOpen onClose={() => undefined} /></MemoryRouter>
    </QueryClientProvider>);
    await screen.findByRole('option', { name: /Checking/ });
    fireEvent.change(screen.getByLabelText('Target Financial Account'), { target: { value: 'bank' } });
    fireEvent.change(screen.getByLabelText('Click to select file'), {
      target: { files: [new File(['test'], 'payments.csv')] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Parse & Preview Statement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('preview is incomplete');
    expect(screen.queryByRole('button', { name: 'Confirm import' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Parse & Preview Statement' }));
    fireEvent.click(await screen.findByRole('button',{name:'Transactions'}));
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Quick scan/));
    const index = screen.getByRole('listbox', {name: 'Find a statement row'});
    expect(index.querySelectorAll('[role=option]').length).toBeLessThan(26);
    fireEvent.keyDown(index, {key: 'End'});
    expect(index.querySelector('[aria-selected=true]')).toHaveTextContent('Corner Chai');
    fireEvent.keyDown(index, {key: 'Enter'});
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Category for row 26')).toBeInTheDocument();
    expect((post.mock.calls[0]?.[1] as FormData).get('includeAllRows')).toBe('true');
    fireEvent.change(screen.getByLabelText('Search payments'), { target: { value: 'chai' } });
    expect(screen.getByRole('button', {name:'Print / Save PDF'})).toBeDisabled();
    expect(await screen.findByText(/Payment history · 1 row/)).toBeInTheDocument();
    expect(await screen.findByLabelText('Category for row 26')).toBeInTheDocument();
    expect(screen.queryByLabelText('Category for row 1')).not.toBeInTheDocument();
    expect(screen.getByText(/Ready to import 26 of 26/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Opening balance'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Closing balance'), { target: { value: '225' } });
    expect(screen.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Closing balance'), { target: { value: '224.9999' } });
    expect(screen.getByRole('button', { name: 'Confirm import' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Print / Save PDF' }));
    expect(print).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Close statement import' }));
    expect(post.mock.calls.map(([url]) => url)).toEqual([
      '/transactions/import/preview', '/transactions/import/preview',
    ]);
  } finally {
    get.mockRestore();
    post.mockRestore();
    print.mockRestore();
  }
});

it('offers the sample only in temporary demos and requires preview before saving', async () => {
  const accounts = [
    { id: 'bank', name: 'Checking', currency: 'INR', currentBalance: 500 },
    { id: 'wallet', name: 'Demo Pocket', type: 'DIGITAL_WALLET', currency: 'INR',
      currentBalance: 2000, institutionLabel: 'Synthetic demo', createdAt: '2026-01-03T00:00:00Z' },
  ];
  const get = vi.spyOn(api, 'get').mockImplementation(async url => ({
    data: { data: url === '/accounts' ? accounts : [] },
  }));
  const post = vi.spyOn(api, 'post');
  const client = new QueryClient();
  const screenFor = (temporaryDemo: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <StatementImportModal isOpen temporaryDemo={temporaryDemo} onClose={() => undefined} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  try {
    const view = render(screenFor(false));
    await screen.findByRole('option', { name: /Demo Pocket/ });
    expect(screen.queryByText('Use sample')).not.toBeInTheDocument();
    view.rerender(screenFor(true));
    fireEvent.click(screen.getByText('Use sample'));
    expect(screen.getByLabelText('Target Financial Account')).toHaveValue('wallet');
    expect(screen.getByText('demo-pocket.csv')).toBeInTheDocument();
    expect(screen.getByText('Parse & Preview Statement')).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Target Financial Account'), { target: { value: 'bank' } });
    expect(screen.queryByText('demo-pocket.csv')).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  } finally {
    get.mockRestore();
    post.mockRestore();
  }
});

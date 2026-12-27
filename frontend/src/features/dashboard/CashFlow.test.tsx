import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { CashFlow } from './CashFlow';

it('keeps exact daily amounts and clamps a custom weekly drill-down to the selected dates', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      data: [
        { date: '2024-02-28', income: '0', expenses: '1000.00', unassigned: 0 },
        { date: '2024-02-29', income: '25.0001', expenses: '0.0002', unassigned: 1 },
        { date: '2024-03-01', income: '0', expenses: '2.30', unassigned: 1 },
      ],
    },
  });
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <CashFlow userId="test" currency="INR" month="2024-03" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const panel = within(screen.getByRole('region', { name: 'Cash flow' }));
    await panel.findByRole('button', {name:'Trends'});
    for (const mode of ['Trends','Net','Columns']) {
      fireEvent.click(panel.getByRole('button',{name:mode}));
      expect(panel.getByRole('button',{name:mode})).toHaveAttribute('aria-pressed','true');
      expect(panel.getByRole('button',{name:/28 Feb|29 Feb/})).toHaveAttribute('aria-label',expect.stringContaining('₹1,000.0002'));
    }
    expect(get).toHaveBeenCalledTimes(1);
    fireEvent.click(panel.getByRole('button', { name: 'Weekly' }));
    fireEvent.click(panel.getByText(/INR/, { selector: 'summary' }));
    fireEvent.change(panel.getByLabelText('From'), { target: { value: '2024-02-29' } });
    fireEvent.change(panel.getByLabelText('To'), { target: { value: '2024-03-01' } });
    fireEvent.click(panel.getByRole('button', { name: 'Apply' }));
    expect(await panel.findByText('₹22.6999')).toBeInTheDocument();
    expect(panel.getByRole('link', { name: /Expenses/ })).toHaveAttribute(
      'href',
      '/transactions?from=2024-02-29&to=2024-03-01&unit=INR&type=EXPENSE',
    );
    expect(panel.getByRole('link', { name: /2 uncategorized/ })).toBeInTheDocument();
  } finally {
    get.mockRestore();
  }
});

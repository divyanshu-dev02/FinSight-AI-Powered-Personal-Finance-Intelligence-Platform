import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { CopilotPage } from './CopilotPage';

it('uses the selected month and links recent expenses to their transaction details', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async (path) => ({
    data: {
      data: path === '/copilot/status' ? { available: false, provider: 'OpenAI' } : {
        month: '2026-11',
        previousMonth: '2026-10',
        current: [{ currency: 'INR', amount: 500 }],
        previous: [{ currency: 'INR', amount: 400 }],
        evidence: [{ id: 'expense-id', date: '2026-11-06', currency: 'INR', amount: 500 }],
        calculatedAt: '2026-11-26T17:30:00Z',
      },
    },
  }));
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/copilot?month=2026-11']}>
          <CopilotPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('INR')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/copilot/spending', expect.objectContaining({
      params: { month: '2026-11' },
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Which recent expenses can I review?' }));
    expect(screen.getByRole('link', { name: /2026-11-06/ })).toHaveAttribute(
      'href', '/transactions?evidence=expense-id'
    );
  } finally {
    get.mockRestore();
  }
});

it('requires consent and passes the conversation into a follow-up', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async path => ({
    data: { data: path === '/copilot/status' ? { available: true, provider: 'Groq' } : { current: [], previous: [], evidence: [] } },
  }));
  const post = vi.spyOn(api, 'post')
    .mockRejectedValueOnce({ isAxiosError: true, response: {
      status: 400, headers: {}, data: { error: { code: 'COPILOT_UNAVAILABLE' } },
    } })
    .mockResolvedValueOnce({ data: { data: {
      answer: 'You spent INR 500.', sources: [{ id: 'S1', label: 'Grocery transaction', path: '/transactions?evidence=test-id' }],
    } } })
    .mockResolvedValueOnce({ data: { data: { answer: 'That was the only grocery transaction.', sources: [] } } });
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/copilot?month=2026-11']}>
          <CopilotPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.change(await screen.findByLabelText('Ask a question'), { target: { value: 'What did I spend?' } });
    expect(screen.getByRole('checkbox', { name: /Enable AI chat/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the consent box above, then select Send again.');
    expect(screen.getByLabelText('Ask a question')).toHaveValue('What did I spend?');
    fireEvent.click(screen.getByRole('checkbox', { name: /Enable AI chat/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('link', { name: 'Grocery transaction' }))
      .toHaveAttribute('href', '/transactions?evidence=test-id');

    fireEvent.change(screen.getByLabelText('Ask a follow-up'), { target: { value: 'Was that all?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/That was the only grocery transaction/)).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith('/copilot/chat', expect.objectContaining({
      question: 'Was that all?', month: '2026-11', provider: 'Groq',
      history: [
        { role: 'user', content: 'What did I spend?' },
        { role: 'assistant', content: 'You spent INR 500.' },
      ],
    }), expect.objectContaining({ signal: expect.any(AbortSignal) }));

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText(/That was the only grocery transaction/)).not.toBeInTheDocument();
  } finally {
    get.mockRestore();
    post.mockRestore();
  }
});

it('keeps ledger requests available without provider consent during a retry window', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async path => ({
    data: { data: path === '/copilot/status' ? { available: true, provider: 'Groq' } : { current: [], previous: [], evidence: [] } },
  }));
  const post = vi.spyOn(api, 'post').mockRejectedValue({
    isAxiosError: true, response: { status: 429, headers: { 'retry-after': '15' } },
  });
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><CopilotPage /></MemoryRouter>
      </QueryClientProvider>
    );
    const question = await screen.findByLabelText('Ask a question');
    fireEvent.change(question, { target: { value: 'What changed?' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Enable AI chat/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText(/Groq’s usage limit was reached/)).toBeInTheDocument();
    expect(question).toHaveValue('What changed?');
    fireEvent.change(question, { target: { value: 'How much did I spend this month?' } });
    post.mockResolvedValue({ data: { data: { answer: 'INR 500.00', sources: [] } } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/INR 500.00/)).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('/copilot/chat', expect.objectContaining({
      question: 'How much did I spend this month?', consent: false,
    }), expect.anything());
    fireEvent.click(screen.getByRole('button', { name: /Questions, dates/ }));
    fireEvent.click(screen.getByRole('button', { name: /progress of my savings goals/ }));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/copilot/chat', expect.objectContaining({
      question: 'What is the progress of my savings goals?', consent: false,
    }), expect.anything()));
  } finally {
    get.mockRestore();
    post.mockRestore();
  }
});

it('answers a spending question from the ledger when the provider is unavailable', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async path => ({
    data: { data: path === '/copilot/status' ? { available: false, provider: 'Groq' } : { current: [], previous: [], evidence: [] } },
  }));
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { data: {
    answer: 'Grocery spending last month: INR 500.00',
    sources: [{ id: 'receipt', label: 'Grocery receipt', path: '/transactions?evidence=receipt' }],
  } } });
  try {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CopilotPage /></MemoryRouter></QueryClientProvider>);
    await screen.findByText(/AI chat is unavailable/);
    expect(screen.queryByRole('checkbox', { name: /Enable AI chat/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ask a question'), { target: { value: 'How much did I spend on groceries last month?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('link', { name: 'Grocery receipt' })).toHaveAttribute('href', '/transactions?evidence=receipt');
    expect(post).toHaveBeenCalledWith('/copilot/chat', expect.objectContaining({ consent: false }), expect.anything());
  } finally {
    get.mockRestore();
    post.mockRestore();
  }
});

it('sends guided Hindi questions with inclusive dates without sharing history or using AI', async () => {
  const get = vi.spyOn(api, 'get').mockImplementation(async path => ({
    data: { data: path === '/copilot/status' ? { available: true, provider: 'Groq' } : { current: [], previous: [], evidence: [] } },
  }));
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { data: { answer: 'खर्च · INR 90', sources: [] } } });
  try {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CopilotPage /></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Enable AI chat/ }));
    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
    fireEvent.change(screen.getByLabelText('अवधि'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('शुरू'), { target: { value: '2025-06-01' } });
    expect(screen.getByRole('button', { name: 'कुल खर्च' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('अंत'), { target: { value: '2025-06-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'कुल खर्च' }));
    expect(await screen.findByText(/INR 90/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'प्रश्न, तारीख और भाषा' }));
    expect(screen.getByLabelText('शुरू')).toHaveValue('2025-06-01');
    expect(screen.getByLabelText('अंत')).toHaveValue('2025-06-30');
    expect(post).toHaveBeenCalledWith('/copilot/chat', expect.objectContaining({
      question: 'कुल खर्च 2025-06-01 to 2025-06-30', consent: false, history: [],
    }), expect.anything());
  } finally {
    get.mockRestore();
    post.mockRestore();
  }
});

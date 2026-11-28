import { queryOptions } from '@tanstack/react-query';
import { api, type ApiResponse } from '@/lib/api';
import type { FinancialSummary } from '@/types/finance';

export function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function overviewQuery(month: string, userId?: string) {
  return queryOptions({
    queryKey: ['dashboard-summary', month, userId],
    queryFn: async ({ signal }) => {
      const response = await api.get<ApiResponse<FinancialSummary>>('/dashboard/summary', { params: { month }, signal });
      return response.data.data;
    },
  });
}

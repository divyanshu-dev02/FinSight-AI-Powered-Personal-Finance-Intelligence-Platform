import { queryOptions } from '@tanstack/react-query';
import { api, type ApiResponse } from '@/lib/api';
import type { FinancialAccount } from '@/types/finance';

export const archivedInclusiveAccountsQuery = queryOptions({
  queryKey: ['accounts', 'including-archived'],
  queryFn: async ({ signal }) => (await api.get<ApiResponse<FinancialAccount[]>>('/accounts', {
    params: { includeArchived: true }, signal,
  })).data.data,
});

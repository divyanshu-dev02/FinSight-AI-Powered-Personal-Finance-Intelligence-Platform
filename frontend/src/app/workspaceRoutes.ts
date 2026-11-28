export const workspaceRoutes = {
  '/dashboard': () => import('@/features/dashboard/DashboardPage').then(({ DashboardPage }) => ({ default: DashboardPage })),
  '/accounts': () => import('@/features/accounts/AccountsPage').then(({ AccountsPage }) => ({ default: AccountsPage })),
  '/transactions': () => import('@/features/transactions/TransactionsPage').then(({ TransactionsPage }) => ({ default: TransactionsPage })),
  '/planning': () => import('@/features/planning/PlanningPage').then(({ PlanningPage }) => ({ default: PlanningPage })),
  '/copilot': () => import('@/features/copilot/CopilotPage').then(({ CopilotPage }) => ({ default: CopilotPage })),
};

export function preloadWorkspaceRoute(path: keyof typeof workspaceRoutes) {
  void workspaceRoutes[path]().catch(() => undefined);
}

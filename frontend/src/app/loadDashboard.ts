export function loadDashboard() {
  return import('@/features/dashboard/DashboardPage').then(({ DashboardPage }) => ({ default: DashboardPage }));
}

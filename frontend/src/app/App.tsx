import { lazy, ReactNode } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from '@/features/auth/AuthContext';
import { Suspense } from 'react';
import { LoginPage } from '@/features/auth/LoginPage';
const RegisterPage = lazy(() =>
  import('@/features/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const Analyzer = lazy(() => import('@/features/transactions/Analyzer'));
const AppLayout = lazy(() => import('./AppLayout').then(m => ({ default: m.AppLayout })));
import { LoadingSpinner } from '@/components/LoadingSpinner';

const DashboardPage = lazy(() =>
  import('@/features/dashboard/DashboardPage').then((module) => ({
    default: module.DashboardPage,
  })),
);
const AccountsPage = lazy(() =>
  import('@/features/accounts/AccountsPage').then((module) => ({ default: module.AccountsPage })),
);
const TransactionsPage = lazy(() =>
  import('@/features/transactions/TransactionsPage').then((module) => ({
    default: module.TransactionsPage,
  })),
);
const CopilotPage = lazy(() =>
  import('@/features/copilot/CopilotPage').then((module) => ({ default: module.CopilotPage })),
);
const PlanningPage = lazy(() =>
  import('@/features/planning/PlanningPage').then((module) => ({ default: module.PlanningPage })),
);

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}

function PublicRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}

export function App() {
  return (
    <Suspense
      fallback={
        <div role="status" className="grid min-h-screen place-items-center">
          <LoadingSpinner />
        </div>
      }
    >
      <Routes>
        <Route
          path="/login"
          element={
            <PublicRoute>
              <LoginPage />
            </PublicRoute>
          }
        />
        <Route
          path="/register"
          element={
            <PublicRoute>
              <RegisterPage />
            </PublicRoute>
          }
        />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="planning" element={<PlanningPage />} />
          <Route path="copilot" element={<CopilotPage />} />
          <Route path="accounts" element={<AccountsPage />} />
          <Route path="analyzer" element={<Analyzer />} />
          <Route path="transactions" element={<TransactionsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

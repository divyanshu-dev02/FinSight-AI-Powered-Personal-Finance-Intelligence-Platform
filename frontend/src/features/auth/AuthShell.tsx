import type { ReactNode } from 'react';
import { ArrowLeftRight, CalendarDays, LayoutDashboard } from 'lucide-react';
import { Brand } from '@/components/Brand';
import type { AuthAvailability } from './useAuthAvailability';

const highlights = [
  { label: 'Track spending across accounts', icon: ArrowLeftRight },
  { label: 'Plan budgets and upcoming bills', icon: CalendarDays },
  { label: 'See your finances in one dashboard', icon: LayoutDashboard },
];

export function AuthShell({ title, description, availability, onRetry, children }: {
  title: string;
  description: string;
  availability: AuthAvailability;
  onRetry: () => void;
  children: ReactNode;
}) {
  return (
    <main className="auth-shell">
      <aside className="auth-panel">
        <Brand />
        <div className="auth-panel-content">
          <p className="auth-panel-title">See where your money goes.</p>
          <ul>
            {highlights.map(({ label, icon: Icon }) => <li key={label}><Icon size={20} aria-hidden="true" />{label}</li>)}
          </ul>
        </div>
      </aside>
      <section className="auth-form-area" aria-labelledby="auth-title">
        <div className="auth-form">
          <div className="auth-mobile-brand"><Brand /></div>
          <h1 id="auth-title">{title}</h1>
          <p className="auth-description">{description}</p>
          {availability.state === 'starting' && (
            <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
              <strong>Starting FinSight.</strong> This can take a few minutes after inactivity. You can fill in the form while we reconnect automatically.
            </p>
          )}
          {availability.state === 'unavailable' && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <p role="status">FinSight is taking longer than expected to start.</p>
              <button type="button" className="mt-1 font-semibold underline" onClick={onRetry}>Check again</button>
            </div>
          )}
          {children}
        </div>
      </section>
    </main>
  );
}

import type { ReactNode } from 'react';
import { ArrowLeftRight, CalendarDays, LayoutDashboard } from 'lucide-react';
import { ThemeSelect } from '@/components/ThemeSelect';
import { Brand } from '@/components/Brand';

const highlights = [
  { label: 'Analyze bank statements before importing', icon: ArrowLeftRight },
  { label: 'Explore payments and spending trends', icon: LayoutDashboard },
  { label: 'Ask Copilot about your money', icon: CalendarDays },
];

export function AuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-shell">
      <aside className="auth-panel">
        <Brand />
        <div className="auth-panel-content">
          <p className="auth-panel-title">
            Understand your money.
            <br />
            Make better decisions.
          </p>
          <ul>
            {highlights.map(({ label, icon: Icon }) => (
              <li key={label}>
                <Icon size={20} aria-hidden="true" />
                {label}
              </li>
            ))}
          </ul>
        </div>
        <img alt="" className="horizon" src="/horizon.svg" width="960" height="520" />
      </aside>
      <section className="auth-form-area" aria-labelledby="auth-title">
        <div className="auth-form">
          <div className="auth-toolbar">
            <div className="auth-mobile-brand">
              <Brand />
            </div>
            <ThemeSelect />
          </div>
          <h1 id="auth-title">{title}</h1>
          <p className="auth-description">{description}</p>
          {children}
        </div>
      </section>
    </main>
  );
}

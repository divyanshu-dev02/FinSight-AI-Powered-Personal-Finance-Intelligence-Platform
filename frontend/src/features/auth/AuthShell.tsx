import { lazy, Suspense, useState, useEffect, type ReactNode } from 'react';
import { ChartColumn, FileCheck2, Sparkles } from 'lucide-react';
import { ThemeSelect } from '@/components/ThemeSelect';
import { Brand } from '@/components/Brand';

const WalletArt = lazy(() =>
  import('./WalletArt').catch(() => ({ default: () => <img src="/horizon.svg" alt="" /> })),
);
const highlights = [
  {
    label: 'Statements',
    icon: FileCheck2,
    text: 'Review entries and check balances before importing a statement.',
  },
  {
    label: 'Trends',
    icon: ChartColumn,
    text: 'Compare monthly income and expenses. Open any period to see the payments behind it.',
  },
  {
    label: 'Copilot',
    icon: Sparkles,
    text: 'Ask “Where did my money go?” and check the records behind the answer.',
  },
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
  const [step, setStep] = useState(0);
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 768px)');
    if (!media) return;
    const update = () => setDesktop(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return (
    <main className="auth-shell">
      <aside className="auth-panel">
        <Brand />
        <div className="auth-panel-content">
          <p className="auth-panel-title">
            Your finances,
            <br />
            <em>in focus.</em>
          </p>
          <p className="auth-intro">
            Turn bank statements into a clear picture of your spending, savings and goals.
          </p>
        </div>
        <div className="art-space">
          {desktop && (
            <Suspense fallback={null}>
              <WalletArt step={step} />
            </Suspense>
          )}
        </div>
        <div className="product-tour">
          <div role="group" aria-label="Explore FinSight">
            {highlights.map(({ label, icon: Icon }, i) => (
              <button
                key={label}
                type="button"
                aria-pressed={step === i}
                onClick={() => setStep(i)}
              >
                <Icon size={16} aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <p aria-live="polite">{highlights[step]?.text}</p>
        </div>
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

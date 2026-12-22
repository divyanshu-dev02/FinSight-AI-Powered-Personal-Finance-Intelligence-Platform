import { Skeleton as Block } from './ui/skeleton';
import { useEffect, useRef, type ReactNode } from 'react';
import { X, CircleAlert, BadgeCheck } from 'lucide-react';

export function Status({
  children,
  error = false,
  retry,
}: {
  children: ReactNode;
  error?: boolean;
  retry?: () => void;
}) {
  const Icon = error ? CircleAlert : BadgeCheck;
  return (
    <div className={'notice ' + (error ? 'notice-error' : '')} role={error ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden="true" />
      <span>{children}</span>
      {retry && (
        <button type="button" className="dashboard-text-button" onClick={retry}>
          Retry
        </button>
      )}
    </div>
  );
}
export function Skeleton({ label }: { label: string }) {
  return (
    <div className="skeleton" role="status">
      <span className="sr-only">{label}</span>
      <Block />
      <Block />
      <Block />
    </div>
  );
}
export function Switcher<T extends string>({
  label,
  values,
  current,
  select,
}: {
  label: string;
  values: readonly T[];
  current: T;
  select: (v: T) => void;
}) {
  return (
    <div className="switcher" role="group" aria-label={label}>
      {values.map((v) => (
        <button type="button" key={v} aria-pressed={current === v} onClick={() => select(v)}>
          {v}
        </button>
      ))}
    </div>
  );
}
export function Panel({
  title,
  children,
  close,
  compact = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  compact?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d?.showModal) d.showModal();
    else d?.setAttribute('open', '');
    return () => d?.close?.();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'sheet ' + (compact ? 'compact' : '')}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header className="split">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={19} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function PaperArt() {
  return (
    <svg className="paper-art" aria-hidden="true" viewBox="0 0 124 84" width="124" height="84">
      <path d="M8 60 41 14h52l23 46-12 12H21Z" fill="#88b4ff" opacity=".24" />
      <rect
        transform="rotate(-11 60 43)"
        x="29"
        y="12"
        rx="6"
        width="51"
        height="65"
        fill="#779cfa"
      />
      <rect
        x="42"
        y="5"
        width="50"
        height="65"
        rx="6"
        stroke="#4974dc"
        strokeWidth="2"
        fill="#f6faff"
      />
      <path stroke="#7199ea" strokeWidth="4" d="M52 20h19M52 30h29M52 40h25M52 50h15" />
      <circle cx="90" cy="59" r="15" fill="#2156db" />
      <path d="M90 67V52m-6 6 6-6 6 6" stroke="white" strokeWidth="2.8" fill="none" />
    </svg>
  );
}

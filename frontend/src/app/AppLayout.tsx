import { Suspense, useState, useLayoutEffect } from 'react';
import {
  ArrowLeftRight,
  CalendarDays,
  LayoutDashboard,
  LogOut,
  Sparkles,
  Wallet,
  ScanLine,
  Ellipsis,
  PanelLeft,
  Search,
  Settings2,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { QualitySelect } from '@/components/QualitySelect';
import { ThemeSelect } from '@/components/ThemeSelect';
import { Brand } from '@/components/Brand';
import { Panel, Skeleton } from '@/components/Elements';
import { useAuth } from '@/features/auth/AuthContext';

const items = [
  {
    label: 'Dashboard',
    short: 'Home',
    path: '/dashboard',
    icon: LayoutDashboard,
    group: 'Overview',
  },
  { label: 'Transactions', short: 'Activity', path: '/transactions', icon: ArrowLeftRight },
  { label: 'Accounts', path: '/accounts', icon: Wallet },
  {
    label: 'Statement analyzer',
    short: 'Analyze',
    path: '/analyzer',
    icon: ScanLine,
    group: 'Tools',
  },
  { label: 'Planning', path: '/planning', icon: CalendarDays },
  { label: 'AI Copilot', short: 'Copilot', path: '/copilot', icon: Sparkles },
];

export function AppLayout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    if (window.scrollY) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  const [more, setMore] = useState(false);
  const [compact, setCompact] = useState(() => {
    try {
      return localStorage.getItem('fs-rail') === 'compact';
    } catch {
      return false;
    }
  });
  const name = user?.displayName || 'Profile';
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join('')
    .toUpperCase();
  const title = items.find((i) => i.path === pathname)?.label;
  const toggle = () => {
    setCompact(!compact);
    try {
      localStorage.setItem('fs-rail', compact ? 'full' : 'compact');
    } catch {
      /* private mode */
    }
  };
  const link = (item: (typeof items)[number], mobile = false) => (
    <NavLink
      key={item.path}
      to={item.path}
      title={item.label}
      className="rail-item"
      aria-label={mobile && item.short ? item.short + ' · ' + item.label : item.label}
      onClick={() => setMore(false)}
    >
      <item.icon size={19} strokeWidth={1.8} aria-hidden="true" />
      <span>{mobile ? item.short : item.label}</span>
    </NavLink>
  );
  return (
    <div className={'frame' + (compact ? ' collapsed' : '')}>
      <a className="skip" href="#main-content">
        Skip to content
      </a>
      <aside className="rail">
        <Link to="/dashboard" className="identity" aria-label="FinSight home">
          <Brand />
        </Link>
        <nav aria-label="Main">
          {items.map((item) => (
            <div key={item.path}>
              {item.group && <p>{item.group}</p>}
              {link(item)}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          <button
            type="button"
            className="rail-item"
            onClick={() => setMore(true)}
            title="Settings"
            aria-label="Settings"
          >
            <Settings2 size={19} />
            <span>Settings</span>
          </button>
          <button
            type="button"
            className="rail-item"
            onClick={() => void logout()}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={19} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>
      <div className="desk">
        <header className="mast">
          <button
            className="icon-btn sidebar-toggle"
            type="button"
            onClick={toggle}
            aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!compact}
          >
            <PanelLeft size={19} />
          </button>
          <span className="crumb">{title}</span>
          <Link to="/dashboard" className="small-brand">
            <Brand />
          </Link>
          <Link
            to="/transactions?find=1"
            aria-label="Search transactions"
            title="Search transactions"
            className="icon-btn mast-search"
          >
            <Search size={19} />
          </Link>
          <ThemeSelect />
          <button
            type="button"
            title="Account settings"
            className="profile"
            onClick={() => setMore(true)}
          >
            <span>{initials}</span>
            <b>{name}</b>
            <span className="sr-only">Account settings</span>
          </button>
        </header>
        <main id="main-content" tabIndex={-1} className="workspace-content">
          {user?.demoExpiresAt && (
            <details className="demo-tip">
              <summary>
                <span>Temporary demo</span> · Ends at{' '}
                <time dateTime={user.demoExpiresAt}>
                  {new Date(user.demoExpiresAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>{' '}
                · Sample files only
              </summary>
              <p>Every demo sign-in starts fresh. Use your own account to keep changes.</p>
            </details>
          )}
          <Suspense fallback={<Skeleton label="Loading workspace" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <nav className="dock" aria-label="Mobile">
        {items.filter((i) => i.short).map((i) => link(i, true))}
        <button className="rail-item" onClick={() => setMore(true)} aria-expanded={more}>
          <Ellipsis size={20} />
          <span>More</span>
        </button>
      </nav>
      {more && (
        <Panel title="Account & settings" close={() => setMore(false)}>
          <p className="py-4 font-semibold">
            {name} · {user?.baseCurrency}
          </p>
          {items.filter((i) => !i.short).map((i) => link(i))}
          <div className="my-5 split">
            <span>Appearance</span>
            <ThemeSelect />
          </div>
          <QualitySelect />
          <button
            type="button"
            className="action-button action-secondary"
            onClick={() => void logout()}
          >
            <LogOut size={17} /> Sign out
          </button>
        </Panel>
      )}
    </div>
  );
}

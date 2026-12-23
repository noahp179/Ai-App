import { Component, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, Menu, X, type LucideIcon } from 'lucide-react';
import type { Me } from '../shared';
import { api, setToken } from './api';
import type { FeatureId } from '../features';
import { useOn } from './useOn';
import { HelpMenu, setMenuOpen, useMenuOpen } from './pages/Onboarding';

export interface NavItem {
  href: string;
  label: string;
  /** A shorter label for the phone tab bar. */
  short?: string;
  icon: LucideIcon;
  active: boolean;
  count?: number;
  tag?: string;
  tour?: string;
  /** The feature this belongs to, when the school can turn it off. */
  part?: FeatureId;
}
export interface NavGroup {
  id: string;
  label?: string;
  tour?: string;
  /** Folded until someone opens it, so the everyday items stay easy to find. */
  folded?: boolean;
  items: NavItem[];
}

const FOLD_KEY = 'teachaid.nav';
const readFolds = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
};

export async function signOut() {
  await api('POST', '/logout').catch(() => {});
  setToken(null);
  // No hashchange: that would make open pages reload their data without a token.
  history.replaceState(null, '', '#/');
  location.reload();
}

const Count = ({ n }: { n?: number }) => (n ? <span className="nav-count">{n > 99 ? '99+' : n}</span> : null);

function NavLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <a href={item.href} className={item.active ? 'nav active' : 'nav'} aria-current={item.active ? 'page' : undefined} data-tour={item.tour}>
      <Icon size={18} aria-hidden />
      <span className="nav-label">{item.label}</span>
      {item.tag && <span className="nav-level">{item.tag}</span>}
      <Count n={item.count} />
    </a>
  );
}

/**
 * The menu and page area every signed-in person sees. On a computer the menu is a column on the left. On a
 * phone it slides in from the Menu button, and the first four items sit in a bar along the bottom.
 */
export function AppFrame({ me, role, avatar, groups: all, staff, bar, pageKey, children }: { me: Me; role: string; avatar?: string; groups: NavGroup[]; staff: boolean; bar?: ReactNode; pageKey: string; children: ReactNode }) {
  const on = useOn();
  const groups = all.map((g) => ({ ...g, items: g.items.filter((x) => on(x.part)) }));
  const open = useMenuOpen();
  const [folds, setFolds] = useState(readFolds);
  const fold = (id: string, closed: boolean) => {
    const next = { ...folds, [id]: closed };
    setFolds(next);
    localStorage.setItem(FOLD_KEY, JSON.stringify(next));
  };
  useEffect(() => {
    const close = () => setMenuOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('hashchange', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('hashchange', close);
      window.removeEventListener('keydown', esc);
    };
  }, []);
  // A new page starts at its top, not wherever the last one was scrolled to.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pageKey]);
  const main = groups[0]!.items;
  const inBar = main.slice(0, 4);
  return (
    <div className="app">
      {open && <div className="menu-shade" onClick={() => setMenuOpen(false)} />}
      <aside className={open ? 'sidebar open' : 'sidebar'} id="menu">
        <div className="row between nav-top">
          <a className="brand" href="#/">
            <span className="logo">T</span> TeachAID
          </a>
          <button className="menu-close" aria-label="Close menu" onClick={() => setMenuOpen(false)}>
            <X size={20} aria-hidden />
          </button>
        </div>
        <div className="school">{me.schoolName}</div>
        <nav aria-label="Main menu">
          {groups
            .filter((g) => g.items.length)
            .map((g) => {
              const here = g.items.some((i) => i.active);
              // The group with this page in it starts open, but a person's own choice always wins.
              const closed = !!g.folded && (folds[g.id] ?? !here);
              return (
                <div key={g.id} className="nav-group">
                  {g.label &&
                    (g.folded ? (
                      <button className={here ? 'nav-head here' : 'nav-head'} data-tour={g.tour} aria-expanded={!closed} onClick={() => fold(g.id, !closed)}>
                        {g.label} <ChevronDown size={16} aria-hidden />
                      </button>
                    ) : (
                      <div className="nav-head" data-tour={g.tour}>
                        {g.label}
                      </div>
                    ))}
                  {!closed && g.items.map((i) => <NavLink key={i.href} item={i} />)}
                </div>
              );
            })}
        </nav>
        <HelpMenu staff={staff} />
        <div className="me">
          <a className="me-link" href="#/account" title="My account">
            {avatar && <span className="me-avatar">{avatar}</span>}
            <span>
              <strong>{me.name}</strong>
              <span className="muted small">{role}</span>
            </span>
          </a>
          <button className="link" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        {bar}
        <PageGuard key={pageKey}>{children}</PageGuard>
      </main>
      <nav className="tabbar" aria-label="Quick menu">
        {inBar.map((i) => {
          const Icon = i.icon;
          return (
            <a key={i.href} href={i.href} className={i.active ? 'active' : ''} aria-current={i.active ? 'page' : undefined}>
              <Icon size={22} aria-hidden />
              <span>{i.short ?? i.label}</span>
              <Count n={i.count} />
            </a>
          );
        })}
        <button onClick={() => setMenuOpen(!open)} aria-expanded={open} aria-controls="menu">
          <Menu size={22} aria-hidden />
          <span>Menu</span>
        </button>
      </nav>
    </div>
  );
}

/** If one page breaks, say so and keep the menu working, rather than leaving a blank screen. */
class PageGuard extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="page">
        <h1>This page didn’t open</h1>
        <p className="muted">Nothing you saved is lost. Try again, or go back to your home page.</p>
        <div className="row">
          <button className="primary" onClick={() => location.reload()}>
            Try again
          </button>
          <a className="button" href="#/">
            Home
          </a>
        </div>
      </div>
    );
  }
}

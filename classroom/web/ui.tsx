import { ChevronDown } from 'lucide-react';
import { lazy, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ComponentType, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { FeatureId } from '../features';
import { useOn } from './useOn';

export function Md({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ table: ({ children }) => <Table>{children}</Table> }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** A row of tabs. When they would not fit on a phone they become one menu, so none is cut off. */
export function Tabs({ tabs, active, onChange }: { tabs: { id: string; label: ReactNode }[]; active: string; onChange: (id: string) => void }) {
  const phone = usePhone();
  const words = tabs.map((t) => (typeof t.label === 'string' ? t.label : ''));
  // 32px of padding for each tab, and about 9px for each letter.
  if (phone && words.every(Boolean) && tabs.length * 32 + words.join('').length * 9 > 330)
    return (
      <select className="tab-menu" aria-label="Section" value={active} onChange={(e) => onChange(e.target.value)}>
        {tabs.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    );
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === active} className={t.id === active ? 'tab active' : 'tab'} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export interface TabGroup {
  id: string;
  label: string;
  /** `part` ties a tab to a feature the school can turn off. */
  tabs: { id: string; label: string; part?: FeatureId }[];
}

/** Tabs in two short rows for pages with many sections: pick an area, then a page inside it. On a phone, one menu holds them all. */
export function GroupedTabs({ groups: all, active, onChange }: { groups: TabGroup[]; active: string; onChange: (id: string) => void }) {
  const phone = usePhone();
  const on = useOn();
  const groups = all.map((g) => ({ ...g, tabs: g.tabs.filter((t) => on(t.part)) })).filter((g) => g.tabs.length);
  const group = groups.find((g) => g.tabs.some((t) => t.id === active)) ?? groups[0]!;
  if (phone)
    return (
      <select className="tab-menu" aria-label="Section" value={active} onChange={(e) => onChange(e.target.value)}>
        {groups.map((g) =>
          g.tabs.length === 1 ? (
            <option key={g.id} value={g.tabs[0]!.id}>
              {g.label}
            </option>
          ) : (
            <optgroup key={g.id} label={g.label}>
              {g.tabs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
    );
  return (
    <>
      <Tabs tabs={groups} active={group.id} onChange={(id) => onChange(groups.find((g) => g.id === id)!.tabs[0]!.id)} />
      {group.tabs.length > 1 && (
        <div className="subtabs" role="tablist" aria-label={group.label}>
          {group.tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={t.id === active} className={t.id === active ? 'subtab active' : 'subtab'} onClick={() => onChange(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const PHONE = '(max-width: 760px)';
/** True on a phone-sized screen, for the few places that need a different layout and not only different styles. */
export const usePhone = () =>
  useSyncExternalStore(
    (changed) => {
      const m = matchMedia(PHONE);
      m.addEventListener('change', changed);
      return () => m.removeEventListener('change', changed);
    },
    () => matchMedia(PHONE).matches,
  );

/**
 * Every table. On a phone each row becomes a short block: the first cell is its title, a cell marked `main` sits beside
 * the title, and the rest are labelled from the column headings (or a heading's `data-label`). With `fold`, the rest
 * stay closed until the row's RowMore button is pressed. With `keep`, a table small enough for a phone stays a table.
 */
export function Table({ fold, keep, className = '', ...rest }: ComponentProps<'table'> & { fold?: boolean; keep?: boolean }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const t = ref.current!;
    const heads = [...(t.tHead?.rows[0]?.cells ?? [])].map((h) => h.dataset.label ?? h.textContent?.trim() ?? '');
    for (const body of t.tBodies)
      for (const row of body.rows) {
        let i = 0;
        for (const cell of row.cells) {
          if (i > 0 && cell.colSpan === 1 && heads[i]) cell.dataset.label = heads[i];
          i += cell.colSpan;
        }
      }
  });
  return <table ref={ref} className={[className, keep ? 'keep' : 'stack', fold && 'fold-rows'].filter(Boolean).join(' ')} {...rest} />;
}

/** A card that starts closed on a phone, so a long page opens as a short list of its parts. */
export function PhoneFold({ title, children }: { title: string; children: ReactNode }) {
  if (!usePhone()) return children;
  return (
    <details className="card more phone-fold">
      <summary>{title}</summary>
      {children}
    </details>
  );
}

/** Opens the rest of a folded row on a phone. It goes in the row's `main` cell. */
export function RowMore({ of }: { of: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className="row-more" aria-expanded={open} aria-label={`More about ${of}`} onClick={() => setOpen(!open)}>
      <ChevronDown size={20} aria-hidden />
    </button>
  );
}

/** "1 student", "30 students". */
export const students = (n: number) => `${n} student${n === 1 ? '' : 's'}`;

export function Badge({ tone = 'plain', children }: { tone?: 'plain' | 'good' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

/** What went wrong. On a long page it scrolls into view, so a refused save is never silent. */
export function Err({ msg }: { msg: string | null | undefined }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const r = msg ? ref.current?.getBoundingClientRect() : null;
    if (r && (r.top < 0 || r.bottom > window.innerHeight - 80)) ref.current!.scrollIntoView({ block: 'center' });
  }, [msg]);
  return msg ? (
    <p ref={ref} className="error" role="alert">
      {msg}
    </p>
  ) : null;
}

/** What a page or section shows until its data arrives: a quiet placeholder, or what went wrong and a way to retry. */
export function Loading({ error, page }: { error?: string | null; page?: boolean }) {
  const body = error ? (
    <div className="load-error" role="alert">
      <p>{error}</p>
      <div className="row">
        <button onClick={() => location.reload()}>Try again</button>
        {page && (
          <a className="button" href="#/">
            Home
          </a>
        )}
      </div>
    </div>
  ) : (
    <div className="loading" role="status" aria-label="Loading">
      <span />
      <span />
      <span />
    </div>
  );
  return page ? <div className="page">{body}</div> : body;
}

interface Question {
  text: string;
  yes: string;
  /** Left out when there is nothing to decide and the box only tells people something. */
  run?: () => unknown;
  more?: ReactNode;
}
let show: ((q: Question) => void) | null = null;

/** Asks before something that is hard to take back. `yes` names the action, so the button says what it does. */
export function sure(text: string, yes: string, run: () => unknown) {
  if (show) show({ text, yes, run });
  else run();
}

/** Shows something people must read before they carry on, such as a new password. */
export function tell(text: string, more?: ReactNode) {
  show?.({ text, yes: 'Done', more });
}

/** Shows the question `sure` asks. One of these sits at the top of the app. */
export function SureDialog() {
  const [q, setQ] = useState<Question | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    show = setQ;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!q) return;
    const before = document.activeElement as HTMLElement | null;
    first.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setQ(null);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('keydown', esc);
      before?.focus?.();
    };
  }, [q]);
  if (!q) return null;
  return createPortal(
    <div className="ob-backdrop sure" onClick={(e) => q.run && e.target === e.currentTarget && setQ(null)}>
      <div className="ob-modal sure-box" role="alertdialog" aria-modal="true" aria-label={q.text}>
        <p>{q.text}</p>
        {q.more}
        <div className="row">
          {q.run && (
            <button ref={first} onClick={() => setQ(null)}>
              Go back
            </button>
          )}
          <button
            ref={q.run ? undefined : first}
            className="primary"
            onClick={() => {
              setQ(null);
              q.run?.();
            }}
          >
            {q.yes}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

/** A password box with a button to check what was typed. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="password">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button type="button" className="link" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </span>
  );
}

/** Copies text, and shows it to copy by hand where the browser won't allow that. True if it was copied. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    tell(
      'Your browser didn’t let TeachAID copy this. Select it and copy it yourself.',
      <input readOnly aria-label="Text to copy" value={text} onFocus={(e) => e.target.select()} />,
    );
    return false;
  }
}

/** Runs an async action with a busy flag and an error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

/** A page that downloads when it is first opened. A dropped connection gets one more try before the page says it didn't open. */
export function later<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  return lazy(() =>
    load()
      .catch(() => new Promise((r) => setTimeout(r, 1500)).then(load))
      .then((m) => ({ default: m[name] as ComponentType })),
  ) as M[K];
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function pct(n: number | null | undefined): string {
  return n === null || n === undefined ? '–' : `${Math.round(n)}%`;
}
export function tone(n: number | null | undefined): 'good' | 'warn' | 'bad' | 'plain' {
  if (n === null || n === undefined) return 'plain';
  return n >= 80 ? 'good' : n >= 60 ? 'warn' : 'bad';
}

/** Lets people scroll wide tables and long chats with the arrow keys. Safari does not do this by itself. */
export function keyboardScroll() {
  const mark = () => {
    for (const el of document.querySelectorAll<HTMLElement>('main table, .table-wrap, .week-grid, .chat-log, .bubbles')) {
      const scrolls = /auto|scroll/.test(getComputedStyle(el).overflow) && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
      if (scrolls) el.tabIndex = 0;
      else if (el.hasAttribute('tabindex')) el.removeAttribute('tabindex');
    }
  };
  let timer = 0;
  const soon = () => {
    clearTimeout(timer);
    timer = window.setTimeout(mark, 200);
  };
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', soon);
  window.addEventListener('toggle', soon, true);
}

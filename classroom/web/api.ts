import { useCallback, useEffect, useRef, useState } from 'react';

const TOKEN_KEY = 'teachaid.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

const BACK_KEY = 'teachaid.back';
/** The page someone was on when their sign-in ran out, for the same person only. */
export function pageToReturnTo(): { hash: string; who: string | null } | null {
  try {
    return JSON.parse(sessionStorage.getItem(BACK_KEY) ?? 'null') as { hash: string; who: string | null } | null;
  } catch {
    return null;
  }
}
export const forgetReturn = () => sessionStorage.removeItem(BACK_KEY);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, 'TeachAID can’t be reached. Check your internet connection, then try again.');
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    if (res.status === 401 && token) {
      // Signed out by time or by a new password: remember the page, so signing in comes straight back to it.
      setToken(null);
      sessionStorage.setItem(BACK_KEY, JSON.stringify({ hash: location.hash, who: localStorage.getItem('teachaid.who') }));
      location.reload();
    }
    throw new ApiError(res.status, data.error ?? 'Something went wrong on our side. Please try again.');
  }
  return data as T;
}

/** Loads data and reloads it on demand or when a live event says it changed. */
export function useLoad<T>(path: string | null, deps: unknown[] = []): { data: T | null; error: string | null; reload: () => void; setData: (d: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>('GET', path)
      .then((d) => {
        if (live) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, n, ...deps]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, setData, error, reload };
}

type Listener = (event: string, data: Record<string, unknown>) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
function ensureSource() {
  const token = getToken();
  if (source || !token) return;
  source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  for (const ev of ['ai.message', 'safety', 'submitted', 'assigned', 'graded', 'session', 'reopened', 'notification', 'group', 'message', 'focus', 'oral', 'quiz', 'focusmode', 'pass', 'project', 'emergency', 'features']) {
    source.addEventListener(ev, (e) => {
      const data = JSON.parse((e as MessageEvent).data) as Record<string, unknown>;
      for (const l of listeners) l(ev, data);
    });
  }
}

/** Subscribes to server events (live chats, submissions, nudges). */
export function useEvents(fn: Listener) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ensureSource();
    const l: Listener = (e, d) => ref.current(e, d);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
}

export function useRoute(): string[] {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#\/?/, '').split('/').filter(Boolean);
}

export const go = (path: string) => {
  location.hash = `#/${path}`;
};

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
/** For a time at the end of a sentence: "2:52 p.m." already ends with a full stop. */
export const noStop = (text: string): string => text.replace(/\.$/, '');
export function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(iso);
}

/** "Ms. Patel" → "Ms. Patel", "Ava Chen" → "Ava": a friendly name for greetings. */
export function greetName(name: string): string {
  return /^(Mr|Mrs|Ms|Dr|Mx)\.?\s/i.test(name) ? name : (name.split(' ')[0] ?? name);
}

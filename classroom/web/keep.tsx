import { useEffect, useRef, useState } from 'react';

// What someone has typed and the server doesn't have yet, kept on this device so a dropped connection, the Back
// button or being signed out can't lose it. Each person's words are filed under their own account, so the next
// person on a shared Chromebook never sees them, and they are thrown away after a week.
const PREFIX = 'teachaid.keep:';
const WHO = 'teachaid.who';
const WEEK = 7 * 864e5;
const keyOf = (key: string) => `${PREFIX}${localStorage.getItem(WHO) ?? ''}:${key}`;

export function keepFor(userId: string): void {
  try {
    localStorage.setItem(WHO, userId);
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(PREFIX)) continue;
      const at = (JSON.parse(localStorage.getItem(k) ?? '{}') as { at?: number }).at ?? 0;
      if (Date.now() - at > WEEK) localStorage.removeItem(k);
    }
  } catch {
    // Storage is full or switched off: everything still works, it just can't be brought back later.
  }
}
export function keep(key: string, value: unknown): void {
  try {
    localStorage.setItem(keyOf(key), JSON.stringify({ at: Date.now(), value }));
  } catch {
    // See keepFor.
  }
}
export function kept<T>(key: string): T | null {
  try {
    return (JSON.parse(localStorage.getItem(keyOf(key)) ?? 'null') as { value: T } | null)?.value ?? null;
  } catch {
    return null;
  }
}
export const forget = (key: string): void => localStorage.removeItem(keyOf(key));

/** A text box whose words come back after leaving the page. Setting it to '' forgets them. */
export function useKeptText(key: string): [string, (v: string) => void] {
  const [text, setText] = useState(() => kept<string>(key) ?? '');
  const shown = useRef(key);
  useEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    setText(kept<string>(key) ?? '');
  }, [key]);
  return [
    text,
    (v) => {
      setText(v);
      if (v) keep(key, v);
      else forget(key);
    },
  ];
}

/**
 * Keeps a whole form. `value` is what is on screen, or null while the page is still loading; `restore` puts a kept
 * copy back; `version` changes when the page has loaded fresh data. `restored` says a copy came back, `undo` goes back to what the page first showed, and `done` is for after saving.
 */
export function useKeptForm<T>(key: string, value: T | null, restore: (v: T) => void, version?: unknown) {
  const first = useRef<{ key: string; version: unknown; json: string } | null>(null);
  const [restored, setRestored] = useState(false);
  const json = value === null ? null : JSON.stringify(value);
  useEffect(() => {
    if (json === null) return;
    if (first.current?.key !== key || first.current.version !== version) {
      first.current = { key, version, json };
      const old = kept<T>(key);
      const back = old !== null && JSON.stringify(old) !== json;
      setRestored(back);
      if (back) restore(old);
      return;
    }
    if (json === first.current.json) forget(key);
    else keep(key, JSON.parse(json));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, json, version]);
  return {
    restored,
    undo: () => {
      if (first.current) restore(JSON.parse(first.current.json) as T);
      setRestored(false);
    },
    done: () => {
      if (first.current && json !== null) first.current.json = json;
      setRestored(false);
      forget(key);
    },
  };
}

export function Restored({ on, undo }: { on: boolean; undo: () => void }) {
  if (!on) return null;
  return (
    <div className="notice" role="status">
      We kept what you hadn’t saved last time.{' '}
      <button className="link" onClick={undo}>
        Clear it
      </button>
    </div>
  );
}

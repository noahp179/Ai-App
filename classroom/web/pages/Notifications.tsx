import { useEffect, useRef, useState } from 'react';
import type { NotificationItem } from '../../shared';
import { ago, api, go, useEvents, useLoad } from '../api';
import { Empty, Err } from '../ui';
import { RemindersCard } from './StudentTools';

type Notes = { items: NotificationItem[]; unread: number };

const ICON: Record<string, string> = {
  assigned: '📝',
  due_soon: '⏰',
  late: '⚠️',
  graded: '✅',
  extended: '📅',
  excused: '👍',
  post: '📣',
  note: '💬',
  event: '📅',
  submitted: '📥',
  integrity: '🛡️',
  safety: '🚨',
  past_due: '⚠️',
  scheduled: '🗓️',
  step: '🪜',
  project: '🧩',
  office: '🕒',
  club: '🎭',
  volunteer: '🤝',
  feedback: '💡',
  alert: '🔔',
  absence: '🏠',
  invite: '🎟️',
  emergency: '🚨',
  survey: '📊',
  training: '🎓',
  booking: '🚪',
  lunch: '🥪',
  bus: '🚌',
  announcement: '📣',
};

/** Unread count and the latest notification, kept live. Used by the sidebar and the toast. */
export function useNotifications() {
  const notes = useLoad<Notes>('/notifications');
  useEvents((ev) => ev === 'notification' && notes.reload());
  return notes;
}

const open = async (n: NotificationItem) => {
  if (!n.read) await api('POST', '/notifications/read', { ids: [n.id] }).catch(() => {});
  go(n.link);
};

/** A small card in the corner when a new notification arrives while the app is open. */
export function NotificationToast({ items }: { items: NotificationItem[] | undefined }) {
  const seen = useRef<Set<string> | null>(null);
  const [toast, setToast] = useState<NotificationItem | null>(null);
  useEffect(() => {
    if (!items) return;
    if (!seen.current) {
      seen.current = new Set(items.map((n) => `${n.id}:${n.createdAt}`));
      return;
    }
    const fresh = items.find((n) => !n.read && !n.silent && !seen.current!.has(`${n.id}:${n.createdAt}`));
    for (const n of items) seen.current.add(`${n.id}:${n.createdAt}`);
    if (fresh) setToast(fresh);
  }, [items]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      <span className="toast-icon">{ICON[toast.kind] ?? '🔔'}</span>
      <button className="toast-body" onClick={() => (setToast(null), void open(toast))}>
        <strong>{toast.title}</strong>
        {toast.body && <span className="muted small">{toast.body}</span>}
      </button>
      <button className="link muted" aria-label="Dismiss" onClick={() => setToast(null)}>
        ✕
      </button>
    </div>
  );
}

export function NotificationsPage({ student, parent }: { student?: boolean; parent?: boolean }) {
  const { data, error, reload } = useNotifications();
  const [choosing, setChoosing] = useState(false);
  const readAll = async () => {
    await api('POST', '/notifications/read', {});
    reload();
  };
  const today = new Date().toDateString();
  const groups: { label: string; items: NotificationItem[] }[] = [
    { label: 'Today', items: (data?.items ?? []).filter((n) => new Date(n.createdAt).toDateString() === today) },
    { label: 'Earlier', items: (data?.items ?? []).filter((n) => new Date(n.createdAt).toDateString() !== today) },
  ];
  return (
    <div className="page narrow-page">
      <div className="page-head">
        <div>
          <h1>Notifications</h1>
          <p className="muted">{data ? (data.unread ? `${data.unread} unread` : 'You are all caught up.') : ''}</p>
        </div>
        <div className="row tight">
          {(student || parent) && (
            <button aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
              Choose my reminders
            </button>
          )}
          <button disabled={!data?.unread} onClick={readAll}>
            Mark all as read
          </button>
        </div>
      </div>
      {choosing && <RemindersCard parent={parent} />}
      <Err msg={error} />
      {data && data.items.length === 0 && <Empty>No notifications yet. New work, due dates and grades will show up here.</Empty>}
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <section key={g.label}>
              <h4 className="group-head">{g.label}</h4>
              <div className="card note-list">
                {g.items.map((n) => (
                  <button key={n.id} className={n.read ? 'note' : 'note unread'} onClick={() => void open(n)}>
                    <span className="note-icon">{ICON[n.kind] ?? '🔔'}</span>
                    <span className="note-text">
                      <strong>{n.title}</strong>
                      {n.body && <span className="muted small">{n.body}</span>}
                    </span>
                    <span className="muted small note-time">{ago(n.createdAt)}</span>
                  </button>
                ))}
              </div>
            </section>
          ),
      )}
    </div>
  );
}

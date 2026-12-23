import { useEffect, useRef, useState } from 'react';
import type { MessageThreadSummary, MessageThreadView } from '../../shared';
import { ago, api, fmtDate, go, useEvents, useLoad } from '../api';
import { QuietHoursCard, QuietNotice, useQuiet } from './TeacherTime';
import { Badge, Empty, Err, Field, Loading, useAction } from '../ui';

/** Inbox on the left, the open conversation on the right. `base` is the route prefix ('messages' or 'school/messages'). */
export function MessagesPage({ threadId, me, admin = false }: { threadId?: string; me: { id: string; role?: string }; admin?: boolean }) {
  const [q, setQ] = useState('');
  const base = admin ? 'school/messages' : 'messages';
  const list = useLoad<MessageThreadSummary[]>(admin ? `/school/messages${q ? `?q=${encodeURIComponent(q)}` : ''}` : '/messages');
  useEvents((ev) => ev === 'message' && list.reload());
  const composing = threadId === 'new';
  const inbox = (
    <div className={threadId ? 'messages-layout open' : 'messages-layout'}>
      <div className="card thread-list">
        <div className="row between">
          <h3 className="no-margin">{admin ? 'All school messages' : 'Conversations'}</h3>
          {!admin && (
            <button className="primary small" onClick={() => go('messages/new')}>
              New message
            </button>
          )}
        </div>
        {admin && (
          <>
            <p className="muted small">Every conversation at the school, kept for safety. You can read them but not reply unless you're in them.</p>
            <input aria-label="Search by name or subject" placeholder="Search by name or subject" value={q} onChange={(e) => setQ(e.target.value)} />
          </>
        )}
        <Err msg={list.error} />
        {list.data?.length === 0 && <Empty>No messages yet.</Empty>}
        <ul className="plain threads">
          {(list.data ?? []).map((t) => (
            <li key={t.id}>
              <button className={`thread-item ${t.id === threadId ? 'active' : ''}`} onClick={() => go(`${base}/${t.id}`)}>
                <div className="row between">
                  <strong className="ellipsis">{t.with.join(', ') || 'Just you'}</strong>
                  <span className="muted small nowrap">{ago(t.lastAt)}</span>
                </div>
                <div className="row between">
                  <span className="ellipsis">{t.subject}</span>
                  {t.unread > 0 && <Badge tone="info">{t.unread} new</Badge>}
                </div>
                <div className="muted small ellipsis">
                  {t.lastAuthor ? `${t.lastAuthor}: ` : ''}
                  {t.lastText}
                </div>
              </button>
            </li>
          ))}
        </ul>
        {!admin && (me.role === 'teacher' || me.role === 'admin') && <QuietHoursCard />}
      </div>
      <div className="thread-pane">
        <a className="button small back-to-list" href={`#/${base}`}>
          All messages
        </a>
        {composing ? (
          <Compose onSent={(id) => (list.reload(), go(`messages/${id}`))} />
        ) : threadId ? (
          <Thread key={threadId} id={threadId} me={me} admin={admin} onChange={list.reload} />
        ) : (
          <div className="card">
            <Empty>Pick a conversation, or start a new one.</Empty>
          </div>
        )}
      </div>
    </div>
  );
  if (admin) return inbox;
  return (
    <div className="page messages-page">
      <h1>Messages</h1>
      {inbox}
    </div>
  );
}

function Thread({ id, me, admin, onChange }: { id: string; me: { id: string }; admin: boolean; onChange: () => void }) {
  const { data, error, reload } = useLoad<MessageThreadView>(admin ? `/school/messages/${id}` : `/messages/${id}`);
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const a = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEvents((ev, d) => ev === 'message' && d.threadId === id && reload());
  useEffect(() => {
    if (data) onChange();
    end.current?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  if (!data) return <Loading error={error} />;
  const send = () =>
    a.run(async () => {
      await api('POST', `/messages/${id}`, { body: text, urgent });
      setText('');
      setUrgent(false);
      reload();
    });
  return (
    <div className="card thread">
      <h3>{data.subject}</h3>
      <div className="muted small">
        {data.members.map((m) => `${m.name}${m.role === 'parent' ? ' (parent)' : m.role === 'student' ? ' (student)' : ''}`).join(' · ')}
      </div>
      <div className="bubbles">
        {data.messages.map((m) => (
          <div key={m.id} className={`bubble ${m.authorId === me.id ? 'mine' : ''}`}>
            <div className="bubble-head">
              <strong>{m.authorName}</strong> <span className="muted small">{fmtDate(m.createdAt)}</span>
            </div>
            <div className="bubble-body">{m.body}</div>
          </div>
        ))}
        <div ref={end} />
      </div>
      {data.readOnly ? (
        <p className="muted small">You're reading this as the school admin.</p>
      ) : (
        <div className="reply">
          <textarea aria-label="Write a reply"
            rows={3}
            placeholder="Write a reply"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) void send();
            }}
          />
          <QuietNotice quiet={data.quiet ?? []} urgent={urgent} onUrgent={setUrgent} />
          <div className="row">
            <button className="primary" disabled={!text.trim() || a.busy} onClick={send}>
              Send
            </button>
            <span className="muted small">Messages are kept by the school.</span>
          </div>
          <Err msg={a.error} />
        </div>
      )}
    </div>
  );
}

function Compose({ onSent }: { onSent: (id: string) => void }) {
  const contacts = useLoad<{ id: string; name: string; label: string }[]>('/messages/contacts');
  const [to, setTo] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [urgent, setUrgent] = useState(false);
  const a = useAction();
  const list = (contacts.data ?? []).filter((c) => !to.includes(c.id) && (!find || `${c.name} ${c.label}`.toLowerCase().includes(find.toLowerCase())));
  const byId = new Map((contacts.data ?? []).map((c) => [c.id, c]));
  const quiet = useQuiet(to.map((id) => ({ id, name: byId.get(id)?.name ?? '' })));
  return (
    <div className="card">
      <h3>New message</h3>
      <Field label="To">
        <div className="chips">
          {to.map((id) => (
            <span key={id} className="chip">
              {byId.get(id)?.name}
              <button className="link small" aria-label="Remove" onClick={() => setTo(to.filter((x) => x !== id))}>
                ×
              </button>
            </span>
          ))}
        </div>
        <input placeholder="Search a name, class or role" value={find} onChange={(e) => setFind(e.target.value)} />
      </Field>
      {find && (
        <ul className="plain contact-pick">
          {list.slice(0, 8).map((c) => (
            <li key={c.id}>
              <button className="link" onClick={() => (setTo([...to, c.id]), setFind(''))}>
                {c.name} <span className="muted small">· {c.label}</span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="muted small">Nobody matches. You can message your students, their parents, their teachers and school staff.</li>}
        </ul>
      )}
      <Field label="Subject">
        <input value={subject} onChange={(e) => setSubject(e.target.value)} />
      </Field>
      <Field label="Message">
        <textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <QuietNotice quiet={quiet} urgent={urgent} onUrgent={setUrgent} />
      <Err msg={a.error} />
      <div className="row">
        <button
          className="primary"
          disabled={!to.length || !subject.trim() || !body.trim() || a.busy}
          onClick={() =>
            a.run(async () => {
              const { id } = await api<{ id: string }>('POST', '/messages', { to, subject, body, urgent });
              onSent(id);
            })
          }
        >
          Send
        </button>
        <button onClick={() => go('messages')}>Cancel</button>
      </div>
    </div>
  );
}

/** Unread count across all conversations, for the sidebar. */
export function useUnreadMessages(): number {
  const { data, reload } = useLoad<MessageThreadSummary[]>('/messages');
  useEvents((ev) => ev === 'message' && reload());
  useEffect(() => {
    const on = () => reload();
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, [reload]);
  return (data ?? []).reduce((t, x) => t + x.unread, 0);
}

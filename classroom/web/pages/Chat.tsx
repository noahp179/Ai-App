import { useEffect, useRef, useState } from 'react';
import { AI_MODE_HELP, AI_MODE_LABELS, type AiMode, type ChatMessage } from '../../shared';
import { api, useEvents } from '../api';
import { Badge, Err, Md } from '../ui';

const FLAG_LABELS: Record<string, string> = {
  answer_seeking: 'Asked for answer',
  check_work: 'Asked to check work',
  jailbreak: 'Tried to break rules',
  assigned_question: 'Pasted a question',
  evaluation_blocked: 'Marking blocked',
  off_topic: 'Off topic',
  blocked_topic: 'Blocked topic',
  answer_leak_blocked: 'Answer blocked',
  cap_reached: 'Limit reached',
  safety: 'Safety concern',
};

export function ChatLog({ messages, viewer }: { messages: ChatMessage[]; viewer: 'teacher' | 'student' }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);
  return (
    <div className="chat-log">
      {messages.length === 0 && <div className="muted small">No messages yet.</div>}
      {messages.map((m) => (
        <div key={m.id} className={`msg ${m.role}`}>
          <div className="msg-who">
            {m.role === 'student' ? (viewer === 'student' ? 'You' : 'Student') : m.role === 'assistant' ? 'AI tutor' : m.role === 'teacher' ? 'Teacher' : 'TeachAID'}
            {viewer === 'teacher' &&
              m.flags.map((f, i) => (
                <Badge key={i} tone={f.kind === 'safety' ? 'bad' : 'warn'}>
                  <span title={f.note}>{FLAG_LABELS[f.kind] ?? f.kind}</span>
                </Badge>
              ))}
          </div>
          <div className="msg-body">{m.role === 'assistant' ? <Md text={m.content} /> : m.content}</div>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

interface SessionView {
  id: string;
  kind: 'work' | 'review' | 'study';
  mode: AiMode;
  paused: boolean;
  remaining: number;
  maxMessages: number;
  messages: ChatMessage[];
}

/** The student's AI tutor. `getDraft` returns the current answers so grading can see how hints were used. */
export function TutorPanel({ assignmentId, getDraft, closed, review, classId }: { assignmentId: string | null; getDraft?: () => Record<string, string>; closed?: boolean; review?: boolean; classId?: string | null }) {
  const [s, setS] = useState<SessionView | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () =>
    api<SessionView>('POST', '/ai/sessions', { assignmentId, review: review === true, classId: classId ?? undefined })
      .then(setS)
      .catch((e: Error) => setErr(e.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, review, classId]);
  useEvents((ev, d) => {
    if (ev === 'session' && s && d.sessionId === s.id) void load();
  });
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s || !text.trim()) return;
    setBusy(true);
    setErr(null);
    const content = text;
    setText('');
    try {
      const out = await api<{ messages: ChatMessage[]; remaining: number }>('POST', `/ai/sessions/${s.id}/messages`, { content, draft: getDraft?.() });
      setS({ ...s, messages: [...s.messages, ...out.messages], remaining: out.remaining });
    } catch (e2) {
      setText(content);
      setErr((e2 as Error).message);
      void load();
    } finally {
      setBusy(false);
    }
  };
  if (!s) return <div className="card tutor"><Err msg={err} /></div>;
  return (
    <div className="card tutor">
      <div className="tutor-head">
        {s.kind === 'review' ? (
          <>
            <strong>Answer review</strong> <Badge tone="good">Graded</Badge>
            <div className="muted small">Your work is graded, so the tutor can now show the correct answers and explain where marks were lost. Try "explain number 2".</div>
          </>
        ) : (
          <>
            <strong>AI tutor</strong> <Badge tone="info">{AI_MODE_LABELS[s.mode]}</Badge>
            <div className="muted small">{AI_MODE_HELP[s.mode]} It won't give answers or check your work until it is graded.</div>
          </>
        )}
        {assignmentId && <div className="notice small">Your teacher can read this chat. {s.remaining} of {s.maxMessages} messages left.</div>}
      </div>
      <ChatLog messages={s.messages} viewer="student" />
      {s.paused ? (
        <div className="notice">Your teacher has paused AI help for you.</div>
      ) : closed ? (
        <div className="notice">The tutor is closed because you submitted.</div>
      ) : (
        <form className="row" onSubmit={send}>
          <input placeholder={s.kind === 'review' ? 'Ask about any question, e.g. explain number 1' : 'Ask how or why, not just what…'} value={text} onChange={(e) => setText(e.target.value)} disabled={busy || s.remaining === 0} />
          <button className="primary" disabled={busy || !text.trim() || s.remaining === 0}>
            {busy ? '…' : 'Ask'}
          </button>
        </form>
      )}
      <Err msg={err} />
    </div>
  );
}

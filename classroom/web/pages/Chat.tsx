import { useEffect, useRef, useState } from 'react';
import { AI_MODE_HELP, AI_MODE_LABELS, type AiMode, type ChatAttachment, type ChatMessage, type Scenario } from '../../shared';
import { api, useEvents } from '../api';
import { canListen, canSpeak, speak, useDictation } from './Tools';
import { Badge, Err, Md } from '../ui';

const FLAG_LABELS: Record<string, string> = {
  answer_seeking: 'Asked for answer',
  check_work: 'Asked to check work',
  jailbreak: 'Tried to break rules',
  assigned_question: 'Pasted a question',
  evaluation_blocked: 'Marking blocked',
  unsafe_blocked: 'Unsafe reply blocked',
  off_topic: 'Off topic',
  blocked_topic: 'Blocked topic',
  answer_leak_blocked: 'Answer blocked',
  cap_reached: 'Limit reached',
  safety: 'Safety concern',
};

export function ChatLog({ messages, viewer, tutorName = 'AI tutor' }: { messages: ChatMessage[]; viewer: 'teacher' | 'student'; tutorName?: string }) {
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
            {m.role === 'student' ? (viewer === 'student' ? 'You' : 'Student') : m.role === 'assistant' ? tutorName : m.role === 'teacher' ? 'Teacher' : 'TeachAID'}
            {viewer === 'teacher' &&
              m.flags.map((f, i) => (
                <Badge key={i} tone={f.kind === 'safety' ? 'bad' : 'warn'}>
                  <span title={f.note}>{FLAG_LABELS[f.kind] ?? f.kind}</span>
                </Badge>
              ))}
          </div>
          <div className="msg-body">{m.role === 'assistant' ? <Md text={m.content} /> : m.content}</div>
          {!!m.sources?.length && (
            <div className="msg-sources">
              {m.sources.map((x) => (
                <a key={x.n} href={`#/source/${x.id}/${x.page}`}>
                  [{x.n}] {x.name}, {x.unit} {x.page}
                </a>
              ))}
            </div>
          )}
          {m.attachment && (
            <div className="msg-attach">
              {m.attachment.image && <img src={m.attachment.image} alt={m.attachment.kind === 'graph' ? 'Graph' : 'Whiteboard'} />}
              {m.attachment.exprs && <div className="small muted">{m.attachment.exprs.join(' · ')}</div>}
            </div>
          )}
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

interface SessionView {
  id: string;
  kind: 'work' | 'review' | 'study' | 'roleplay';
  /** The character the tutor speaks as, if the class has one for this unit. */
  character?: string;
  mode: AiMode;
  paused: boolean;
  remaining: number;
  maxMessages: number;
  messages: ChatMessage[];
}

/** The student's AI tutor. `getDraft` returns the current answers so grading can see how hints were used. */
export function TutorPanel({ assignmentId, getDraft, closed, review, classId, scenario }: { assignmentId: string | null; getDraft?: () => Record<string, string>; closed?: boolean; review?: boolean; classId?: string | null; scenario?: Scenario }) {
  const [s, setS] = useState<SessionView | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [voice, setVoice] = useState(false);
  const [spokenIn, setSpokenIn] = useState(false);
  const dict = useDictation((t) => (setText(t), setSpokenIn(true)));
  const load = () =>
    api<SessionView>('POST', '/ai/sessions', { assignmentId, review: review === true, classId: classId ?? undefined, scenarioId: scenario?.id })
      .then(setS)
      .catch((e: Error) => setErr(e.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, review, classId, scenario?.id]);
  useEvents((ev, d) => {
    if (ev === 'session' && s && d.sessionId === s.id) void load();
  });
  const post = async (content: string, attachment?: ChatAttachment) => {
    if (!s) throw new Error('Open the tutor first.');
    setBusy(true);
    setErr(null);
    dict.stop();
    try {
      const out = await api<{ messages: ChatMessage[]; remaining: number }>('POST', `/ai/sessions/${s.id}/messages`, { content, draft: getDraft?.(), attachment });
      setS({ ...s, messages: [...s.messages, ...out.messages], remaining: out.remaining });
      const reply = out.messages.filter((m) => m.role === 'assistant').at(-1);
      if (reply && (voice || spokenIn)) speak(reply.content);
      setSpokenIn(false);
    } catch (e2) {
      setErr((e2 as Error).message);
      void load();
      throw e2;
    } finally {
      setBusy(false);
    }
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!s || !text.trim()) return;
    const content = text;
    setText('');
    await post(content).catch(() => setText(content));
  };
  // The whiteboard and graph on the page send their picture through here.
  const postRef = useRef(post);
  postRef.current = post;
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(() => {
    if (closed || review) return;
    const on = (ev: Event) => {
      const { attachment, resolve, reject } = (ev as CustomEvent<{ attachment: ChatAttachment; resolve: () => void; reject: (e: Error) => void }>).detail;
      const content = textRef.current;
      setText('');
      postRef.current(content, attachment).then(resolve, (e: Error) => (setText(content), reject(e)));
    };
    window.addEventListener('tutor:attach', on);
    return () => window.removeEventListener('tutor:attach', on);
  }, [closed, review]);
  if (!s) return <div className="card tutor"><Err msg={err} /></div>;
  return (
    <div className="card tutor">
      <div className="tutor-head">
        {scenario ? (
          <div className="muted small">
            {scenario.kind === 'debate' ? 'Make your case and answer theirs.' : scenario.kind === 'interview' ? 'Ask your questions.' : 'Answer as you would in real life.'} Your teacher can read this chat. {s.remaining} of {s.maxMessages} messages left.
          </div>
        ) : s.kind === 'review' ? (
          <>
            <strong>Answer review</strong> <Badge tone="good">Graded</Badge>
            <div className="muted small">Your work is graded, so the tutor can now show the correct answers and explain where marks were lost. Try "explain number 2".</div>
          </>
        ) : (
          <>
            <div className="row between">
              <span>
                <strong>{s.character ? `${s.character}, your AI tutor` : 'AI tutor'}</strong> <Badge tone="info">{AI_MODE_LABELS[s.mode]}</Badge>
              </span>
              {canSpeak() && (
                <label className="check small">
                  <input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Read replies aloud
                </label>
              )}
            </div>
            <div className="muted small">{AI_MODE_HELP[s.mode]} It won't give answers or check your work until it is graded.</div>
          </>
        )}
        {assignmentId && <div className="notice small">Your teacher can read this chat. {s.remaining} of {s.maxMessages} messages left.</div>}
      </div>
      <ChatLog messages={s.messages} viewer="student" tutorName={scenario ? scenario.character : s.character} />
      {s.paused ? (
        <div className="notice">Your teacher has paused AI help for you.</div>
      ) : closed ? (
        <div className="notice">The tutor is closed because you submitted.</div>
      ) : (
        <form className="tutor-form" onSubmit={send}>
          <input placeholder={scenario ? (scenario.kind === 'debate' ? 'I think…' : 'Say or ask something') : s.kind === 'review' ? 'Ask about any question, e.g. explain number 1' : 'Ask how or why, not just what…'} value={text} onChange={(e) => (setText(e.target.value), setSpokenIn(false))} disabled={busy || s.remaining === 0} />
          <button type="button" className={dict.on ? 'mic icon on' : 'mic icon'} onClick={dict.toggle} aria-pressed={dict.on} aria-label={dict.on ? 'Stop listening' : 'Speak your question'} title={canListen() ? 'Speak your question' : 'Speaking needs Chrome or Edge'} disabled={busy || s.remaining === 0}>
            <span className="mic-dot" aria-hidden />
          </button>
          <button className="primary" disabled={busy || !text.trim() || s.remaining === 0}>
            {busy ? '…' : scenario ? 'Send' : 'Ask'}
          </button>
        </form>
      )}
      <Err msg={err ?? dict.error} />
    </div>
  );
}

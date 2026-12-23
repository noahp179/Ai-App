import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatAttachment, OralCheckView, StudentTool } from '../../shared';
import { evalFormula } from '../../variants';
import { api, useLoad } from '../api';
import { Badge, Empty, Err, Loading, Tabs } from '../ui';

// ---------- speech (browser built-in: Chrome and Edge) ----------

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
};
const RecognitionCtor = (): (new () => Recognition) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const canListen = () => !!RecognitionCtor();
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

/** Reads text aloud with the browser's voice. Markdown symbols are dropped first. */
export function speak(text: string) {
  if (!canSpeak()) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[*_`#>]/g, '').replace(/\^2/g, ' squared').replace(/\^/g, ' to the power of '));
  u.lang = 'en-CA';
  u.rate = 1;
  window.speechSynthesis.speak(u);
}

/** Dictation: press to talk, press again to stop. Calls onText with the words heard so far. */
export function useDictation(onText: (text: string, final: boolean) => void) {
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const start = () => {
    const C = RecognitionCtor();
    if (!C) return setError('Speaking needs Chrome or Edge. You can type instead.');
    const r = new C();
    r.lang = 'en-CA';
    r.interimResults = true;
    r.continuous = true;
    r.onresult = (e) => {
      let text = '';
      let final = true;
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i]![0]!.transcript;
        if (!e.results[i]!.isFinal) final = false;
      }
      onText(text.trim(), final);
    };
    r.onerror = (e) => setError(e.error === 'not-allowed' ? 'Allow the microphone in your browser to speak your answer.' : `Microphone: ${e.error}`);
    r.onend = () => setOn(false);
    rec.current = r;
    setError(null);
    r.start();
    setOn(true);
  };
  const stop = () => {
    rec.current?.stop();
    setOn(false);
  };
  useEffect(() => () => rec.current?.stop(), []);
  return { on, error, start, stop, toggle: () => (on ? stop() : start()) };
}

export function MicButton({ d, label = 'Speak' }: { d: ReturnType<typeof useDictation>; label?: string }) {
  return (
    <button type="button" className={d.on ? 'mic on' : 'mic'} onClick={d.toggle} aria-pressed={d.on} title={canListen() ? 'Speak instead of typing' : 'Speaking needs Chrome or Edge'}>
      <span className="mic-dot" aria-hidden /> {d.on ? 'Listening… tap to stop' : label}
    </button>
  );
}

// ---------- equation rendering ----------

/** Renders typed math like (x+3)/(x-1), x^2, sqrt(b^2-4ac) as formatted math. Anything it can't read is shown as typed. */
export function MathView({ src }: { src: string }) {
  let i = 0;
  const s = src.replace(/\*/g, '×').replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/!=/g, '≠').replace(/\+-/g, '±');
  const strip = (n: ReactNode[]) => n;
  const group = (close: string): ReactNode[] => {
    const out: ReactNode[] = [];
    while (i < s.length && s[i] !== close) out.push(...term());
    i++;
    return out;
  };
  const atom = (): { nodes: ReactNode[]; paren: boolean } => {
    const ch = s[i];
    if (ch === undefined) return { nodes: [], paren: false };
    if (s.startsWith('sqrt(', i)) {
      i += 5;
      const inner = group(')');
      return { nodes: [<span key={`r${i}`} className="m-root"><span className="m-radical">√</span><span className="m-radicand">{inner}</span></span>], paren: false };
    }
    if (ch === '(') {
      i++;
      return { nodes: group(')'), paren: true };
    }
    const m = /^(\d+(?:\.\d+)?|[A-Za-zα-ωπ]|.)/.exec(s.slice(i))!;
    i += m[0].length;
    return { nodes: [m[0] === ' ' ? '\u00a0' : m[0]], paren: false };
  };
  const wrap = (a: { nodes: ReactNode[]; paren: boolean }) => (a.paren ? ['(', ...a.nodes, ')'] : a.nodes);
  const term = (): ReactNode[] => {
    let base = atom();
    let nodes = wrap(base);
    while (s[i] === '^') {
      i++;
      const e = atom();
      nodes = [<span key={`p${i}`}>{nodes}<sup>{strip(e.nodes)}</sup></span>];
      base = { nodes, paren: false };
    }
    if (s[i] === '/' ) {
      i++;
      const den = atom();
      let dn = den.nodes;
      while (s[i] === '^') {
        i++;
        const e = atom();
        dn = [<span key={`dp${i}`}>{den.paren ? ['(', ...dn, ')'] : dn}<sup>{e.nodes}</sup></span>];
      }
      return [
        <span key={`f${i}`} className="m-frac">
          <span className="m-num">{base.paren ? base.nodes : nodes}</span>
          <span className="m-den">{dn}</span>
        </span>,
      ];
    }
    return nodes;
  };
  const out: ReactNode[] = [];
  let guard = 0;
  while (i < s.length && guard++ < 2000) out.push(...term());
  return <span className="math-view">{out}</span>;
}
const MATHY = /[\^/]|sqrt\(|[≤≥±√π]/;
/** Shows the formatted version of an answer under the box, once it has math in it. */
export function MathPreview({ text }: { text: string }) {
  if (!text || !MATHY.test(text)) return null;
  return (
    <div className="math-preview" aria-live="polite">
      <span className="field-label">Shows as</span> <MathView src={text} />
    </div>
  );
}
export const TEMPLATES: { label: ReactNode; insert: string; title: string }[] = [
  { label: <MathView src="(a)/(b)" />, insert: '()/()', title: 'Fraction' },
  { label: <MathView src="x^(n)" />, insert: '^()', title: 'Power' },
  { label: <MathView src="sqrt(x)" />, insert: 'sqrt()', title: 'Square root' },
  { label: '±', insert: '±', title: 'Plus or minus' },
  { label: 'π', insert: 'π', title: 'Pi' },
  { label: '≤', insert: '≤', title: 'Less than or equal' },
  { label: '≥', insert: '≥', title: 'Greater than or equal' },
];

// ---------- whiteboard ----------

const COLORS = ['#1d2433', '#3b5bdb', '#d6336c', '#2f9e44'];
type Stroke = { color: string; width: number; pts: [number, number][] };

function Whiteboard({ onShare, canShare }: { onShare: (a: ChatAttachment) => Promise<void>; canShare: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [color, setColor] = useState(COLORS[0]!);
  const [eraser, setEraser] = useState(false);
  const [sent, setSent] = useState(false);
  const cur = useRef<Stroke | null>(null);
  const draw = (list: Stroke[]) => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#eef1f6';
    g.lineWidth = 1;
    for (let y = 24; y < c.height; y += 24) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(c.width, y);
      g.stroke();
    }
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const s of list) {
      g.strokeStyle = s.color;
      g.lineWidth = s.width;
      g.beginPath();
      s.pts.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
  };
  useEffect(() => draw(strokes), [strokes]);
  const pos = (e: React.PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [((e.clientX - r.left) * ref.current!.width) / r.width, ((e.clientY - r.top) * ref.current!.height) / r.height];
  };
  const down = (e: React.PointerEvent) => {
    ref.current!.setPointerCapture(e.pointerId);
    cur.current = { color: eraser ? '#fff' : color, width: eraser ? 18 : 3, pts: [pos(e)] };
    setSent(false);
  };
  const move = (e: React.PointerEvent) => {
    if (!cur.current) return;
    cur.current.pts.push(pos(e));
    draw([...strokes, cur.current]);
  };
  const up = () => {
    if (cur.current) setStrokes([...strokes, cur.current]);
    cur.current = null;
  };
  const share = async () => {
    const c = ref.current!;
    await onShare({ kind: 'whiteboard', image: c.toDataURL('image/jpeg', 0.8), strokes: strokes.length });
    setSent(true);
  };
  return (
    <div className="board">
      <div className="row between wrap board-tools">
        <div className="row">
          {COLORS.map((c) => (
            <button key={c} type="button" className={!eraser && color === c ? 'swatch on' : 'swatch'} style={{ background: c }} onClick={() => (setColor(c), setEraser(false))} aria-label={`Pen ${c}`} />
          ))}
          <button type="button" className={eraser ? 'small-btn on' : 'small-btn'} onClick={() => setEraser(!eraser)}>
            Eraser
          </button>
          <button type="button" className="small-btn" onClick={() => setStrokes(strokes.slice(0, -1))} disabled={!strokes.length}>
            Undo
          </button>
          <button type="button" className="small-btn" onClick={() => setStrokes([])} disabled={!strokes.length}>
            Clear
          </button>
        </div>
        {canShare && (
          <button type="button" className="primary" onClick={share} disabled={!strokes.length}>
            {sent ? 'Shown to the tutor' : 'Show the tutor'}
          </button>
        )}
      </div>
      <canvas ref={ref} width={760} height={420} className="board-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} />
    </div>
  );
}

// ---------- graphing calculator ----------

/** Turns "y = 2x + 1" into something the formula reader understands, for a given x. */
export function graphValue(expr: string, x: number): number | null {
  const rhs = expr.includes('=') ? expr.split('=').slice(1).join('=') : expr;
  const src = rhs
    .replace(/\s+/g, '')
    .replace(/[−–]/g, '-')
    .replace(/π/g, `(${Math.PI})`)
    .replace(/(\d|\))(?=[x(]|sqrt)/g, '$1*')
    .replace(/x(?=[\d(x]|sqrt)/g, 'x*')
    .replace(/x/g, `(${x})`);
  if (!src) return null;
  try {
    const v = evalFormula(src);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}
const LINE_COLORS = ['#3b5bdb', '#d6336c', '#2f9e44', '#c77700'];

function GraphTool({ onShare, canShare }: { onShare: (a: ChatAttachment) => Promise<void>; canShare: boolean }) {
  const [exprs, setExprs] = useState<string[]>(['y = 2x + 1', '']);
  const [range, setRange] = useState(10);
  const [sent, setSent] = useState(false);
  const ref = useRef<HTMLCanvasElement>(null);
  const live = exprs.map((e) => e.trim()).filter(Boolean);
  const bad = exprs.map((e) => !!e.trim() && graphValue(e, 1.2345) === null && graphValue(e, 2) === null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    const sx = (x: number) => ((x + range) / (2 * range)) * W;
    const yr = range * 0.75;
    const sy = (y: number) => H - ((y + yr) / (2 * yr)) * H;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    g.lineWidth = 1;
    const step = range > 20 ? 5 : range > 10 ? 2 : 1;
    g.font = '12px Inter, system-ui, sans-serif';
    for (let v = -Math.ceil(range / step) * step; v <= range; v += step) {
      g.strokeStyle = v === 0 ? '#98a2b3' : '#eef1f6';
      g.beginPath();
      g.moveTo(sx(v), 0);
      g.lineTo(sx(v), H);
      g.stroke();
      if (Math.abs(v) <= yr) {
        g.beginPath();
        g.moveTo(0, sy(v));
        g.lineTo(W, sy(v));
        g.stroke();
      }
      if (v !== 0 && v % (step * 2) === 0) {
        g.fillStyle = '#667085';
        g.fillText(String(v), sx(v) + 3, sy(0) + 14);
        if (Math.abs(v) <= yr) g.fillText(String(v), sx(0) + 5, sy(v) - 3);
      }
    }
    exprs.forEach((e, k) => {
      if (!e.trim() || bad[k]) return;
      g.strokeStyle = LINE_COLORS[k % LINE_COLORS.length]!;
      g.lineWidth = 2.5;
      g.beginPath();
      let pen = false;
      for (let px = 0; px <= W; px += 2) {
        const x = (px / W) * 2 * range - range;
        const y = graphValue(e, x);
        if (y === null || Math.abs(y) > yr * 10) {
          pen = false;
          continue;
        }
        if (pen) g.lineTo(px, sy(y));
        else g.moveTo(px, sy(y));
        pen = true;
      }
      g.stroke();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exprs, range]);
  const share = async () => {
    await onShare({ kind: 'graph', exprs: live, image: ref.current!.toDataURL('image/png') });
    setSent(true);
  };
  return (
    <div className="graph-tool">
      <div className="graph-exprs">
        {exprs.map((e, k) => (
          <div key={k} className="graph-expr">
            <span className="line-key" style={{ background: LINE_COLORS[k % LINE_COLORS.length] }} />
            <input
              value={e}
              placeholder="y = …"
              onChange={(ev) => {
                const next = exprs.map((x, j) => (j === k ? ev.target.value : x));
                if (k === exprs.length - 1 && ev.target.value && exprs.length < 4) next.push('');
                setExprs(next);
                setSent(false);
              }}
              aria-label={`Equation ${k + 1}`}
            />
            {bad[k] && <span className="small bad-text">Can't read this</span>}
          </div>
        ))}
      </div>
      <div className="row between wrap">
        <div className="row">
          <button type="button" className="small-btn" onClick={() => setRange(Math.max(2, range / 2))}>
            Zoom in
          </button>
          <button type="button" className="small-btn" onClick={() => setRange(Math.min(100, range * 2))}>
            Zoom out
          </button>
          <span className="muted small">
            x from −{range} to {range}
          </span>
        </div>
        {canShare && (
          <button type="button" className="primary" onClick={share} disabled={!live.length || bad.some(Boolean)}>
            {sent ? 'Shown to the tutor' : 'Show the tutor'}
          </button>
        )}
      </div>
      <canvas ref={ref} width={760} height={420} className="graph-canvas" />
    </div>
  );
}

// ---------- equation editor ----------

function EquationTool() {
  const [text, setText] = useState('x = (-b ± sqrt(b^2 - 4ac))/(2a)');
  const box = useRef<HTMLInputElement>(null);
  const add = (t: string) => {
    const el = box.current!;
    const st = el.selectionStart ?? text.length;
    const next = text.slice(0, st) + t + text.slice(el.selectionEnd ?? st);
    setText(next);
    const caret = st + (t.includes('()') ? t.indexOf('()') + 1 : t.length);
    requestAnimationFrame(() => (el.focus(), el.setSelectionRange(caret, caret)));
  };
  return (
    <div className="equation-tool">
      <div className="math-keys" role="toolbar" aria-label="Equation templates">
        {TEMPLATES.map((t) => (
          <button key={t.title} type="button" title={t.title} onMouseDown={(e) => e.preventDefault()} onClick={() => add(t.insert)}>
            {t.label}
          </button>
        ))}
      </div>
      <input ref={box} value={text} onChange={(e) => setText(e.target.value)} aria-label="Equation" />
      <div className="equation-out">
        <MathView src={text} />
      </div>
      <p className="muted small no-margin">Type with ^ for powers, / for fractions and sqrt() for roots. Copy what you need into your answer; answer boxes show the same preview as you type.</p>
    </div>
  );
}

// ---------- the tools card ----------

const TOOL_LABEL: Record<StudentTool, string> = { whiteboard: 'Whiteboard', graph: 'Graphing calculator', equation: 'Equation editor' };

/** Sends something to the open tutor panel on this page. */
export const showTutor = (a: ChatAttachment) =>
  new Promise<void>((resolve, reject) => window.dispatchEvent(new CustomEvent('tutor:attach', { detail: { attachment: a, resolve, reject } })));

export function StudentToolsCard({ tools, tutorOn }: { tools: StudentTool[]; tutorOn: boolean }) {
  const [tab, setTab] = useState<StudentTool | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!tools.length) return null;
  const share = async (a: ChatAttachment) => {
    setErr(null);
    try {
      await showTutor(a);
    } catch (e) {
      setErr((e as Error).message);
      throw e;
    }
  };
  if (!tab)
    return (
      <details className="fold tools-fold">
        <summary>Tools: {tools.map((t) => TOOL_LABEL[t]!.toLowerCase()).join(', ')}</summary>
        <div className="row wrap">
          {tools.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)}>
              {TOOL_LABEL[t]}
            </button>
          ))}
        </div>
      </details>
    );
  return (
    <section className="card tools-card">
      <div className="row between wrap">
        <strong>Tools</strong>
        <button type="button" className="link" onClick={() => setTab(null)}>
          Close
        </button>
      </div>
          <Tabs active={tab} onChange={(x) => setTab(x as StudentTool)} tabs={tools.map((t) => ({ id: t, label: TOOL_LABEL[t] }))} />
          {tab === 'whiteboard' && <Whiteboard onShare={share} canShare={tutorOn} />}
          {tab === 'graph' && <GraphTool onShare={share} canShare={tutorOn} />}
          {tab === 'equation' && <EquationTool />}
          {tutorOn && tab !== 'equation' && <p className="muted small no-margin">The tutor can look at it and ask about your thinking. It won't mark it or finish it for you, and your teacher can see what you share.</p>}
          <Err msg={err} />
    </section>
  );
}

// ---------- Socratic oral check ----------

export function OralCheckCard({ assignmentId }: { assignmentId: string }) {
  const d = useLoad<{ check: OralCheckView | null }>(`/assignments/${assignmentId}/oral-check`);
  const [check, setCheck] = useState<OralCheckView | null>(null);
  const [text, setText] = useState('');
  const [spoken, setSpoken] = useState(false);
  const [voice, setVoice] = useState(canSpeak());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const said = useRef(0);
  const dict = useDictation((t) => (setText(t), setSpoken(true)));
  const c = check ?? d.data?.check ?? null;
  useEffect(() => {
    if (!c || !voice) return;
    const tutorTurns = c.turns.filter((x) => x.role === 'tutor');
    if (tutorTurns.length > said.current && said.current > 0) speak(tutorTurns.at(-1)!.text);
    said.current = tutorTurns.length;
  }, [c, voice]);
  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ check: OralCheckView }>('POST', `/assignments/${assignmentId}/oral-check`);
      said.current = 0;
      setCheck(r.check);
      if (voice) speak(r.check.turns.filter((x) => x.role === 'tutor').map((x) => x.text).join(' '));
      said.current = r.check.turns.filter((x) => x.role === 'tutor').length;
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!c || !text.trim()) return;
    dict.stop();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ check: OralCheckView }>('POST', `/oral-checks/${c.id}/answer`, { text, spoken });
      setCheck(r.check);
      setText('');
      setSpoken(false);
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!d.data && !check) return null;
  return (
    <section className="card oral">
      <div className="row between wrap">
        <h3 className="no-margin">Explain your answers</h3>
        {c?.status === 'done' ? <Badge tone="good">Done</Badge> : canSpeak() && (
          <label className="check small">
            <input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Read questions aloud
          </label>
        )}
      </div>
      {!c ? (
        <>
          <p className="muted">Your teacher wants to hear how you got your answers. The tutor asks about a few of them, one at a time. It won't tell you if they're right. About 3 minutes.</p>
          <button className="primary" onClick={start} disabled={busy}>
            Start
          </button>
        </>
      ) : (
        <>
          <div className="oral-turns">
            {c.turns.map((t, i) => (
              <div key={i} className={`msg ${t.role === 'tutor' ? 'assistant' : 'student'}`}>
                <div className="msg-who">
                  {t.role === 'tutor' ? 'Tutor' : 'You'}
                  {t.spoken && <Badge tone="info">Spoken</Badge>}
                </div>
                <div className="msg-body">{t.text}</div>
              </div>
            ))}
          </div>
          {c.status === 'open' && (
            <form className="oral-answer" onSubmit={send}>
              <textarea aria-label="Your answer" rows={3} value={text} placeholder="Press Speak and explain out loud, or type here." onChange={(e) => (setText(e.target.value), setSpoken(false))} />
              <div className="row between wrap">
                <MicButton d={dict} label="Speak my answer" />
                <button className="primary" disabled={busy || !text.trim()}>
                  Send
                </button>
              </div>
              <Err msg={dict.error} />
            </form>
          )}
        </>
      )}
      <Err msg={err} />
    </section>
  );
}

const RATING: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  strong: { label: 'Explained it well', tone: 'good' },
  partial: { label: 'Partly explained', tone: 'warn' },
  weak: { label: "Couldn't explain", tone: 'bad' },
};

export function OralCheckTeacherCard({ assignmentId, studentId }: { assignmentId: string; studentId: string }) {
  const d = useLoad<{ check: OralCheckView | null }>(`/assignments/${assignmentId}/students/${studentId}/oral-check`);
  const c = d.data?.check;
  if (!c) return null;
  const r = c.rating ? RATING[c.rating] : null;
  return (
    <section className="card oral">
      <div className="row between wrap">
        <h3 className="no-margin">Oral check</h3>
        {c.status === 'open' ? <Badge tone="info">In progress</Badge> : r && <Badge tone={r.tone}>{r.label}</Badge>}
      </div>
      {c.note && <p className="no-margin">{c.note}</p>}
      {!!c.scores?.length && (
        <div className="oral-scores">
          {c.scores.map((s) => (
            <div key={s.n} className="oral-score">
              <span className={`score-dot s${s.score}`} aria-label={`${s.score} of 2`} />
              <span>
                <strong>Question {s.n}.</strong> {s.reason}
              </span>
            </div>
          ))}
        </div>
      )}
      <details>
        <summary>Read the conversation</summary>
        <div className="oral-turns">
          {c.turns.map((t, i) => (
            <div key={i} className={`msg ${t.role === 'tutor' ? 'assistant' : 'student'}`}>
              <div className="msg-who">
                {t.role === 'tutor' ? 'Tutor' : 'Student'}
                {t.spoken && <Badge tone="info">Spoken</Badge>}
              </div>
              <div className="msg-body">{t.text}</div>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

export function OralChecksCard({ assignmentId }: { assignmentId: string }) {
  const d = useLoad<OralCheckView[]>(`/assignments/${assignmentId}/oral-checks`);
  if (!d.data) return <Loading error={d.error} />;
  const done = d.data.filter((x) => x.status === 'done');
  const by = (r: string) => done.filter((x) => x.rating === r);
  return (
    <section className="card">
      <div className="row between wrap">
        <h3 className="no-margin">Oral checks</h3>
        <span className="muted small">
          {done.length} done{d.data.length > done.length ? `, ${d.data.length - done.length} in progress` : ''}
        </span>
      </div>
      {!d.data.length ? (
        <Empty>No one has done the oral check yet. Students see it right after they turn in.</Empty>
      ) : (
        <div className="oral-groups">
          {(['weak', 'partial', 'strong'] as const).map((r) => (
            <div key={r} className="oral-group">
              <Badge tone={RATING[r]!.tone}>
                {RATING[r]!.label} · {by(r).length}
              </Badge>
              <div className="small">
                {by(r).map((x, i) => (
                  <span key={x.id}>
                    {i > 0 && ', '}
                    <a href={`#/work/${assignmentId}/${x.studentId}`}>{x.studentName}</a>
                    {r === 'weak' && x.workPercent !== null && x.workPercent !== undefined && x.workPercent >= 80 && <span className="muted"> ({Math.round(x.workPercent)}% on paper)</span>}
                  </span>
                ))}
                {!by(r).length && <span className="muted">No one</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

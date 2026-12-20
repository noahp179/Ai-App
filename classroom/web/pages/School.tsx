import { useEffect, useState } from 'react';
import { api, useLoad } from '../api';
import { Err, Field, useAction } from '../ui';

interface School {
  name: string;
  teacherCode: string | null;
  isAdmin: boolean;
  ai: { provider: string; model: string; baseUrl: string; hasKey: boolean };
  providers: { id: string; label: string; needsKey: boolean; defaultModel: string }[];
  teachers: { id: string; name: string; email: string; role: string }[];
}

export function SchoolPage() {
  const { data, error, reload } = useLoad<School>('/school');
  const [ai, setAi] = useState({ provider: 'demo', model: '', baseUrl: '', key: '' });
  const [name, setName] = useState('');
  const [test, setTest] = useState<{ ok: boolean; reply: string } | null>(null);
  const a = useAction();
  useEffect(() => {
    if (data) {
      setAi({ provider: data.ai.provider, model: data.ai.model, baseUrl: data.ai.baseUrl, key: '' });
      setName(data.name);
    }
  }, [data]);
  if (!data) return <div className="page"><Err msg={error} /></div>;
  const provider = data.providers.find((p) => p.id === ai.provider);
  const save = () =>
    a.run(async () => {
      await api('PUT', '/school', { name, ai });
      setTest(null);
      reload();
    });
  return (
    <div className="page">
      <h1>School settings</h1>
      <div className="card narrow">
        <h3>School</h3>
        <Field label="Name">
          <input value={name} disabled={!data.isAdmin} onChange={(e) => setName(e.target.value)} />
        </Field>
        {data.teacherCode && (
          <p>
            Teacher sign-up code: <code className="code">{data.teacherCode}</code>
            <br />
            <span className="muted small">Share this with teachers at your school so they can create accounts.</span>
          </p>
        )}
        <h4>Staff</h4>
        <ul className="plain">
          {data.teachers.map((t) => (
            <li key={t.id}>
              {t.name} <span className="muted">· {t.email} · {t.role}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="card narrow">
        <h3>AI provider</h3>
        <p className="muted">
          Every student chat goes through TeachAID's server using the school's key. Students never see the key. The demo tutor gives scripted hints so you can try everything without a key.
        </p>
        <Field label="Provider">
          <select disabled={!data.isAdmin} value={ai.provider} onChange={(e) => setAi({ ...ai, provider: e.target.value, model: data.providers.find((p) => p.id === e.target.value)?.defaultModel ?? '' })}>
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        {ai.provider !== 'demo' && (
          <>
            <Field label="Model" hint="For example claude-sonnet-5-5 or a model name from your OpenAI account.">
              <input disabled={!data.isAdmin} value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} />
            </Field>
            {(ai.provider === 'openai_compatible' || ai.provider === 'ollama') && (
              <Field label="Server address">
                <input disabled={!data.isAdmin} placeholder="http://127.0.0.1:11434" value={ai.baseUrl} onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })} />
              </Field>
            )}
            <Field label="API key" hint={data.ai.hasKey ? 'A key is saved. Leave blank to keep it.' : provider?.needsKey ? 'Required.' : 'Optional.'}>
              <input disabled={!data.isAdmin} type="password" value={ai.key} onChange={(e) => setAi({ ...ai, key: e.target.value })} />
            </Field>
          </>
        )}
        <Err msg={a.error} />
        <div className="row">
          {data.isAdmin && (
            <button className="primary" disabled={a.busy} onClick={save}>
              Save
            </button>
          )}
          <button disabled={a.busy} onClick={() => a.run(async () => setTest(await api('POST', '/school/test-ai')))}>
            Test the AI
          </button>
        </div>
        {test && <p className={test.ok ? 'ok' : 'error'}>{test.reply}</p>}
      </div>
    </div>
  );
}

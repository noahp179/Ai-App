// The switches an administrator uses to turn parts of TeachAID on and off.
import { FEATURE_GROUPS, type FeatureId } from '../../features';
import { api, useLoad } from '../api';
import { Err, Loading, useAction } from '../ui';

export function FeatureSwitches({ off, busy, onChange }: { off: FeatureId[]; busy?: boolean; onChange: (off: FeatureId[]) => void }) {
  return (
    <div className="switch-groups">
      {FEATURE_GROUPS.map((g) => (
        <section key={g.title} className="card" aria-label={g.title}>
          <h3>{g.title}</h3>
          <ul className="switch-list">
            {g.items.map((f) => {
              const on = !off.includes(f.id);
              return (
                <li key={f.id}>
                  <label className="switch-row">
                    <span>
                      <strong>{f.label}</strong>
                      <span className="muted small block">{f.help}</span>
                    </span>
                    <span className="switch">
                      <span className="small muted" aria-hidden="true">
                        {on ? 'On' : 'Off'}
                      </span>
                      <input type="checkbox" role="switch" aria-label={f.label} checked={on} disabled={busy} onChange={() => onChange(on ? [...off, f.id] : off.filter((x) => x !== f.id))} />
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Manage school, Features. Each switch saves on its own. */
export function FeaturesTab() {
  const { data, setData, error } = useLoad<{ off: FeatureId[] }>('/school/features');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const save = (off: FeatureId[]) => {
    const before = data;
    setData({ off });
    void a.run(async () => {
      try {
        setData(await api<{ off: FeatureId[] }>('PUT', '/school/features', { off }));
      } catch (e) {
        setData(before);
        throw e;
      }
    });
  };
  return (
    <>
      <p className="muted intro">Turn off what your school doesn’t use. It disappears for everyone straight away. Nothing is deleted, so you can turn it back on any time.</p>
      <Err msg={a.error} />
      <FeatureSwitches off={data.off} busy={a.busy} onChange={save} />
    </>
  );
}

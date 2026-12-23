// Where the public demo keeps what has to outlive a restart: feedback and how often each feature is used.
// The free host wipes its disk, so these go to a small database elsewhere through two functions that both
// need the owner's code. Nothing a visitor types in the demo school is ever sent there.
export interface Feedback {
  at: string;
  role: string;
  page: string;
  rating: number | null;
  text: string;
  contact: string;
}
export interface DemoReport {
  counts: { day: string; name: string; n: number }[];
  feedback: Feedback[];
}

export class DemoStore {
  private counts = new Map<string, number>();
  private feedback: Feedback[] = [];
  private busy: Promise<void> | null = null;
  constructor(
    private readonly cfg: { url: string; key: string; code: string } | null,
    private readonly opts: { fetch?: typeof fetch; log?: (line: string) => void; now?: () => Date } = {},
  ) {}
  private day() {
    return (this.opts.now?.() ?? new Date()).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  }
  count(name: string, n = 1) {
    const k = `${this.day()}|${name}`;
    this.counts.set(k, (this.counts.get(k) ?? 0) + n);
  }
  add(f: Omit<Feedback, 'at'>) {
    // Kept in memory until it is saved, and capped so a flood can't fill it.
    if (this.feedback.length < 500) this.feedback.push({ at: (this.opts.now?.() ?? new Date()).toISOString(), ...f });
  }
  private async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const c = this.cfg!;
    const res = await (this.opts.fetch ?? fetch)(`${c.url.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: c.key, 'content-type': 'application/json' },
      body: JSON.stringify({ p_code: c.code, ...args }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`${fn} ${res.status}`);
    return (await res.json().catch(() => null)) as T;
  }
  private pending(): DemoReport {
    return {
      counts: [...this.counts].map(([k, n]) => ({ day: k.slice(0, 10), name: k.slice(11), n })),
      feedback: [...this.feedback],
    };
  }
  /** Saves what is waiting. Anything that can't be saved stays and is tried again next time. */
  flush(): Promise<void> {
    if (this.busy) return this.busy;
    const p = this.pending();
    if (!this.cfg || (!p.counts.length && !p.feedback.length)) return Promise.resolve();
    this.counts = new Map();
    this.feedback = [];
    this.busy = this.rpc('demo_log', { p_counts: p.counts, p_feedback: p.feedback })
      .then(() => {})
      .catch((e: Error) => {
        this.opts.log?.(`demo results not saved, will retry: ${e.message}`);
        for (const c of p.counts) this.counts.set(`${c.day}|${c.name}`, (this.counts.get(`${c.day}|${c.name}`) ?? 0) + c.n);
        this.feedback = [...p.feedback, ...this.feedback].slice(0, 500);
      })
      .finally(() => {
        this.busy = null;
      });
    return this.busy;
  }
  /** Everything so far. Without a database, only what this process has seen since it started. */
  async report(): Promise<DemoReport & { saved: boolean }> {
    if (!this.cfg) return { ...this.pending(), saved: false };
    await this.flush();
    const r = await this.rpc<DemoReport>('demo_report', {});
    return { counts: r?.counts ?? [], feedback: r?.feedback ?? [], saved: true };
  }
}

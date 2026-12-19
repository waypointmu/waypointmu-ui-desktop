// SPDX-License-Identifier: GPL-3.0-or-later
//
// A scripted gmpp host at the WIRE level: it answers the "gmpp.*" methods with the reply envelope (and
// emits "gmpp:progress" events) the way the Go side does, so the real client (createGmppBridge) runs over it
// in tests and the screens can be tried with no Go side. Nothing in it knows the client.
//
//   const host = new MockGmppHost();
//   host.on('gmpp.standing', (p, job) => { job.progress('fetch', 1, 3, '#12'); return { status: 'done', report }; });
//   const bridge = host.bridge();
//
// A handler returns the reply's data (for a long call: the whole {status,...} object) or throws
// {code, message}. A long call (fetch, sync, standing, upload.run, upload.verify, init) gets the host's
// "start" and "done" events for free; `job.cancelled` resolves when gmpp.cancel names its id.
import { createGmppBridge, type GmppBridge, type GmppCall, type GmppReply } from './gmppBridge';
import type { GmppProgress } from './gmppTypes';
import { scriptWorkbench, type MockWorkbench, type MockWorkbenchModel } from './mockWorkbench';

export const LONG_METHODS = ['gmpp.fetch', 'gmpp.sync', 'gmpp.standing', 'gmpp.upload.run', 'gmpp.upload.verify', 'gmpp.init', 'gmpp.suggestDefines', 'gmpp.match', 'gmpp.match.adopt', 'gmpp.recognise', 'gmpp.baseline.create'] as const;

export interface MockJob {
  id: string;
  method: string;
  /** a progress event in order: start and done are the host's */
  progress(phase: string, done: number, total: number, current?: string): void;
  /** resolves when gmpp.cancel is called with this job's id */
  cancelled: Promise<void>;
  isCancelled(): boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MockHandler = (params: any, job: MockJob) => unknown | Promise<unknown>;

export class MockGmppFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly path?: string,
  ) {
    super(message);
  }
}

/** The editor's cache (gmpp.cache.*) in memory. Give the same one to a second host to simulate the app being started again. */
export class MockCache {
  readonly entries = new Map<string, { at: number; payload: unknown }>();
  /** what gmpp.cache.fingerprint answers: change it to say the project's files changed */
  fingerprint = 'fp-1';
  /** gmpp.cache.get / put / clear / fingerprint all fail (a cache that cannot be used) */
  broken = false;
  static key(p: Record<string, unknown>): string {
    return [p.root, p.dir, p.kind, p.key].join('|');
  }
}

export class MockGmppHost {
  /** every call, in order */
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  /** every progress event, in the order emitted */
  readonly events: GmppProgress[] = [];
  private handlers = new Map<string, MockHandler>();
  private listeners = new Set<(p: GmppProgress) => void>();
  private running = new Map<string, () => void>();
  private clock = 1_700_000_000_000;

  /** Scripts a method. A later script replaces an earlier one. */
  on(method: string, h: MockHandler): this {
    this.handlers.set(method, h);
    return this;
  }

  /** Makes a method answer with this data every time. */
  reply(method: string, data: unknown): this {
    return this.on(method, () => data);
  }

  /**
   * The game connections the mock player has open (and which is in front), for gmpp.session.list and, for the one
   * in front, gmpp.session.current. Without a call the host has none.
   */
  sessions(list: { id: string; name: string; host?: string; port?: number; state?: string; account?: string; worldId?: string }[], front?: string): this {
    const all = list.map((s) => ({ state: 'connected', ...s }));
    const cur = all.find((s) => s.id === (front ?? all[0]?.id)) ?? null;
    this.on('gmpp.session.list', () => ({ sessions: all, current: cur?.id ?? null }));
    this.on('gmpp.session.current', () => ({ session: cur }));
    return this;
  }

  /** Scripts the gmpp.cache.* calls over a cache that outlives the host (so a second host over the same cache is a restart). */
  cache(c: MockCache = new MockCache()): MockCache {
    const gate = (): void => {
      if (c.broken) throw new MockGmppFailure('io', 'the cache cannot be used');
    };
    this.on('gmpp.cache.get', (p) => {
      gate();
      const e = c.entries.get(MockCache.key(p));
      return e ? { found: true, at: e.at, payload: structuredClone(e.payload) } : { found: false };
    });
    this.on('gmpp.cache.put', (p) => {
      gate();
      const at = (this.clock += 10);
      c.entries.set(MockCache.key(p), { at, payload: structuredClone(p.payload) });
      return { at };
    });
    this.on('gmpp.cache.clear', (p) => {
      gate();
      let n = 0;
      for (const k of [...c.entries.keys()]) {
        if (k.startsWith(`${p.root}|${p.dir}|`) && (!p.kind || k.split('|')[2] === p.kind)) {
          c.entries.delete(k);
          n++;
        }
      }
      return { removed: n };
    });
    this.on('gmpp.cache.fingerprint', () => {
      gate();
      return { fingerprint: c.fingerprint };
    });
    return c;
  }

  /** Makes a method fail with this code. */
  fail(method: string, code: string, message: string): this {
    return this.on(method, () => {
      throw new MockGmppFailure(code, message);
    });
  }

  callsOf(method: string): Record<string, unknown>[] {
    return this.calls.filter((c) => c.method === method).map((c) => c.params);
  }

  emit(p: Omit<GmppProgress, 'at'> & { at?: number }): void {
    const ev: GmppProgress = { ...p, at: p.at ?? (this.clock += 10) };
    this.events.push(ev);
    for (const l of [...this.listeners]) l(ev);
  }

  readonly subscribe = (cb: (p: GmppProgress) => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  readonly call: GmppCall = async (method, params): Promise<GmppReply<unknown>> => {
    const p = (params ?? {}) as Record<string, unknown>;
    this.calls.push({ method, params: p });
    try {
      if (method === 'gmpp.cancel') {
        const stop = this.running.get(String(p.id));
        stop?.();
        return { ok: true, data: { cancelled: !!stop } };
      }
      const h = this.handlers.get(method);
      if (!h) return { ok: false, error: { code: 'bad-request', message: `unknown method ${method}` } };
      const long = (LONG_METHODS as readonly string[]).includes(method);
      if (!long) {
        const d = await h(p, noJob(method));
        return { ok: true, data: d === undefined ? {} : d };
      }
      const id = String(p.id ?? `g${this.calls.length}`);
      if (this.running.has(id)) return { ok: false, error: { code: 'busy', message: `a call with the id ${id} is running` } };
      let stop!: () => void;
      let stopped = false;
      const cancelled = new Promise<void>((r) => (stop = () => ((stopped = true), r())));
      this.running.set(id, stop);
      const job: MockJob = {
        id,
        method,
        cancelled,
        isCancelled: () => stopped,
        progress: (phase, done, total, current) => this.emit({ id, method, phase, done, total, ...(current ? { current } : {}) }),
      };
      this.emit({ id, method, phase: 'start', done: 0, total: 0 });
      try {
        const data = (await h(p, job)) as Record<string, unknown> | undefined;
        const out = { id, status: 'done', ...(data ?? {}) };
        this.emit({ id, method, phase: 'done', done: 0, total: 0, status: String(out.status) });
        return { ok: true, data: out };
      } catch (e) {
        this.emit({ id, method, phase: 'done', done: 0, total: 0, status: e instanceof MockGmppFailure && e.code === 'cancelled' ? 'cancelled' : 'error' });
        throw e;
      } finally {
        this.running.delete(id);
      }
    } catch (e) {
      if (e instanceof MockGmppFailure) return { ok: false, error: { code: e.code, message: e.message, ...(e.path ? { path: e.path } : {}) } };
      const x = e as { code?: string; message?: string };
      return { ok: false, error: { code: x.code ?? 'gmpp', message: x.message ?? String(e) } };
    }
  };

  /** Scripts the workbench methods (gmpp.output, defines, includes, options.*, config.*, ...) over a model of a project. */
  workbench(model: MockWorkbenchModel): MockWorkbench {
    return scriptWorkbench(this, model);
  }

  bridge(): GmppBridge {
    return createGmppBridge(this.call, this.subscribe);
  }
}

const noJob = (method: string): MockJob => ({ id: '', method, progress: () => {}, cancelled: new Promise(() => {}), isCancelled: () => false });

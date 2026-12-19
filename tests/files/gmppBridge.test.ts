// The gmpp client over a scripted host at the wire level: what is sent, what comes back, how errors and
// partial results are typed, and that progress arrives in order.
import { describe, expect, it, vi } from 'vitest';
import { GmppError, createGmppBridge, errorOf, hasGmppBinding, needsDecision, probeGmpp, type GmppCall } from '../../src/files/gmppBridge';
import { MockGmppFailure, MockGmppHost } from '../../src/files/mockGmppHost';
import type { GmppProgress, GmppUploadRunResult } from '../../src/files/gmppTypes';
import { F, clone } from './gmppFixtures';

describe('the text calls', () => {
  it('send the params as an object with the wire names and return the typed result', async () => {
    const host = new MockGmppHost()
      .reply('gmpp.detect', F.detect)
      .reply('gmpp.detectFile', F.detectFile)
      .reply('gmpp.projectFor', F.projectFor)
      .reply('gmpp.open', F.open)
      .reply('gmpp.files', F.files)
      .reply('gmpp.updateFile', F.updateFile)
      .reply('gmpp.lint', F.lint);
    const b = host.bridge();
    expect((await b.detect('a.mush', '&A o=1')).kind).toBe('mush-softcode');
    expect((await b.detectFile('r', 'p/a.mush')).project?.found).toBe(true);
    expect((await b.projectFor('r', 'p/a.mush')).config?.objects).toEqual(['#10', '#11']);
    expect((await b.open('r', 'p')).files).toBe(F.open.files);
    expect(await b.files('r', 'p')).toEqual(F.files);
    expect((await b.updateFile('r', 'p', 'main.mush', 'x')).update.changed).toEqual(['main.mush']);
    expect((await b.lint('r', 'p', 'main.mush', { confidence: 'low' })).length).toBeGreaterThan(0);
    expect(host.calls.map((c) => [c.method, c.params])).toEqual([
      ['gmpp.detect', { name: 'a.mush', head: '&A o=1' }],
      ['gmpp.detectFile', { root: 'r', path: 'p/a.mush' }],
      ['gmpp.projectFor', { root: 'r', path: 'p/a.mush' }],
      ['gmpp.open', { root: 'r', dir: 'p' }],
      ['gmpp.files', { root: 'r', dir: 'p' }],
      ['gmpp.updateFile', { root: 'r', dir: 'p', name: 'main.mush', text: 'x' }],
      ['gmpp.lint', { root: 'r', dir: 'p', file: 'main.mush', confidence: 'low' }],
    ]);
  });

  it('send expand, collapse, canonical and format with their options and give nil lists back as empty ones', async () => {
    const host = new MockGmppHost()
      .on('gmpp.expand', () => ({ text: 'e', messages: null }))
      .on('gmpp.collapse', () => ({ text: 'c', messages: null }))
      .on('gmpp.canonical', () => ({ text: 'k', unsure: false, unsureLines: null, rules: null }))
      .on('gmpp.format', () => ({ text: 'f', changed: true, messages: null, cursorsAfter: null, mapOk: true, folds: null }));
    const b = host.bridge();
    expect(await b.expand('t', { indent: 4 })).toEqual({ text: 'e', messages: [] });
    expect(await b.collapse('t', { noNormalize: true })).toEqual({ text: 'c', messages: [] });
    expect(await b.canonical('t')).toMatchObject({ unsureLines: [], rules: [] });
    expect(await b.format('t', { cursors: [2] })).toMatchObject({ messages: [], cursorsAfter: [], folds: [] });
    expect(host.callsOf('gmpp.expand')[0]).toEqual({ text: 't', options: { indent: 4 } });
    expect(host.callsOf('gmpp.collapse')[0]).toEqual({ text: 't', options: { noNormalize: true } });
    expect(host.callsOf('gmpp.canonical')[0]).toEqual({ text: 't' });
  });

  it('keep fields the types do not know, and read null lists as empty', async () => {
    const host = new MockGmppHost().on('gmpp.updateFile', () => ({ ...F.updateFile, diagnostics: null, newField: 1 })).on('gmpp.files', () => null);
    const b = host.bridge();
    const u = await b.updateFile('r', 'p', 'f', 't');
    expect(u.diagnostics).toEqual([]);
    expect((u as unknown as { newField: number }).newField).toBe(1);
    expect(await b.files('r', 'p')).toEqual([]);
  });
});

describe('errors', () => {
  it('map the envelope to a typed error with its code and path', async () => {
    const host = new MockGmppHost().on('gmpp.open', () => {
      throw new MockGmppFailure('not-granted', 'the root is not granted', 'p');
    });
    const e = await host.bridge().open('r', 'p').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GmppError);
    expect(e).toMatchObject({ code: 'not-granted', message: 'the root is not granted', path: 'p' });
  });

  it.each([
    ['busy', 'busy'],
    ['cancelled', 'cancelled'],
    ['no-session', 'no-session'],
    ['connection-lost', 'connection-lost'],
    ['unsupported', 'unsupported'],
    ['read-only', 'read-only'],
    ['permission', 'permission'],
    ['gmpp', 'gmpp'],
    ['something-new', 'io'],
  ])('keeps the code %s as %s', async (code, want) => {
    const host = new MockGmppHost().fail('gmpp.fetch', code, 'no');
    await expect(host.bridge().fetch({ root: 'r', dir: 'p' })).rejects.toMatchObject({ code: want });
  });

  it('takes the host that does not know a method (bad-request) as unsupported', async () => {
    const e = await new MockGmppHost().bridge().sessionCurrent().catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'unsupported' });
    expect(errorOf({ code: 'bad-request', message: 'invalid json' }).code).toBe('bad-request');
    expect(errorOf(undefined).message).toMatch(/no reply/);
  });

  it('turns a transport that fails into io, and no binding into unsupported', async () => {
    const down: GmppCall = async () => ({ ok: false, error: { code: 'io', message: 'closed window' } });
    await expect(createGmppBridge(down, () => () => {}).sessionCurrent()).rejects.toMatchObject({ code: 'io' });
    expect(hasGmppBinding()).toBe(false);
    await expect(createGmppBridge().sessionCurrent()).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('the binding', () => {
  it('prefers GmppCall and falls back to DiskCall; params go as an object; progress comes from the runtime', async () => {
    const seen: string[] = [];
    const calls = { disk: vi.fn(async () => ({ ok: true, data: { session: null } })), gmpp: vi.fn(async () => ({ ok: true, data: { session: { id: 's', name: 'W', state: 'open' } } })) };
    const w = window as unknown as Record<string, unknown>;
    try {
      w.go = { main: { App: { DiskCall: calls.disk } } };
      expect(hasGmppBinding()).toBe(true);
      expect(await createGmppBridge().sessionCurrent()).toBeNull();
      expect(calls.disk).toHaveBeenCalledWith('gmpp.session.current', {});
      w.go = { main: { App: { DiskCall: calls.disk, GmppCall: calls.gmpp } } };
      expect((await createGmppBridge().sessionCurrent())?.name).toBe('W');
      let cb: ((...d: unknown[]) => void) | undefined;
      w.runtime = { EventsOn: (ev: string, f: (...d: unknown[]) => void) => (seen.push(ev), (cb = f), () => seen.push('off')) };
      const got: GmppProgress[] = [];
      const off = createGmppBridge().onProgress((p) => got.push(p));
      cb!({ id: 'j1', method: 'gmpp.fetch', phase: 'start', done: 0, total: 0, at: 1 });
      off();
      expect(seen).toEqual(['gmpp:progress', 'off']);
      expect(got).toHaveLength(1);
    } finally {
      delete w.go;
      delete w.runtime;
    }
  });
});

describe('long calls', () => {
  it('bring the id, return partial results as data with their status, and never throw for a status', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ status: 'connection-lost', error: 'dropped', report: { ...clone(F.standing), objects: null } }));
    const r = await host.bridge().standing({ root: 'r', dir: 'p', verifyWrites: true });
    expect(r).toMatchObject({ status: 'connection-lost', error: 'dropped' });
    expect(r.report?.objects).toEqual([]);
    const sent = host.callsOf('gmpp.standing')[0];
    expect(sent).toMatchObject({ root: 'r', dir: 'p', verifyWrites: true });
    expect(String(sent.id)).toMatch(/^j\d+$/);
  });

  it('reads an unknown status as an error', async () => {
    const host = new MockGmppHost().on('gmpp.sync', () => ({ status: 'weird' }));
    expect((await host.bridge().sync({ root: 'r', dir: 'p' })).status).toBe('error');
  });

  it('send a dry run unless apply is asked for, and never add fields the host did not define', async () => {
    const host = new MockGmppHost().on('gmpp.sync', () => ({ report: F.sync, applied: false }));
    const b = host.bridge();
    await b.sync({ root: 'r', dir: 'p' });
    await b.sync({ root: 'r', dir: 'p', apply: true, adoptAdded: true });
    const [a, c] = host.callsOf('gmpp.sync');
    expect('apply' in a).toBe(false);
    expect(c).toMatchObject({ apply: true, adoptAdded: true });
  });

  it('give each call its own id and let cancel name it', async () => {
    const host = new MockGmppHost().on('gmpp.fetch', async (_p, job) => {
      await job.cancelled;
      return { status: 'cancelled', fetch: { requested: ['#1', '#2'], fetched: ['#1'], complete: false, problems: null, captures: 1, commands: 2, waitedMs: 0, dumpBytes: 0 } };
    });
    const b = host.bridge();
    const id = b.newId();
    const call = b.fetch({ root: 'r', dir: 'p', id });
    await vi.waitFor(() => expect(host.events.some((e) => e.id === id && e.phase === 'start')).toBe(true));
    expect(await b.cancel(id)).toBe(true);
    const r = await call;
    expect(r.status).toBe('cancelled');
    expect(r.fetch?.problems).toEqual([]);
    expect(await b.cancel(id)).toBe(false);
    expect(new Set([b.newId(), b.newId(), b.newId()]).size).toBe(3);
  });

  it('give the same id to two running calls as busy', async () => {
    const host = new MockGmppHost().on('gmpp.fetch', async (_p, job) => (await job.cancelled, { status: 'cancelled' }));
    const b = host.bridge();
    const first = b.fetch({ root: 'r', dir: 'p', id: 'same' });
    await vi.waitFor(() => expect(host.events.length).toBe(1));
    await expect(b.fetch({ root: 'r', dir: 'p', id: 'same' })).rejects.toMatchObject({ code: 'busy' });
    await b.cancel('same');
    await first;
  });

  it('deliver progress events in the order the host emitted them, to every listener until it stops', async () => {
    const host = new MockGmppHost().on('gmpp.fetch', (_p, job) => {
      job.progress('connect', 0, 1, 'World');
      job.progress('connect', 1, 1, 'World');
      for (let i = 1; i <= 3; i++) job.progress('fetch', i, 3, `#${i}`);
      return { fetch: { requested: [], fetched: [], complete: true, problems: [], captures: 0, commands: 0, waitedMs: 0, dumpBytes: 0 } };
    });
    const b = host.bridge();
    const a: GmppProgress[] = [];
    const c: GmppProgress[] = [];
    const offA = b.onProgress((p) => a.push(p));
    const offC = b.onProgress((p) => c.push(p));
    await b.fetch({ root: 'r', dir: 'p' });
    offC();
    await b.fetch({ root: 'r', dir: 'p' });
    offA();
    expect(a.slice(0, 7).map((p) => `${p.phase}:${p.done}`)).toEqual(['start:0', 'connect:0', 'connect:1', 'fetch:1', 'fetch:2', 'fetch:3', 'done:0']);
    expect(a.slice(0, 7).map((p) => p.at)).toEqual([...a.slice(0, 7).map((p) => p.at)].sort((x, y) => x - y));
    expect(a.at(6)?.status).toBe('done');
    expect(c).toHaveLength(7);
    expect(a).toHaveLength(14);
  });
});

describe('what the upload run needs a decision about', () => {
  const stopped = (over: Partial<GmppUploadRunResult> = {}): GmppUploadRunResult => ({
    id: 'j1',
    status: 'error',
    error: 'api: a step that may have run is not idempotent: accept it to send it again',
    result: { ...clone(F.uploadResult), done: false, steps: [{ seq: 1, kind: 'send', status: 'done' }, { seq: 2, kind: 'once', status: 'ambiguous', message: 'the block began in an earlier run and has no mark' }] },
    ...over,
  });
  it('is the last ambiguous step of a run that stopped with that error', () => {
    expect(needsDecision(stopped())).toEqual([2]);
  });
  it('is nothing for a run that finished, an ordinary error, or no result', () => {
    expect(needsDecision(stopped({ status: 'done' }))).toEqual([]);
    expect(needsDecision(stopped({ error: 'api: the game answered with an error: Huh?' }))).toEqual([]);
    expect(needsDecision(stopped({ result: undefined }))).toEqual([]);
  });
});

describe('what the host can do', () => {
  it('is found by asking once: text, and live', async () => {
    const none = await probeGmpp(new MockGmppHost().bridge());
    expect(none).toEqual({ text: false, live: false });
    const text = await probeGmpp(new MockGmppHost().reply('gmpp.detect', F.detect).bridge());
    expect(text).toEqual({ text: true, live: false });
    const all = await probeGmpp(new MockGmppHost().reply('gmpp.detect', F.detect).reply('gmpp.session.current', { session: null }).bridge());
    expect(all).toEqual({ text: true, live: true });
  });
  it('reads the session, null when none is open', async () => {
    const host = new MockGmppHost().on('gmpp.session.current', () => ({ session: null }));
    expect(await host.bridge().sessionCurrent()).toBeNull();
    host.on('gmpp.session.current', () => ({ session: { id: 's', name: 'W', state: 'open', host: 'h', port: 1 } }));
    expect(await host.bridge().sessionCurrent()).toMatchObject({ name: 'W', port: 1 });
  });
});

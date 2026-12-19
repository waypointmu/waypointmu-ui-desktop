// The DiskBridge client against contract.go's wire format, and the mock against contract.go's rules.
import { describe, expect, it } from 'vitest';
import { createDiskBridge, DiskError, DISK_ERROR_CODES, type DiskCall, type DiskChange } from '../../src/files/diskBridge';
import { MockDiskBridge, mockDiskCall } from '../../src/files/mockDiskBridge';

describe('the real client', () => {
  it('sends the contract\'s method names and parameters, and unwraps the envelope', async () => {
    const sent: [string, unknown][] = [];
    const call: DiskCall = async (method, params) => {
      sent.push([method, params]);
      if (method === 'roots.pick') return { ok: true, data: { root: null } };
      if (method === 'roots.list') return { ok: true, data: null };
      if (method === 'list') return { ok: true, data: [{ name: 'a', path: 'a', kind: 'file', size: 1, modTime: 2, mode: 420 }] };
      return { ok: true, data: {} };
    };
    const b = createDiskBridge(call, () => () => {});
    expect(await b.rootsPick()).toBeNull();
    expect(await b.rootsList()).toEqual([]);
    expect((await b.list('r', '')).map((e) => e.name)).toEqual(['a']);
    await b.write({ root: 'r', path: 'a', content: 'x', encoding: 'utf8', expectModTime: 5, parents: true });
    await b.mkdir('r', 'd', true);
    await b.rename('r', 'a', 'b');
    await b.remove('r', 'd', true);
    await b.trash('r', 'b');
    await b.reveal('r', 'b');
    await b.watch('r');
    await b.unwatch('r');
    await b.rootsRemove('r');
    expect(sent.map((s) => s[0])).toEqual(['roots.pick', 'roots.list', 'list', 'write', 'mkdir', 'rename', 'remove', 'trash', 'reveal', 'watch', 'unwatch', 'roots.remove']);
    expect(sent[3][1]).toEqual({ root: 'r', path: 'a', content: 'x', encoding: 'utf8', expectModTime: 5, parents: true });
    expect(sent[5][1]).toEqual({ root: 'r', from: 'a', to: 'b' });
    expect(sent[6][1]).toEqual({ root: 'r', path: 'd', recursive: true });
  });

  it('turns every error code of the envelope into a DiskError with that code and path', async () => {
    for (const code of DISK_ERROR_CODES) {
      const b = createDiskBridge(async () => ({ ok: false, error: { code, message: `m ${code}`, path: '../x' } }), () => () => {});
      const e = await b.stat('r', '../x').catch((x: unknown) => x);
      expect(e).toBeInstanceOf(DiskError);
      expect(e).toMatchObject({ code, message: `m ${code}`, path: '../x' });
    }
  });

  it('answers unsupported when the host has no binding, instead of throwing a TypeError', async () => {
    const b = createDiskBridge();
    await expect(b.rootsList()).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('listens to disk:change through the subscribe it is given', () => {
    let push: (c: DiskChange) => void = () => {};
    const got: DiskChange[] = [];
    const b = createDiskBridge(async () => ({ ok: true, data: {} }), (cb) => ((push = cb), () => {}));
    b.onChange((c) => got.push(c));
    push({ root: 'r', changes: [{ path: 'a', op: 'modify' }] });
    expect(got).toEqual([{ root: 'r', changes: [{ path: 'a', op: 'modify' }] }]);
  });
});

describe('params on the wire', () => {
  const stub = (impl: (method: string, params: unknown) => unknown) => {
    const w = window as unknown as { go?: unknown };
    w.go = { main: { App: { DiskCall: async (m: string, p: unknown) => impl(m, p) } } };
    return () => void delete w.go;
  };
  it('sends the params as an object, as app_disk.go\'s json.RawMessage binding takes them', async () => {
    const seen: unknown[] = [];
    const off = stub((_m, p) => (seen.push(p), { ok: true, data: [] }));
    try {
      await createDiskBridge().list('home', 'x');
      expect(seen).toEqual([{ root: 'home', path: 'x' }]);
    } finally {
      off();
    }
  });
  it('can send a JSON string instead, for a binding that takes paramsJSON', async () => {
    const seen: unknown[] = [];
    const off = stub((_m, p) => (seen.push(p), { ok: true, data: [] }));
    try {
      await createDiskBridge(undefined, undefined, 'string').list('home', 'x');
      expect(seen).toEqual(['{"root":"home","path":"x"}']);
      // and the mock's wire form takes both
      const m = new MockDiskBridge({ roots: { r: { path: '/p', files: { a: 'x' } } } });
      const viaString = createDiskBridge(mockDiskCall(m), () => () => {}, 'string');
      expect((await viaString.list('r', '')).map((e) => e.name)).toEqual(['a']);
    } finally {
      off();
    }
  });
});

describe('the trash methods', () => {
  it('use the contract\'s names and shapes', async () => {
    const sent: [string, unknown][] = [];
    const b = createDiskBridge(async (m, p) => {
      sent.push([m, p]);
      if (m === 'trash') return { ok: true, data: { where: 'app', id: 't1' } };
      if (m === 'trash.empty') return { ok: true, data: { removed: 3 } };
      if (m === 'trash.list') return { ok: true, data: [{ id: 't1', name: 'a', originalRoot: 'home', originalPath: '/Users/me/a', deletedAt: 1, size: 2, kind: 'file' }] };
      if (m === 'trash.restore') return { ok: true, data: { name: 'a', path: 'a', kind: 'file', size: 2, modTime: 1, mode: 420 } };
      return { ok: true, data: {} };
    }, () => () => {});
    expect(await b.trash('home', 'a')).toEqual({ where: 'app', id: 't1' });
    expect((await b.trashList())[0].originalPath).toBe('/Users/me/a');
    await b.trashRestore('t1', { to: { root: 'home', path: 'b' }, rename: true });
    await b.trashPurge('t1');
    expect(await b.trashEmpty(30)).toBe(3);
    expect(sent.map((s) => s[0])).toEqual(['trash', 'trash.list', 'trash.restore', 'trash.purge', 'trash.empty']);
    expect(sent[2][1]).toEqual({ id: 't1', to: { root: 'home', path: 'b' }, rename: true });
    expect(sent[4][1]).toEqual({ olderThanDays: 30 });
  });
  it('a system trash on Windows answers with no id', async () => {
    const b = createDiskBridge(async () => ({ ok: true, data: { where: 'system' } }), () => () => {});
    expect(await b.trash('home', 'a')).toEqual({ where: 'system' });
  });
  it('caps carries the trash methods', async () => {
    const m = new MockDiskBridge({ policy: { mode: 'os', trash: 'system' } });
    expect((await m.caps()).trash).toEqual({ mode: 'system', effective: 'system', methods: [] });
    const a = new MockDiskBridge({ policy: { mode: 'os', trash: 'app' } });
    expect((await a.caps()).trash?.methods).toContain('trash.list');
  });
});

describe('the mock follows contract.go', () => {
  const make = () => new MockDiskBridge({ roots: { r: { path: '/Users/me/proj', files: { 'a.txt': 'hi', 'd/x.mush': 'think x' } } } });
  const code = async (p: Promise<unknown>): Promise<string> => (await p.then(() => 'ok', (e: DiskError) => e.code));

  it('refuses paths outside the root, unknown roots and NULs with the contract\'s codes', async () => {
    const b = make();
    expect(await code(b.read('r', '../etc/passwd'))).toBe('outside-root');
    expect(await code(b.read('r', '/etc/passwd'))).toBe('outside-root');
    expect(await code(b.read('r', 'a\u0000'))).toBe('invalid-path');
    expect(await code(b.read('nope', 'a.txt'))).toBe('not-granted');
    expect(await code(b.read('r', 'zzz'))).toBe('not-found');
    expect(await code(b.read('r', 'd'))).toBe('invalid-path');
    expect(await code(b.rename('r', 'a.txt', 'd'))).toBe('exists');
    expect(await code(b.remove('r', 'd'))).toBe('not-empty');
    expect(await code(b.remove('r', 'd', true))).toBe('ok');
  });

  it('writes atomically with expectModTime and parents, and reads binary as base64', async () => {
    const b = make();
    const st = await b.stat('r', 'a.txt');
    expect(await code(b.write({ root: 'r', path: 'a.txt', content: 'new', expectModTime: st.modTime + 1 }))).toBe('conflict');
    expect(await code(b.write({ root: 'r', path: 'a.txt', content: 'new', expectModTime: st.modTime }))).toBe('ok');
    expect(await code(b.write({ root: 'r', path: 'n/m/f.txt', content: 'x' }))).toBe('not-found');
    expect(await code(b.write({ root: 'r', path: 'n/m/f.txt', content: 'x', parents: true }))).toBe('ok');
    await b.write({ root: 'r', path: 'bin', content: btoa('\u00ff\u00fe'), encoding: 'base64' });
    expect((await b.read('r', 'bin')).encoding).toBe('base64');
    expect((await b.read('r', 'a.txt')).content).toBe('new');
  });

  it('grants a root only through roots.pick, and the wire form round-trips through the real client', async () => {
    const m = make();
    m.offer({ id: 'r2', name: 'other', path: '/Users/me/other' }, { 'o.txt': 'o' });
    const b = createDiskBridge(mockDiskCall(m), (cb) => m.onChange(cb));
    expect((await b.rootsList()).map((r) => r.id)).toEqual(['r']);
    expect((await b.rootsPick())?.id).toBe('r2');
    expect(await b.rootsPick()).toBeNull();
    expect((await b.read('r2', 'o.txt')).content).toBe('o');
    await expect(b.read('r', '../x')).rejects.toMatchObject({ code: 'outside-root' });
    const seen: DiskChange[] = [];
    b.onChange((c) => seen.push(c));
    await b.watch('r');
    m.externalWrite('r', 'a.txt', 'changed');
    expect(seen).toEqual([{ root: 'r', changes: [{ path: 'a.txt', op: 'modify' }] }]);
  });

  it('read only policy refuses every write', async () => {
    const b = new MockDiskBridge({ roots: { r: { path: '/p', files: { a: 'x' } } }, policy: { mode: 'os', readOnly: true } });
    expect(await code(b.write({ root: 'r', path: 'a', content: 'y' }))).toBe('read-only');
    expect(await code(b.mkdir('r', 'd'))).toBe('read-only');
    expect(await code(b.read('r', 'a'))).toBe('ok');
  });
});

// SPDX-License-Identifier: GPL-3.0-or-later
//
// An in-memory DiskBridge that follows contract.go's rules (root-relative paths, typed error codes,
// refuse-to-replace rename, atomic write with expectModTime, coalescible change events), for tests of
// the desktop File Manager and for running it with no Go side. It also logs every call.
import {
  DiskError,
  type DiskBridge,
  type DiskCaps,
  type DiskChange,
  type DiskEntry,
  type DiskErrorCode,
  type DiskPolicy,
  type DiskReadResult,
  type DiskTrashItem,
  type DiskTrashResult,
  type DiskRoot,
  type DiskWriteRequest,
} from './diskBridge';

interface Node {
  dir: boolean;
  data: Uint8Array;
  mod: number;
}

interface MockRoot extends DiskRoot {
  nodes: Map<string, Node>;
}

export interface MockOptions {
  /** folders already granted: id -> { absolute path, files (text) } */
  roots?: Record<string, { path: string; files?: Record<string, string> }>;
  policy?: DiskPolicy;
  capabilities?: string[];
  /** the largest file read or written, in bytes */
  maxBytes?: number;
}

const enc = new TextEncoder();
const fail = (code: DiskErrorCode, message: string, path?: string): never => {
  throw new DiskError({ code, message, path });
};
const utf8 = (b: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return null;
  }
};
const b64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const parentOf = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const baseOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

export class MockDiskBridge implements DiskBridge {
  /** every call, as "method path": the log tests read */
  readonly calls: string[] = [];
  private roots = new Map<string, MockRoot>();
  private offers: (DiskRoot & { files?: Record<string, string> })[] = [];
  private listeners = new Set<(c: DiskChange) => void>();
  private watching = new Set<string>();
  private clock = 1_700_000_000_000;
  policy: DiskPolicy | undefined;
  capabilities: string[];
  private maxBytes: number;

  constructor(o: MockOptions = {}) {
    this.policy = o.policy;
    this.capabilities = o.capabilities ?? ['diskFiles', 'projectFolder', 'revealFile'];
    this.maxBytes = o.maxBytes ?? 32 << 20;
    for (const [id, r] of Object.entries(o.roots ?? {})) this.grant({ id, name: baseOf(r.path), path: r.path }, r.files);
  }

  /** A folder roots.pick will grant next, in order. */
  offer(root: DiskRoot, files?: Record<string, string>): void {
    this.offers.push({ ...root, files });
  }

  private grant(r: DiskRoot, files: Record<string, string> = {}): DiskRoot {
    const root: MockRoot = { ...r, nodes: new Map() };
    for (const [p, text] of Object.entries(files)) {
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) root.nodes.set(parts.slice(0, i).join('/'), { dir: true, data: new Uint8Array(), mod: this.tick() });
      root.nodes.set(p, { dir: false, data: enc.encode(text), mod: this.tick() });
    }
    this.roots.set(r.id, root);
    return r;
  }
  private tick(): number {
    return (this.clock += 1000);
  }

  /** A change made behind the page's back, announced like the host's watcher would. */
  emit(c: DiskChange): void {
    for (const l of this.listeners) l(c);
  }
  /** Writes outside the bridge's own calls and announces it, if the root is watched. */
  externalWrite(root: string, path: string, text: string): void {
    const r = this.need(root);
    const existed = r.nodes.has(path);
    r.nodes.set(path, { dir: false, data: enc.encode(text), mod: this.tick() });
    if (this.watching.has(root)) this.emit({ root, changes: [{ path, op: existed ? 'modify' : 'create' }] });
  }

  // ---- helpers

  private need(id: string): MockRoot {
    if (!this.capabilities.includes('diskFiles')) fail('disabled', 'the diskFiles capability is off');
    return this.roots.get(id) ?? fail('not-granted', `${id} is not a granted folder`);
  }
  /** Normalises a page path to the root-relative form, or throws outside-root / invalid-path. */
  private norm(p: string): string {
    if (p.includes('\u0000')) fail('invalid-path', 'the path has a NUL', p);
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) fail('outside-root', 'the path is absolute', p);
    const out: string[] = [];
    for (const seg of p.split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') fail('outside-root', 'the path leaves the root', p);
      out.push(seg);
    }
    return out.join('/');
  }
  private entry(path: string, n: Node | undefined, r: MockRoot): DiskEntry {
    if (path === '') return { name: r.name, path: '', kind: 'dir', size: 0, modTime: this.clock, mode: 0o755 };
    if (!n) return fail('not-found', 'no such file or folder', path);
    return { name: baseOf(path), path, kind: n.dir ? 'dir' : 'file', size: n.dir ? 0 : n.data.length, modTime: n.mod, mode: n.dir ? 0o755 : 0o644 };
  }
  private writable(): void {
    if (this.policy?.readOnly) fail('read-only', 'this location is read only');
  }
  private log(m: string, p = ''): void {
    this.calls.push(p ? `${m} ${p}` : m);
  }
  private note(root: string, path: string, op: 'create' | 'modify' | 'remove'): void {
    if (this.watching.has(root)) this.emit({ root, changes: [{ path, op }] });
  }

  // ---- the contract

  /** where a trash goes: the app's own (listable) or the system's (not listed) */
  private get appTrash(): boolean {
    return this.policy?.trash === 'app' || this.trashEffective === 'app';
  }
  /** what 'auto' resolves to on this mock */
  trashEffective: 'system' | 'app' = 'system';
  async caps(): Promise<DiskCaps> {
    this.log('caps');
    const mode = this.policy?.trash ?? 'auto';
    const effective = this.appTrash ? 'app' : 'system';
    const methods = mode === 'system' ? [] : ['trash.list', 'trash.restore', 'trash.purge', 'trash.empty'];
    return { capabilities: [...this.capabilities], policy: this.policy, trash: { mode, effective, methods } };
  }
  async rootsList(): Promise<DiskRoot[]> {
    this.log('roots.list');
    return [...this.roots.values()].map(({ id, name, path }) => ({ id, name, path }));
  }
  async rootsPick(): Promise<DiskRoot | null> {
    this.log('roots.pick');
    const next = this.offers.shift();
    if (!next) return null;
    const { files, ...r } = next;
    return this.grant(r, files);
  }
  async rootsRemove(root: string): Promise<void> {
    this.log('roots.remove', root);
    this.roots.delete(root);
    this.watching.delete(root);
  }
  async list(root: string, path: string): Promise<DiskEntry[]> {
    this.log('list', path);
    const r = this.need(root);
    const dir = this.norm(path);
    if (dir && !r.nodes.get(dir)?.dir) return r.nodes.has(dir) ? fail('invalid-path', 'not a folder', path) : fail('not-found', 'no such folder', path);
    return [...r.nodes]
      .filter(([p]) => parentOf(p) === dir && p !== '')
      .map(([p, n]) => this.entry(p, n, r))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async stat(root: string, path: string): Promise<DiskEntry> {
    this.log('stat', path);
    const r = this.need(root);
    const p = this.norm(path);
    return this.entry(p, r.nodes.get(p), r);
  }
  async read(root: string, path: string): Promise<DiskReadResult> {
    this.log('read', path);
    const r = this.need(root);
    const p = this.norm(path);
    const n = r.nodes.get(p);
    if (!n) fail('not-found', 'no such file', path);
    if (n!.dir) fail('invalid-path', 'a folder, not a file', path);
    if (n!.data.length > this.maxBytes) fail('too-large', 'the file is too large', path);
    const text = utf8(n!.data);
    return { path: p, size: n!.data.length, modTime: n!.mod, encoding: text === null ? 'base64' : 'utf8', content: text ?? b64(n!.data) };
  }
  async write(req: DiskWriteRequest): Promise<DiskEntry> {
    this.log('write', req.path);
    this.writable();
    const r = this.need(req.root);
    const p = this.norm(req.path);
    if (p === '') fail('outside-root', 'the root itself cannot be written', req.path);
    const data = req.encoding === 'base64' ? unb64(req.content) : enc.encode(req.content);
    if (data.length > this.maxBytes) fail('too-large', 'the content is too large', req.path);
    const there = r.nodes.get(p);
    if (there?.dir) fail('invalid-path', 'a folder is there', req.path);
    if (req.expectModTime && there && there.mod !== req.expectModTime) fail('conflict', 'the file changed since it was read', req.path);
    const dir = parentOf(p);
    if (dir && !r.nodes.get(dir)?.dir) {
      if (!req.parents) fail('not-found', 'the folder is not there', req.path);
      this.makeDirs(r, dir);
    }
    r.nodes.set(p, { dir: false, data, mod: this.tick() });
    this.note(req.root, p, there ? 'modify' : 'create');
    return this.entry(p, r.nodes.get(p), r);
  }
  private makeDirs(r: MockRoot, dir: string): void {
    const parts = dir.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const q = parts.slice(0, i).join('/');
      const n = r.nodes.get(q);
      if (n && !n.dir) fail('exists', 'a file is in the way', q);
      if (!n) r.nodes.set(q, { dir: true, data: new Uint8Array(), mod: this.tick() });
    }
  }
  async mkdir(root: string, path: string, parents?: boolean): Promise<DiskEntry> {
    this.log('mkdir', path);
    this.writable();
    const r = this.need(root);
    const p = this.norm(path);
    if (p === '') fail('outside-root', 'the root itself', path);
    const there = r.nodes.get(p);
    if (there) return there.dir ? this.entry(p, there, r) : fail('exists', 'a file is there', path);
    const up = parentOf(p);
    if (up && !r.nodes.get(up)?.dir && !parents) fail('not-found', 'the parent folder is not there', path);
    this.makeDirs(r, p);
    this.note(root, p, 'create');
    return this.entry(p, r.nodes.get(p), r);
  }
  async rename(root: string, from: string, to: string): Promise<DiskEntry> {
    this.log('rename', `${from} -> ${to}`);
    this.writable();
    const r = this.need(root);
    const a = this.norm(from);
    const b = this.norm(to);
    if (a === '' || b === '') fail('outside-root', 'the root itself', a === '' ? from : to);
    if (!r.nodes.has(a)) fail('not-found', 'no such file or folder', from);
    if (r.nodes.has(b)) fail('exists', 'the name is taken', to);
    if (b.startsWith(a + '/')) fail('invalid-path', 'a folder cannot move into itself', to);
    const up = parentOf(b);
    if (up && !r.nodes.get(up)?.dir) fail('not-found', 'the folder is not there', to);
    for (const [p, n] of [...r.nodes]) {
      if (p !== a && !p.startsWith(a + '/')) continue;
      r.nodes.delete(p);
      r.nodes.set(b + p.slice(a.length), n);
    }
    this.note(root, a, 'remove');
    this.note(root, b, 'create');
    return this.entry(b, r.nodes.get(b), r);
  }
  async remove(root: string, path: string, recursive?: boolean): Promise<void> {
    this.log('remove', path);
    this.writable();
    const r = this.need(root);
    const p = this.norm(path);
    if (p === '') fail('outside-root', 'the root itself cannot be removed', path);
    const n = r.nodes.get(p);
    if (!n) fail('not-found', 'no such file or folder', path);
    const inside = [...r.nodes.keys()].filter((q) => q.startsWith(p + '/'));
    if (n!.dir && inside.length && !recursive) fail('not-empty', 'the folder is not empty', path);
    for (const q of [p, ...inside]) r.nodes.delete(q);
    this.note(root, p, 'remove');
  }
  /** Paths moved to the trash by trash(), for tests. */
  readonly trashed: string[] = [];
  async trash(root: string, path: string): Promise<DiskTrashResult> {
    this.log('trash', path);
    this.writable();
    const r = this.need(root);
    const p = this.norm(path);
    if (p === '') fail('outside-root', 'the root itself cannot be trashed', path);
    const n = r.nodes.get(p);
    if (!n) fail('not-found', 'no such file or folder', path);
    let id: string | undefined;
    if (this.appTrash) {
      if (this.bin.size >= this.binLimit) fail('trash-full', 'the trash is full', path);
      const nodes = [...r.nodes].filter(([q]) => q === p || q.startsWith(p + '/'));
      id = `t${++this.binSeq}`;
      this.bin.set(id, {
        item: { id, name: baseOf(p), originalRoot: root, originalPath: `${r.path.replace(/\/+$/, '')}/${p}`, deletedAt: this.tick(), size: n!.data.length, kind: n!.dir ? 'dir' : 'file' },
        nodes,
      });
    }
    await this.remove(root, path, true);
    this.trashed.push(path);
    return this.appTrash ? { where: 'app', id } : { where: 'system' };
  }
  private bin = new Map<string, { item: DiskTrashItem; nodes: [string, Node][] }>();
  private binSeq = 0;
  /** how many items the app trash takes before 'trash-full' */
  binLimit = 1000;
  /** An item whose record was lost, for tests: listed with orphan:true. */
  addOrphan(name: string, text: string): string {
    const id = `o${++this.binSeq}`;
    this.bin.set(id, {
      item: { id, name, originalRoot: '', originalPath: '', deletedAt: this.tick(), size: text.length, kind: 'file', orphan: true },
      nodes: [['', { dir: false, data: enc.encode(text), mod: this.tick() }]],
    });
    return id;
  }
  async trashList(): Promise<DiskTrashItem[]> {
    this.log('trash.list');
    return [...this.bin.values()].map((b) => b.item).filter((i) => !i.orphan || this.policy?.mode !== 'roots');
  }
  async trashRestore(id: string, opts: { to?: { root: string; path: string }; rename?: boolean } = {}): Promise<DiskEntry> {
    this.log('trash.restore', id);
    this.writable();
    const b = this.bin.get(id) ?? fail('not-found', 'not in the trash', id);
    const rootId = opts.to?.root ?? b.item.originalRoot;
    if (b.item.orphan && !opts.to) fail('bad-request', 'an orphan needs an explicit "to"', id);
    const r = this.need(rootId);
    const base = b.item.orphan ? '' : this.rel(r, b.item.originalPath);
    let to = opts.to ? this.norm(opts.to.path) : base;
    if (r.nodes.has(to)) {
      if (!opts.rename) fail('exists', 'the name is taken', to);
      const dot = to.lastIndexOf('.') > to.lastIndexOf('/') ? to.lastIndexOf('.') : to.length;
      to = `${to.slice(0, dot)} (restored)${to.slice(dot)}`;
    }
    if (parentOf(to)) this.makeDirs(r, parentOf(to));
    for (const [p, n] of b.nodes) r.nodes.set(to + p.slice(base.length), n);
    this.bin.delete(id);
    this.note(rootId, to, 'create');
    return this.entry(to, r.nodes.get(to), r);
  }
  private rel(r: MockRoot, abs: string): string {
    return abs.startsWith(r.path.replace(/\/+$/, '') + '/') ? abs.slice(r.path.replace(/\/+$/, '').length + 1) : abs;
  }
  async trashPurge(id: string): Promise<void> {
    this.log('trash.purge', id);
    if (!this.bin.delete(id)) fail('not-found', 'not in the trash', id);
  }
  async trashEmpty(olderThanDays?: number): Promise<number> {
    this.log('trash.empty');
    const cutoff = olderThanDays === undefined ? Infinity : this.clock - olderThanDays * 86_400_000;
    let removed = 0;
    for (const [id, b] of [...this.bin]) {
      if (b.item.deletedAt < cutoff) {
        this.bin.delete(id);
        removed++;
      }
    }
    return removed;
  }
  /** Paths revealed, for tests. */
  readonly revealed: string[] = [];
  async reveal(root: string, path: string): Promise<void> {
    this.log('reveal', path);
    const r = this.need(root);
    const p = this.norm(path);
    if (p && !r.nodes.has(p)) fail('not-found', 'no such file or folder', path);
    this.revealed.push(path);
  }
  async watch(root: string): Promise<void> {
    this.log('watch');
    this.need(root);
    this.watching.add(root);
  }
  async unwatch(root: string): Promise<void> {
    this.log('unwatch');
    this.watching.delete(root);
  }
  onChange(cb: (c: DiskChange) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }
}

/**
 * The wire form of a MockDiskBridge: what window.go.main.App.DiskCall would answer, envelope and all,
 * so that createDiskBridge(mockDiskCall(mock)) exercises the real client against the mock.
 */
export function mockDiskCall(m: MockDiskBridge): import('./diskBridge').DiskCall {
  return async (method, raw) => {
    // a binding that takes the params as a JSON string gets the same treatment as one that takes an object
    const p = (typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : (raw ?? {})) as Record<string, unknown>;
    const s = (k: string): string => String(p[k] ?? '');
    try {
      let data: unknown;
      switch (method) {
        case 'caps': data = await m.caps(); break;
        case 'roots.list': data = await m.rootsList(); break;
        case 'roots.pick': data = { root: await m.rootsPick() }; break;
        case 'roots.remove': data = await m.rootsRemove(s('root')) ?? {}; break;
        case 'list': data = await m.list(s('root'), s('path')); break;
        case 'stat': data = await m.stat(s('root'), s('path')); break;
        case 'read': data = await m.read(s('root'), s('path')); break;
        case 'write': data = await m.write(p as unknown as import('./diskBridge').DiskWriteRequest); break;
        case 'mkdir': data = await m.mkdir(s('root'), s('path'), p.parents === true); break;
        case 'rename': data = await m.rename(s('root'), s('from'), s('to')); break;
        case 'remove': data = (await m.remove(s('root'), s('path'), p.recursive === true)) ?? {}; break;
        case 'trash': data = await m.trash(s('root'), s('path')); break;
        case 'reveal': data = (await m.reveal(s('root'), s('path'))) ?? {}; break;
        case 'watch': data = (await m.watch(s('root'))) ?? {}; break;
        case 'unwatch': data = (await m.unwatch(s('root'))) ?? {}; break;
        case 'trash.list': data = await m.trashList(); break;
        case 'trash.restore': data = (await m.trashRestore(s('id'), { to: p.to as { root: string; path: string } | undefined, rename: p.rename === true })) ?? {}; break;
        case 'trash.purge': data = (await m.trashPurge(s('id'))) ?? {}; break;
        case 'trash.empty': data = { removed: await m.trashEmpty(p.olderThanDays as number | undefined) }; break;
        default: return { ok: false, error: { code: 'bad-request', message: `unknown method ${method}` } };
      }
      return { ok: true, data };
    } catch (e) {
      if (e instanceof DiskError) return { ok: false, error: { code: e.code, message: e.message, path: e.path } };
      return { ok: false, error: { code: 'io', message: e instanceof Error ? e.message : String(e) } };
    }
  };
}

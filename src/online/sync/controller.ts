/**
 * Cloud file sync on the desktop: the web client's engine (crypto, planner, sync) over the app's Go
 * methods (internal/app/app_sync.go). Only the chosen files move, nothing is ever deleted on either
 * side, and the app never writes a sync key (the website's sign-in page does, when there is none).
 * When it runs is service.ts.
 */
import { keyFromText, makeCipher, recordId, spareText, unlockKey, type Cipher } from './crypto';
import { planFile, type BaseFile, type LocalFile, type RemoteFile } from './planner';
import { refusal } from './passwords';
import { isStartup, syncable } from './scope';
import { chosen, type Rules } from './rules';
import { runSync, Stop, VersionConflict, type Home, type Remote, type Result, type Row } from './sync';

export interface LocalInfo {
  path: string;
  local: string;
  size: number;
  sha256: string;
  startup: boolean;
  tooLarge?: boolean;
}

export interface SyncBindings {
  SyncRead(): Promise<{ account: string; key: string; state: string; folder: string; places: Record<string, string>; files: LocalInfo[] }>;
  SyncStamp(): Promise<string>;
  SyncKeepKey(key: string): Promise<void>;
  SyncSaveState(state: string): Promise<void>;
  SyncFile(name: string): Promise<string>;
  SyncWrite(name: string, expect: string, data: string): Promise<boolean>;
  SyncCall(fn: string, args: object): Promise<unknown>;
  SyncPut(data: string): Promise<void>;
  SyncGet(hash: string): Promise<string>;
}

export function syncBindings(): SyncBindings | null {
  const app = (window as unknown as { go?: { main?: { App?: Partial<SyncBindings> } } }).go?.main?.App;
  return app?.SyncRead ? (app as SyncBindings) : null;
}

const b64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Wails rejects with the Go error's text. */
function failure(e: unknown): Error {
  const m = e instanceof Error ? e.message : String(e);
  if (/version conflict/i.test(m)) return new VersionConflict(m);
  if (/reached|space is full|quota|sign in/i.test(m)) return new Stop(m);
  return new Error(m);
}
const call = <T>(p: Promise<T>): Promise<T> => p.catch((e: unknown) => Promise.reject(failure(e)));

/** Rows that hold keys, not files. */
const KEY_ROWS = ['keywrap', 'gamekey', 'passkeys'];

async function allRows(app: SyncBindings): Promise<Row[]> {
  const rows = (await call(app.SyncCall('my_manifests', { since: 0 }))) as Row[];
  if (!Array.isArray(rows)) throw new Stop('The server gave an answer sync does not understand.');
  return rows.filter((r) => r && typeof r.path === 'string' && Number.isSafeInteger(r.version) && typeof r.meta === 'string');
}
const fileRows = async (app: SyncBindings): Promise<Row[]> => (await allRows(app)).filter((r) => !KEY_ROWS.includes(r.path));

const remoteFor = (app: SyncBindings): Remote => ({
  manifests: () => fileRows(app),
  missing: async (hashes) => (await call(app.SyncCall('chunks_missing', { hashes }))) as string[],
  put: (chunk) => call(app.SyncPut(b64(chunk))),
  get: async (hash) => unb64(await call(app.SyncGet(hash))),
  commit: async (pathId, expect, chunks, deleted, meta) => {
    await call(app.SyncCall('commit_version', { p_path: pathId, p_expect: expect, p_chunks: chunks, p_deleted: deleted, p_meta: meta }));
  },
});

const homeFor = (app: SyncBindings): Home => ({
  // read each time: a pass must see what the one before it wrote
  scan: async () => (await app.SyncRead()).files.map((f) => ({ path: f.path, size: f.size, sha256: f.sha256, problem: f.tooLarge ? 'too large' : undefined })),
  read: async (path) => unb64(await app.SyncFile(path)),
  swap: async (path, expect, data) => (data ? app.SyncWrite(path, expect, b64(data)) : false),
});

/** The account's key record: the newest wrapping of its file key, or null when it has none. */
async function keyRecord(app: SyncBindings): Promise<string | null> {
  const first = (await call(app.SyncCall('sync_key', {}))) as string | null;
  if (!first) return null;
  const wrap = (await allRows(app)).find((r) => r.path === 'keywrap');
  return wrap && !wrap.deleted && recordId(wrap.meta) === recordId(first) ? wrap.meta : first;
}

export interface Saved {
  keyId: string;
  /** what the player chose to sync (rules.ts) */
  rules: Rules;
  base: Map<string, BaseFile>;
  paused: boolean;
  /** conflict copies still to be looked at */
  conflicts: string[];
}

export function parseState(raw: string): Saved {
  const out: Saved = { keyId: '', rules: {}, base: new Map(), paused: false, conflicts: [] };
  try {
    const v = JSON.parse(raw) as { keyId?: unknown; rules?: Record<string, unknown>; selected?: unknown; base?: Record<string, unknown>; paused?: unknown; conflicts?: unknown };
    if (typeof v.keyId === 'string') out.keyId = v.keyId;
    // "selected" is what the first version of this kept
    if (Array.isArray(v.selected)) for (const p of v.selected.filter(syncable)) out.rules[p] = true;
    for (const [k, on] of Object.entries(v.rules ?? {})) if (typeof on === 'boolean') out.rules[k] = on;
    out.paused = v.paused === true;
    if (Array.isArray(v.conflicts)) out.conflicts = v.conflicts.filter(syncable);
    for (const [p, b] of Object.entries(v.base ?? {}))
      if (Array.isArray(b) && typeof b[0] === 'string' && Number.isSafeInteger(b[1])) out.base.set(p, { hash: b[0], version: b[1] as number, at: Number(b[2]) || 0 });
  } catch {
    /* nothing kept yet */
  }
  return out;
}

export const stateText = (s: Saved): string =>
  JSON.stringify({ keyId: s.keyId, rules: s.rules, paused: s.paused, conflicts: s.conflicts, base: Object.fromEntries([...s.base].map(([p, b]) => [p, [b.hash, b.version, b.at ?? 0]])) });

export interface FileRow {
  path: string;
  startup: boolean;
  selected: boolean;
  /** how a chosen file stands */
  state: 'synced' | 'pending' | 'blocked' | 'kept';
  why: string;
  /** the file is on this computer */
  local: boolean;
}

export type Opened =
  | { phase: 'signedout' | 'nocap' | 'nokey' }
  | { phase: 'locked'; account: string; record: string }
  | { phase: 'ready'; account: string; keyId: string; folder: string; places: Record<string, string>; cipher: Cipher; saved: Saved };

export async function open(app: SyncBindings): Promise<Opened> {
  const here = await app.SyncRead();
  if (!here.account) return { phase: 'signedout' };
  const profile = (await call(app.SyncCall('my_profile', {}))) as { capabilities?: string[] };
  if (!profile.capabilities?.includes('sync.use')) return { phase: 'nocap' };
  const record = await keyRecord(app);
  if (!record) return { phase: 'nokey' };
  const id = recordId(record);
  let kept: { id?: string; key?: string } = {};
  try {
    kept = JSON.parse(here.key || '{}') as typeof kept;
  } catch {
    /* as if none */
  }
  if (kept.id !== id || !kept.key) return { phase: 'locked', account: here.account, record };
  const cipher = await makeCipher((await keyFromText(kept.key)).key, here.account, id);
  const saved = parseState(here.state);
  // under another key, what was remembered is about a cloud copy that no longer exists
  if (saved.keyId !== id) {
    saved.keyId = id;
    saved.base.clear();
  }
  return { phase: 'ready', account: here.account, keyId: id, folder: here.folder, places: here.places, cipher, saved };
}

/** Every file here or in the cloud, and how it stands. */
export async function rowsOf(app: SyncBindings, cipher: Cipher, saved: Saved): Promise<FileRow[]> {
  const local = new Map((await app.SyncRead()).files.map((f) => [f.path, f]));
  const cloud = new Map<string, RemoteFile>();
  for (const row of await fileRows(app)) {
    const rec = await cipher.openRecord(row.meta, row.path, row.version);
    if (!rec || rec.deleted !== row.deleted || !syncable(rec.path)) continue;
    cloud.set(rec.path, rec.deleted ? { version: row.version, deleted: true } : { version: row.version, deleted: false, hash: rec.sha256 });
  }
  const paths = new Set([...local.keys(), ...[...cloud].filter(([, r]) => !r.deleted).map(([p]) => p)]);
  const out: FileRow[] = [];
  for (const path of [...paths].filter(syncable).sort()) {
    const f = local.get(path);
    const row: FileRow = { path, startup: isStartup(path), selected: chosen(saved.rules, path), state: 'synced', why: '', local: !!f };
    if (row.selected) {
      const here: LocalFile | undefined = f && !f.tooLarge ? { hash: f.sha256 } : undefined;
      const a = f?.tooLarge ? null : planFile(path, here, cloud.get(path), saved.base.get(path));
      if (f?.tooLarge) [row.state, row.why] = ['blocked', 'Over 16 MB, so it cannot sync'];
      else if (a?.kind === 'upload') {
        const why = refusal(unb64(await app.SyncFile(path)));
        [row.state, row.why] = why ? ['blocked', `This file ${why}`] : ['pending', 'Not uploaded yet'];
      } else if (a?.kind === 'download' || a?.kind === 'conflict') [row.state, row.why] = ['pending', 'Newer in the cloud'];
      else if (a?.kind === 'deleteRemote') [row.state, row.why] = ['kept', 'Deleted here; the cloud copy stays'];
      else if (a?.kind === 'deleteLocal') [row.state, row.why] = ['kept', 'Removed from the cloud; this copy stays'];
    }
    out.push(row);
  }
  return out;
}

/** Opens the account's file key with a password and keeps the key, not the password. */
export async function unlock(app: SyncBindings, password: string): Promise<void> {
  const o = await open(app);
  if (o.phase !== 'locked') return;
  const got = await unlockKey(o.record, password, o.account);
  await app.SyncKeepKey(JSON.stringify({ id: got.id, key: await spareText(got.spare) }));
}

/** One pass over the chosen files. `saved` is read while it runs, so a pause or a change of choice counts at once. */
export function syncPass(app: SyncBindings, cipher: Cipher, saved: Saved): Promise<Result> {
  return runSync({
    home: homeFor(app),
    remote: remoteFor(app),
    cipher,
    base: saved.base,
    save: () => app.SyncSaveState(stateText(saved)),
    include: (path) => !saved.paused && chosen(saved.rules, path),
    refuse: (_path, data) => refusal(data),
  });
}

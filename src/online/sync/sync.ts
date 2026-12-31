// Copied from the web client (webui/src/platform/sync/sync.ts). The two write one cloud: change them together.
/**
 * One sync: scan the home folder, read the cloud's records, plan, and carry the plan out. The home
 * folder and the server come in as interfaces (home.ts, remote.ts), so this runs in unit tests too.
 */
import { type Cipher, type FileRecord, sha256 } from './crypto';
import { type Action, type BaseFile, type LocalFile, type RemoteFile, conflictName, needsConfirmation, plan } from './planner';
import { APP_FILES, syncable } from './scope';

export const CHUNK = 256 * 1024;
export const MAX_FILE = 16 * 1024 * 1024;

export interface Home {
  scan(appFiles: string[]): Promise<{ path: string; size: number; sha256?: string; problem?: string; pristine?: boolean }[]>;
  read(path: string): Promise<Uint8Array>;
  /**
   * Replaces the file with data (null: removes it) only if its content still hashes to expect
   * ("" : only if there is no file). False, with nothing changed, otherwise.
   */
  swap(path: string, expect: string, data: Uint8Array | null): Promise<boolean>;
}

export interface Row {
  path: string;
  version: number;
  chunks: string[];
  meta: string;
  deleted: boolean;
}

export interface Remote {
  manifests(): Promise<Row[]>;
  missing(hashes: string[]): Promise<string[]>;
  put(chunk: Uint8Array): Promise<void>;
  get(hash: string): Promise<Uint8Array>;
  /** Throws VersionConflict when the cloud is not at `expect`. */
  commit(pathId: string, expect: number, chunks: string[], deleted: boolean, meta: string): Promise<void>;
}

export class VersionConflict extends Error {}
/** An error that ends the whole sync (signed out, no space, no network), not just one file. */
export class Stop extends Error {}

export interface Result {
  uploaded: number;
  downloaded: number;
  deleted: number;
  /** conflict copies made: the names they were kept under */
  conflicts: string[];
  /** files left alone, with why */
  problems: string[];
  /** deletions waiting for the player's yes */
  held: string[];
  /** paths written or removed here */
  changedHere: string[];
}

export interface Options {
  home: Home;
  remote: Remote;
  cipher: Cipher;
  /** What both sides had last time, by path. Changed in place as files finish. */
  base: Map<string, BaseFile>;
  /** Called after base changed, to keep it. */
  save(): Promise<void>;
  /** The player deleted these, or said yes to deleting them from the cloud. */
  allowDelete?: ReadonlySet<string>;
  now?: () => Date;
  /** True while this file must not be changed here (a map its open world holds in memory). It waits. */
  busy?(path: string): boolean;
  /**
   * The desktop's choice of files. Only these move, and nothing is ever deleted on either side:
   * a file that is not chosen, or is gone from one side, is simply left.
   */
  include(path: string): boolean;
  /** Why this content must not leave this computer, or null. */
  refuse?(path: string, data: Uint8Array): string | null;
}

const PASSES = 4;

export async function runSync(o: Options): Promise<Result> {
  const res: Result = { uploaded: 0, downloaded: 0, deleted: 0, conflicts: [], problems: [], held: [], changedHere: [] };
  // A pass can leave work for the next one: a conflict copy to upload, or a file that changed
  // under it here or in the cloud.
  for (let pass = 0; pass < PASSES; pass++) {
    res.problems = [];
    res.held = [];
    if (!(await onePass(o, res))) return res;
  }
  res.problems.push('Some files kept changing. They will sync next time.');
  return res;
}

/** Returns true when another pass is wanted. */
async function onePass(o: Options, res: Result): Promise<boolean> {
  const { home, remote, cipher, base } = o;
  const local = new Map<string, LocalFile>();
  const blocked = new Set<string>();
  for (const f of await home.scan(APP_FILES)) {
    if (!syncable(f.path)) {
      res.problems.push(`${f.path}: this name cannot be synced`);
    } else if (f.problem || !f.sha256) {
      blocked.add(f.path);
      res.problems.push(`${f.path}: ${f.problem === 'too large' ? 'over 16 MB, not synced' : 'could not be read'}`);
    } else {
      local.set(f.path, { hash: f.sha256, pristine: f.pristine });
    }
  }

  const rows = await remote.manifests();
  const cloud = new Map<string, RemoteFile>();
  const records = new Map<string, { row: Row; rec: FileRecord }>();
  const bad = new Set<string>();
  for (const row of rows) {
    const rec = await cipher.openRecord(row.meta, row.path, row.version);
    if (!rec || rec.deleted !== row.deleted || !syncable(rec.path) || (!rec.deleted && !shapeOk(rec.size, row.chunks))) {
      bad.add(row.path);
      continue;
    }
    records.set(rec.path, { row, rec });
    cloud.set(rec.path, rec.deleted ? { version: row.version, deleted: true } : { version: row.version, deleted: false, hash: rec.sha256 });
  }
  if (bad.size) {
    // Whatever such a record is about is left alone on both sides.
    let named = 0;
    for (const p of new Set([...local.keys(), ...base.keys()])) {
      if (bad.has(await cipher.pathId(p))) {
        blocked.add(p);
        named++;
        res.problems.push(`${p}: its cloud copy failed a safety check, left alone`);
      }
    }
    if (bad.size > named) res.problems.push(`${bad.size - named} cloud ${bad.size - named === 1 ? 'entry' : 'entries'} failed a safety check and ${bad.size - named === 1 ? 'was' : 'were'} skipped`);
  }

  // one file's plan depends on that file alone, so leaving some out changes nothing for the others
  let actions = plan(local, cloud, base, blocked).filter((a) => o.include(a.path) && a.kind !== 'deleteRemote' && a.kind !== 'deleteLocal');
  // A file that is gone from one name while the same content is new under another was renamed,
  // and a deletion the player made themselves is no surprise. Only the rest can look like lost storage.
  const appearing = new Set<string>();
  for (const a of actions) if (a.kind === 'upload' && !base.has(a.path)) appearing.add(local.get(a.path)!.hash);
  const unexplained: Action[] = actions.filter((a) => a.kind === 'deleteRemote' && !o.allowDelete?.has(a.path) && !appearing.has(base.get(a.path)?.hash ?? ''));
  if (needsConfirmation(unexplained.length, base.size)) {
    res.held = unexplained.map((a) => a.path);
    actions = actions.filter((a) => !unexplained.includes(a));
  }
  if (o.busy) actions = actions.filter((a) => !((a.kind === 'download' || a.kind === 'conflict' || a.kind === 'deleteLocal') && o.busy!(a.path)));
  // new names first and old names last: a rename never leaves a moment with neither, and its
  // content is still there to be copied instead of fetched
  const last = (a: Action) => Number(a.kind === 'deleteRemote' || a.kind === 'deleteLocal');
  actions.sort((a, b) => last(a) - last(b));
  const moving = new Map<string, string>();
  for (const a of actions) if (a.kind === 'deleteLocal') moving.set(a.local, a.path);

  let again = false;
  for (const a of actions) {
    try {
      again = (await perform(o, res, a, local, records, moving)) || again;
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (e instanceof VersionConflict) again = true;
      else res.problems.push(`${a.path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return again;
}

function shapeOk(size: number, chunks: unknown): boolean {
  return size <= MAX_FILE && Array.isArray(chunks) && chunks.length === Math.ceil(size / CHUNK) && chunks.every((h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h));
}

async function download(o: Options, row: Row, size: number, hash: string): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let at = 0;
  for (const h of row.chunks) {
    const sealed = await o.remote.get(h);
    let plain: Uint8Array;
    try {
      plain = await o.cipher.openChunk(sealed);
    } catch {
      throw new Error('its cloud copy failed a safety check, left alone');
    }
    if (at + plain.length > size) throw new Error('its cloud copy failed a safety check, left alone');
    out.set(plain, at);
    at += plain.length;
  }
  // nothing is written here until the whole file has arrived and is what its record says
  if (at !== size || (await sha256(out)) !== hash) throw new Error('its cloud copy failed a safety check, left alone');
  return out;
}

async function upload(o: Options, path: string, expect: number): Promise<BaseFile> {
  const data = await o.home.read(path);
  const why = o.refuse?.(path, data);
  if (why) throw new Error(why);
  const hash = await sha256(data);
  const sealed: Uint8Array[] = [];
  const names: string[] = [];
  for (let at = 0; at < data.length; at += CHUNK) {
    const c = await o.cipher.sealChunk(data.subarray(at, at + CHUNK));
    sealed.push(c);
    names.push(await sha256(c));
  }
  if (names.length) {
    const missing = new Set(await o.remote.missing(names));
    for (let i = 0; i < names.length; i++) {
      if (missing.delete(names[i])) await o.remote.put(sealed[i]);
    }
  }
  const meta = await o.cipher.sealRecord({ path, deleted: false, size: data.length, sha256: hash, at: Date.now() }, expect + 1);
  await o.remote.commit(await o.cipher.pathId(path), expect, names, false, meta);
  return { hash, version: expect + 1, at: Date.now() };
}

/** Puts `data` next to `path` under a name nothing has yet. Returns the name. */
async function keepCopy(o: Options, path: string, data: Uint8Array): Promise<string> {
  const hash = await sha256(data);
  const now = o.now?.() ?? new Date();
  for (let n = 1; n <= 100; n++) {
    const name = conflictName(path, now, n);
    if (await o.home.swap(name, '', data)) return name;
    // an interrupted earlier try may have made this very copy already
    const there = await o.home.read(name).catch(() => null);
    if (there && (await sha256(there)) === hash) return name;
  }
  throw new Error('no free name for a conflict copy');
}

/** The content of a file that is about to be removed here under another name (a rename made elsewhere), if it is still that. */
async function renamedFrom(o: Options, moving: Map<string, string>, hash: string): Promise<Uint8Array | null> {
  const from = moving.get(hash);
  if (from === undefined) return null;
  const data = await o.home.read(from).catch(() => null);
  return data && (await sha256(data)) === hash ? data : null;
}

async function perform(o: Options, res: Result, a: Action, local: Map<string, LocalFile>, records: Map<string, { row: Row; rec: FileRecord }>, moving: Map<string, string>): Promise<boolean> {
  switch (a.kind) {
    case 'record':
      o.base.set(a.path, { ...a.base, at: Date.now() });
      break;
    case 'forget':
      o.base.delete(a.path);
      break;
    case 'upload':
      o.base.set(a.path, await upload(o, a.path, a.expect));
      res.uploaded++;
      break;
    case 'deleteRemote': {
      const meta = await o.cipher.sealRecord({ path: a.path, deleted: true, at: Date.now() }, a.expect + 1);
      await o.remote.commit(await o.cipher.pathId(a.path), a.expect, [], true, meta);
      o.base.delete(a.path);
      res.deleted++;
      break;
    }
    case 'deleteLocal':
      if (!(await o.home.swap(a.path, a.local, null))) return true;
      o.base.delete(a.path);
      res.deleted++;
      res.changedHere.push(a.path);
      break;
    case 'download':
    case 'conflict': {
      const { row, rec } = records.get(a.path)!;
      if (rec.deleted) return true;
      const data = (await renamedFrom(o, moving, rec.sha256)) ?? (await download(o, row, rec.size, rec.sha256));
      if (a.kind === 'conflict') {
        const mine = await o.home.read(a.path);
        if ((await sha256(mine)) !== a.local) return true;
        const name = await keepCopy(o, a.path, mine);
        res.conflicts.push(name);
        res.changedHere.push(name);
      }
      if (!(await o.home.swap(a.path, a.local ?? '', data))) {
        // something else is in the way (a folder of that name), or the file changed just now
        if (a.local === null && !local.has(a.path)) throw new Error('something here has the same name');
        return true;
      }
      o.base.set(a.path, { hash: rec.sha256, version: row.version, at: Date.now() });
      res.downloaded++;
      res.changedHere.push(a.path);
      await o.save();
      return a.kind === 'conflict'; // the copy is a new file to upload
    }
  }
  await o.save();
  return false;
}

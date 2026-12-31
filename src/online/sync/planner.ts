// Copied from the web client (webui/src/platform/sync/planner.ts). The two write one cloud: change them together.
/**
 * Decides what a sync pass does, from three views of each file: what is here now (local), what the
 * cloud has (remote), and what both had the last time this browser synced it (base). It reads and
 * writes nothing.
 */

export interface LocalFile {
  hash: string;
  /** a starter file that still holds what the client put there */
  pristine?: boolean;
}

export type RemoteFile = { version: number; deleted: true } | { version: number; deleted: false; hash: string };

export interface BaseFile {
  hash: string;
  version: number;
  /** when this browser last sent, received or checked it; the planner does not look */
  at?: number;
}

export type Action =
  /** send the local file; the commit expects the cloud at `expect` */
  | { kind: 'upload'; path: string; expect: number }
  /** write the cloud's file here, only if the local file is still `local` (null: not there) */
  | { kind: 'download'; path: string; local: string | null }
  /** both changed: the local file is kept as a conflict copy, then the cloud's takes its place */
  | { kind: 'conflict'; path: string; local: string }
  /** commit a deletion; the commit expects the cloud at `expect` */
  | { kind: 'deleteRemote'; path: string; expect: number }
  /** remove the local file, only if it is still `local` */
  | { kind: 'deleteLocal'; path: string; local: string }
  /** both sides already agree: remember that */
  | { kind: 'record'; path: string; base: BaseFile }
  /** neither side has the file any more */
  | { kind: 'forget'; path: string };

export function planFile(path: string, local: LocalFile | undefined, remote: RemoteFile | undefined, base: BaseFile | undefined): Action | null {
  // A cloud version lower than one we have seen is not the history we know (rolled back, or
  // recreated after its tombstone was collected). What we remember proves nothing then.
  if (base && remote && remote.version < base.version) base = undefined;

  if (!remote) {
    // never there, or its row is gone without a tombstone: absence is not a deletion
    if (local) return { kind: 'upload', path, expect: 0 };
    return base ? { kind: 'forget', path } : null;
  }
  if (remote.deleted) {
    if (!local) return base ? { kind: 'forget', path } : null;
    if (base && local.hash === base.hash) return { kind: 'deleteLocal', path, local: local.hash };
    if (!base && local.pristine) return null; // a deleted starter file does not come back by itself
    return { kind: 'upload', path, expect: remote.version }; // an edit beats a deletion
  }
  if (!local) {
    // deleted here, unless the cloud's has changed since: an edit beats a deletion
    if (base && remote.hash === base.hash) return { kind: 'deleteRemote', path, expect: remote.version };
    return { kind: 'download', path, local: null };
  }
  if (local.hash === remote.hash) {
    if (base && base.hash === remote.hash && base.version === remote.version) return null;
    return { kind: 'record', path, base: { hash: remote.hash, version: remote.version } };
  }
  if (base && local.hash === base.hash) return { kind: 'download', path, local: local.hash };
  if (base && remote.hash === base.hash) return { kind: 'upload', path, expect: remote.version };
  if (!base && local.pristine) return { kind: 'download', path, local: local.hash };
  return { kind: 'conflict', path, local: local.hash };
}

export function plan(local: Map<string, LocalFile>, remote: Map<string, RemoteFile>, base: Map<string, BaseFile>, blocked: ReadonlySet<string> = new Set()): Action[] {
  const paths = new Set([...local.keys(), ...remote.keys(), ...base.keys()]);
  const out: Action[] = [];
  for (const p of [...paths].sort()) {
    if (blocked.has(p)) continue;
    const a = planFile(p, local.get(p), remote.get(p), base.get(p));
    if (a) out.push(a);
  }
  return out;
}

/**
 * So many files gone at once looks more like a broken or emptied browser than like tidying up:
 * the player is asked before the cloud copies go.
 */
export function needsConfirmation(deletions: number, known: number): boolean {
  if (deletions === 0) return false;
  if (deletions >= 2 && deletions >= known) return true;
  return deletions >= 3 && deletions * 2 >= known;
}

/** "notes.txt" -> "notes (conflict 2026-12-16 1530).txt"; n > 1 adds a number. */
export function conflictName(path: string, now: Date, n: number): string {
  const slash = path.lastIndexOf('/') + 1;
  const dir = path.slice(0, slash);
  let name = path.slice(slash);
  // the client's own folder syncs named files only, so a copy from there lands in home
  const outDir = dir.toLowerCase().startsWith('.wpmu/') ? '' : dir;
  const two = (x: number) => String(x).padStart(2, '0');
  const tag = ` (conflict ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}${n > 1 ? ` ${n}` : ''})`;
  const dot = name.lastIndexOf('.');
  let ext = dot > 0 ? name.slice(dot) : '';
  let stem = dot > 0 ? name.slice(0, dot) : name;
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  if (bytes(ext) > 40) [stem, ext] = [name, ''];
  while (stem.length > 1 && bytes(stem + tag + ext) > 255) stem = Array.from(stem).slice(0, -1).join('');
  name = stem + tag + ext;
  return outDir + name;
}

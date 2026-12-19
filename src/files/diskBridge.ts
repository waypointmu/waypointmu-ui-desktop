// SPDX-License-Identifier: GPL-3.0-or-later
//
// DiskBridge: what the desktop File Manager asks of the host (the Go side), and the one place the page
// talks to it. It mirrors, one to one, waypointmu-client/internal/diskbridge/contract.go (branch
// files-diskbridge). Nothing else in the page may call the binding: the panel reaches files through
// DiskBackend (diskBackend.ts), which uses only this interface.
//
// # The JSON contract
//
// The page makes every call through ONE binding, window.go.main.App.DiskCall(method, params). `params`
// is a JSON object (Wails encodes it; it arrives in Go as json.RawMessage). The binding never throws:
// it returns a reply envelope
//
//   { "ok": true,  "data": <result> }
//   { "ok": false, "error": { "code": "outside-root", "message": "...", "path": "../x" } }
//
// Paths are ROOT-RELATIVE with "/" ("" and "." are the root itself). A root is named by its id, never
// by its absolute path, and the only way a root is granted is roots.pick (the native folder panel).
// No call takes an absolute path from the page.
//
//   method        params                                              data
//   caps          {}                                                  { capabilities: string[], policy?: DiskPolicy, home?: string }
//   roots.list    {}                                                  DiskRoot[]
//   roots.pick    {}                                                  { root: DiskRoot | null }   (cancelled: null)
//   roots.remove  { root }                                            {}   forgets the grant; files stay on disk
//   list          { root, path }                                      DiskEntry[]   sorted by name
//   stat          { root, path }                                      DiskEntry
//   read          { root, path }                                      DiskReadResult   (too-large above the cap)
//   write         { root, path, content, encoding?, expectModTime?, parents? }   DiskEntry   atomic
//   mkdir         { root, path, parents? }                            DiskEntry
//   rename        { root, from, to }                                  DiskEntry   inside one root; never replaces (exists)
//   remove        { root, path, recursive? }                          {}   permanent
//   trash         { root, path }                                      {}   to the OS Trash (macOS); else unsupported
//   reveal        { root, path }                                      {}   shows it in Finder / Explorer
//   watch         { root }                                            {}   starts "disk:change" events for the root
//   unwatch       { root }                                            {}
//   trash.list    {}                                                  TrashItem[]   the virtual trash (ANNOUNCED, not in contract.go yet)
//   trash.restore { id, to?, rename? }                                {}   rename: restore under a new name when the original is taken
//   trash.purge   { id }                                              {}
//   trash.empty   { olderThanDays? }                                  {}
//
// Changes arrive as the Wails event "disk:change" with a DiskChange payload, coalesced: one per quiet
// moment, a bounded number of paths, then `overflow` (list the root again).
//
// Mirrors contract.go as of d3f98ee (Policy in caps; roots "home" and "fs" in os mode). Open points with
// the Go side: caps has no `home` (this client reads it when it appears; "~" is otherwise the root); the
// trash.* methods, Policy.trash ('auto'|'system'|'app') and the code 'trash-full' are announced but not in
// contract.go yet, so their wire names here are the announced ones; the capability that says the virtual
// trash is available is read as 'trashBin' or Policy.trash === 'app'.

export type DiskErrorCode =
  | 'not-granted'
  | 'outside-root'
  | 'invalid-path'
  | 'not-found'
  | 'exists'
  | 'not-empty'
  | 'too-large'
  | 'conflict'
  | 'unsupported'
  | 'disabled'
  | 'bad-request'
  | 'permission' // the OS refused (contract.go d3f98ee)
  | 'read-only' // the policy forbids changes
  | 'denied' // the policy denies the path
  | 'trash-full' // the virtual trash has no room (announced; not in contract.go yet)
  | 'gmpp'
  | 'panic'
  | 'io';

export const DISK_ERROR_CODES: readonly DiskErrorCode[] = [
  'not-granted', 'outside-root', 'invalid-path', 'not-found', 'exists', 'not-empty', 'too-large',
  'conflict', 'unsupported', 'disabled', 'bad-request', 'permission', 'read-only', 'denied', 'trash-full', 'gmpp', 'panic', 'io',
];

export interface DiskErrorInfo {
  code: DiskErrorCode;
  message: string;
  /** the page's path, as it sent it */
  path?: string;
}

/** What a failed call throws. */
export class DiskError extends Error implements DiskErrorInfo {
  readonly code: DiskErrorCode;
  readonly path?: string;
  constructor(info: DiskErrorInfo) {
    super(info.message);
    this.name = 'DiskError';
    this.code = info.code;
    this.path = info.path;
  }
}

export type DiskReply<T> = { ok: true; data: T } | { ok: false; error: DiskErrorInfo };

/** A folder the player granted. */
export interface DiskRoot {
  id: string;
  /** the folder's own name, for display */
  name: string;
  /** absolute, cleaned; for display only: calls never take it */
  path: string;
}

export type DiskKind = 'file' | 'dir' | 'link' | 'other';

export interface DiskEntry {
  name: string;
  /** root-relative, "/" separated; "" is the root */
  path: string;
  /** 'link': a symbolic link that cannot be followed inside the root; 'other': a device, socket or fifo (never read or written) */
  kind: DiskKind;
  size: number;
  /** Unix milliseconds */
  modTime: number;
  /** permission bits */
  mode: number;
  /** the name is a symbolic link (kind is what it leads to inside the root) */
  link?: boolean;
}

export interface DiskReadResult {
  path: string;
  size: number;
  modTime: number;
  /** "utf8" when the bytes are valid UTF-8, else "base64" */
  encoding: 'utf8' | 'base64';
  content: string;
}

export interface DiskWriteRequest {
  root: string;
  path: string;
  content: string;
  /** default "utf8" */
  encoding?: 'utf8' | 'base64';
  /** fails with 'conflict' if the file has another modification time (Unix ms); 0 or absent: no check */
  expectModTime?: number;
  /** create the missing folders first */
  parents?: boolean;
}

export type DiskOp = 'create' | 'modify' | 'remove';

/** One item of the app's virtual trash (announced shape). */
export interface DiskTrashItem {
  id: string;
  name: string;
  /** root-relative path it was deleted from ("" when unknown) */
  from: string;
  root?: string;
  /** Unix milliseconds */
  deletedAt: number;
  size: number;
  dir?: boolean;
}

export interface DiskChange {
  root: string;
  /** who made the change (the host's watcher reports it) */
  who?: string;
  changes?: { path: string; op: DiskOp }[];
  /** too much changed: list the root again */
  overflow?: boolean;
  /** the root folder no longer exists; the watch has stopped */
  gone?: boolean;
}

/**
 * The jail the host applies, as the host reports it. The panel never assumes a model of granted
 * roots: it hides write controls when readOnly and otherwise uses whatever the backend accepts.
 *  - 'os': the operating system's permissions decide (the built-in File Manager).
 *  - 'roots': only granted folders (third-party packages).
 */
export interface DiskPolicy {
  mode: 'os' | 'roots';
  readOnly?: boolean;
  maxBytes?: number;
  /** globs; the host already leaves them out of listings and refuses them */
  deny?: string[];
  /** remove moves to the Trash */
  trashOnRemove?: boolean;
  symlinks?: 'follow-inside' | 'refuse' | 'os';
  /** which trash: the system's, the app's own virtual one, or whichever works (announced) */
  trash?: 'auto' | 'system' | 'app';
}

export interface DiskCaps {
  /** 'diskFiles', 'projectFolder', 'revealFile' */
  capabilities: string[];
  policy?: DiskPolicy;
  /** the player's home folder (absolute, for "~" in the path bar and for display); absent: "~" is the root */
  home?: string;
}

export interface DiskBridge {
  caps(): Promise<DiskCaps>;
  rootsList(): Promise<DiskRoot[]>;
  /** The native folder panel, then the grant. null: cancelled. */
  rootsPick(): Promise<DiskRoot | null>;
  rootsRemove(root: string): Promise<void>;
  list(root: string, path: string): Promise<DiskEntry[]>;
  stat(root: string, path: string): Promise<DiskEntry>;
  read(root: string, path: string): Promise<DiskReadResult>;
  write(req: DiskWriteRequest): Promise<DiskEntry>;
  mkdir(root: string, path: string, parents?: boolean): Promise<DiskEntry>;
  rename(root: string, from: string, to: string): Promise<DiskEntry>;
  remove(root: string, path: string, recursive?: boolean): Promise<void>;
  trash(root: string, path: string): Promise<void>;
  reveal(root: string, path: string): Promise<void>;
  watch(root: string): Promise<void>;
  unwatch(root: string): Promise<void>;
  trashList(): Promise<DiskTrashItem[]>;
  trashRestore(id: string, opts?: { to?: string; rename?: boolean }): Promise<void>;
  trashPurge(id: string): Promise<void>;
  trashEmpty(olderThanDays?: number): Promise<void>;
  /** The "disk:change" event. Returns what stops listening. */
  onChange(cb: (c: DiskChange) => void): () => void;
}

// ---- the real client: the Wails binding

/** The one binding. Params go as an object; the reply is the envelope above. */
export type DiskCall = (method: string, params: Record<string, unknown>) => Promise<DiskReply<unknown>>;

interface WailsWindow {
  go?: { main?: { App?: { DiskCall?: (method: string, params: unknown) => Promise<DiskReply<unknown>> } } };
  runtime?: { EventsOn?(event: string, cb: (...data: unknown[]) => void): () => void };
}

/** Is the host's File Manager binding there? */
export function hasDiskBinding(): boolean {
  return typeof (window as unknown as WailsWindow).go?.main?.App?.DiskCall === 'function';
}

const wailsCall: DiskCall = async (method, params) => {
  const call = (window as unknown as WailsWindow).go?.main?.App?.DiskCall;
  if (!call) return { ok: false, error: { code: 'unsupported', message: 'This app has no File Manager backend.' } };
  try {
    return await call(method, params);
  } catch (e) {
    // the binding itself never throws; this is the transport (a closed window, a bad build)
    return { ok: false, error: { code: 'io', message: e instanceof Error ? e.message : String(e) } };
  }
};

/**
 * A DiskBridge over a call function (default: the Wails binding). The wire names are the table above;
 * `onSubscribe` is how "disk:change" reaches it (default: the Wails runtime's EventsOn).
 */
export function createDiskBridge(
  call: DiskCall = wailsCall,
  onSubscribe: (cb: (c: DiskChange) => void) => () => void = wailsChanges,
): DiskBridge {
  const ask = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    const r = await call(method, params);
    if (r.ok) return r.data as T;
    throw new DiskError(r.error ?? { code: 'io', message: 'the host sent no reply' });
  };
  return {
    caps: async () => {
      const r = await ask<Partial<DiskCaps>>('caps');
      return { capabilities: r.capabilities ?? [], policy: r.policy, home: r.home };
    },
    rootsList: async () => (await ask<DiskRoot[] | null>('roots.list')) ?? [],
    rootsPick: async () => (await ask<{ root: DiskRoot | null }>('roots.pick')).root ?? null,
    rootsRemove: async (root) => void (await ask('roots.remove', { root })),
    list: async (root, path) => (await ask<DiskEntry[] | null>('list', { root, path })) ?? [],
    stat: (root, path) => ask('stat', { root, path }),
    read: (root, path) => ask('read', { root, path }),
    write: (req) => ask('write', { ...req }),
    mkdir: (root, path, parents) => ask('mkdir', { root, path, parents }),
    rename: (root, from, to) => ask('rename', { root, from, to }),
    remove: async (root, path, recursive) => void (await ask('remove', { root, path, recursive })),
    trash: async (root, path) => void (await ask('trash', { root, path })),
    reveal: async (root, path) => void (await ask('reveal', { root, path })),
    watch: async (root) => void (await ask('watch', { root })),
    unwatch: async (root) => void (await ask('unwatch', { root })),
    trashList: async () => (await ask<DiskTrashItem[] | null>('trash.list')) ?? [],
    trashRestore: async (id, opts) => void (await ask('trash.restore', { id, ...opts })),
    trashPurge: async (id) => void (await ask('trash.purge', { id })),
    trashEmpty: async (olderThanDays) => void (await ask('trash.empty', { olderThanDays })),
    onChange: onSubscribe,
  };
}

function wailsChanges(cb: (c: DiskChange) => void): () => void {
  const on = (window as unknown as WailsWindow).runtime?.EventsOn;
  if (!on) return () => {};
  return on('disk:change', (...data: unknown[]) => cb(data[0] as DiskChange));
}

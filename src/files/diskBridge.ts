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
//   caps          {}                                                  { capabilities, policy, trash }   (DiskCaps)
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
//   trash         { root, path }                                      { where: 'system'|'app', id? }   Windows: no id; the system trash's items are not listed
//   reveal        { root, path }                                      {}   shows it in Finder / Explorer
//   watch         { root }                                            {}   starts "disk:change" events for the root
//   unwatch       { root }                                            {}
//   trash.list    {}                                                  DiskTrashItem[]   the app trash's items this caller may see
//   trash.restore { id, to?: {root,path}, rename? }                   DiskEntry   exists unless rename; an orphan needs `to`
//   trash.purge   { id }                                              {}
//   trash.empty   { olderThanDays? }                                  { removed: n }
//
// Changes arrive as the Wails event "disk:change" with a DiskChange payload, coalesced: one per quiet
// moment, a bounded number of paths, then `overflow` (list the root again).
//
// Mirrors contract.go as of 00df49a. In os mode the roots are "home" and "fs" (plus granted folders); "~" is
// the "home" root. The Trash view is shown only when caps.trash.methods is not empty.
//
// How params travel: app_disk.go's binding is DiskCall(method string, params json.RawMessage), so the page
// passes the params as an OBJECT (Wails encodes it; Go gets the object's JSON). `paramsAs: 'string'` is the
// variant for a binding that takes the JSON as a string (JSON.stringify), should that signature ever be used.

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
  | 'trash-full' // the app trash is at its size cap; nothing was deleted to make room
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

/** One item of the app trash. Items the system trash took are not listed. */
export interface DiskTrashItem {
  id: string;
  name: string;
  /** the root it was trashed from ("" for an orphan) */
  originalRoot: string;
  /** its ABSOLUTE path then ("" for an orphan) */
  originalPath: string;
  /** Unix milliseconds */
  deletedAt: number;
  size: number;
  kind: 'file' | 'dir' | 'link';
  caller?: string;
  /** its record is lost: listed only in os mode, and restored only with an explicit `to` */
  orphan?: boolean;
}

export interface DiskTrashResult {
  where: 'system' | 'app';
  /** absent for the system trash on Windows, and for items the system trash keeps */
  id?: string;
}

/** What caps says about the trash. Show the Trash view only when `methods` is not empty. */
export interface DiskTrashCaps {
  mode: 'auto' | 'system' | 'app';
  effective: 'system' | 'app';
  methods: string[];
  maxBytes?: number;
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
  /** which trash: the system's, the app's own, or whichever works (default 'auto') */
  trash?: 'auto' | 'system' | 'app';
  trashMaxBytes?: number;
  trashMaxAgeDays?: number;
}

export interface DiskCaps {
  /** 'diskFiles', 'projectFolder', 'revealFile' */
  capabilities: string[];
  policy?: DiskPolicy;
  trash?: DiskTrashCaps;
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
  trash(root: string, path: string): Promise<DiskTrashResult>;
  reveal(root: string, path: string): Promise<void>;
  watch(root: string): Promise<void>;
  unwatch(root: string): Promise<void>;
  trashList(): Promise<DiskTrashItem[]>;
  trashRestore(id: string, opts?: { to?: { root: string; path: string }; rename?: boolean }): Promise<DiskEntry>;
  trashPurge(id: string): Promise<void>;
  trashEmpty(olderThanDays?: number): Promise<number>;
  /** The "disk:change" event. Returns what stops listening. */
  onChange(cb: (c: DiskChange) => void): () => void;
}

// ---- the real client: the Wails binding

/** The one binding. Params go as an object; the reply is the envelope above. */
export type DiskCall = (method: string, params: unknown) => Promise<DiskReply<unknown>>;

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
  /** how the host's binding takes params: an object (app_disk.go today) or a JSON string */
  paramsAs: 'object' | 'string' = 'object',
): DiskBridge {
  const ask = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    const r = await call(method, paramsAs === 'string' ? JSON.stringify(params) : params);
    if (r.ok) return r.data as T;
    throw new DiskError(r.error ?? { code: 'io', message: 'the host sent no reply' });
  };
  return {
    caps: async () => {
      const r = await ask<Partial<DiskCaps>>('caps');
      return { capabilities: r.capabilities ?? [], policy: r.policy, trash: r.trash };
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
    trash: async (root, path) => (await ask<DiskTrashResult | null>('trash', { root, path })) ?? { where: 'system' },
    reveal: async (root, path) => void (await ask('reveal', { root, path })),
    watch: async (root) => void (await ask('watch', { root })),
    unwatch: async (root) => void (await ask('unwatch', { root })),
    trashList: async () => (await ask<DiskTrashItem[] | null>('trash.list')) ?? [],
    trashRestore: (id, opts) => ask('trash.restore', { id, ...opts }),
    trashPurge: async (id) => void (await ask('trash.purge', { id })),
    trashEmpty: async (olderThanDays) => (await ask<{ removed?: number } | null>('trash.empty', { olderThanDays }))?.removed ?? 0,
    onChange: onSubscribe,
  };
}

function wailsChanges(cb: (c: DiskChange) => void): () => void {
  const on = (window as unknown as WailsWindow).runtime?.EventsOn;
  if (!on) return () => {};
  return on('disk:change', (...data: unknown[]) => cb(data[0] as DiskChange));
}

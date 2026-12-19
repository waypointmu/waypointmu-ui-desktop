// SPDX-License-Identifier: GPL-3.0-or-later
//
// GmppBridge: what the desktop File Manager asks of gmpp (the Go side), and the one place the page talks to
// it for the "gmpp.*" methods. It mirrors, one to one, waypointmu-client/internal/gmppsvc/contract.go and
// the methods of service.go; the result types are in gmppTypes.ts.
//
// Transport: the same binding as the File Manager, window.go.main.App.DiskCall(method, params), or its twin
// GmppCall (same dispatcher; it refuses other methods) when the host has one. Params go as an OBJECT. The
// reply is the envelope {ok:true,data} | {ok:false,error:{code,message,path?}}; a failure with nothing to show
// throws a GmppError with the code. A LONG call (fetch, sync, standing, upload.run, upload.verify, init) that
// ran at all replies ok with {id,status,error?,...fields}: a status other than "done" ("cancelled",
// "connection-lost", "error") comes back as DATA with what was reached, never as a throw, so the page can show
// partial results. Progress arrives as the Wails event "gmpp:progress" (onProgress).
//
// Tolerance: lists the Go side may send as null come back as []; unknown fields are kept and ignored.
import type { HighlightRequest, LinesRequest, WireResult } from '@common/lib/mushcode/gmpp';
import type { DiskErrorCode } from './diskBridge';
import type {
  GmppBaselineStatusResult,
  GmppBindBaselineResult,
  GmppCreateBaselineJob,
  GmppSnapshotDiff,
  GmppDiscovery,
  GmppLiveReq,
  GmppSuggestDefinesResult,
  GmppMatchResult,
  GmppAdoptBaseResult,
  GmppRecogniseResult,
  GmppAdoptFolderResult,
  GmppCanonicalOptions,
  GmppCheckSummary,
  GmppConfigPlan,
  GmppConfigSaved,
  GmppDefinesReport,
  GmppDefinitionOf,
  GmppDryRun,
  GmppIncludeNode,
  GmppIncludeTree,
  GmppLinesAt,
  GmppLocate,
  GmppMincWritten,
  GmppOffLines,
  GmppOptionsChange,
  GmppOptionsPatch,
  GmppOptionsState,
  GmppOutCommandsPage,
  GmppOutLinesPage,
  GmppOutputReq,
  GmppOutputSummary,
  GmppRootCandidate,
  GmppSymbolInfo,
  GmppUsesOf,
  GmppCanonicalResult,
  GmppDetectFile,
  GmppDetection,
  GmppExpandOptions,
  GmppFetchReq,
  GmppFetchResult,
  GmppFetchSummary,
  GmppFileUpdate,
  GmppFormatOptions,
  GmppFormatResult,
  GmppGameProfile,
  GmppInfo,
  GmppInitJob,
  GmppInitReq,
  GmppJob,
  GmppJobStatus,
  GmppLintFinding,
  GmppProgress,
  GmppProjectRef,
  GmppSession,
  GmppSessionList,
  GmppStandingReport,
  GmppStandingReq,
  GmppStandingResult,
  GmppSyncReq,
  GmppSyncResult,
  GmppTextResult,
  GmppUploadPlan,
  GmppUploadPlanReq,
  GmppUploadResult,
  GmppUploadRunReq,
  GmppUploadRunResult,
  GmppUploadSchedule,
  GmppUploadVerifyReq,
  GmppVerifyReport,
  GmppVerifyResult,
} from './gmppTypes';

export type GmppErrorCode = DiskErrorCode | 'busy' | 'cancelled' | 'no-session' | 'connection-lost';

export interface GmppErrorInfo {
  code: GmppErrorCode;
  message: string;
  path?: string;
}

/** What a failed call throws. */
export class GmppError extends Error implements GmppErrorInfo {
  readonly code: GmppErrorCode;
  readonly path?: string;
  constructor(info: GmppErrorInfo) {
    super(info.message);
    this.name = 'GmppError';
    this.code = info.code;
    this.path = info.path;
  }
}

export type GmppReply<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; path?: string } };

/** The one binding. */
export type GmppCall = (method: string, params: unknown) => Promise<GmppReply<unknown>>;

interface WailsWindow {
  go?: { main?: { App?: { GmppCall?: GmppCall; DiskCall?: GmppCall } } };
  runtime?: { EventsOn?(event: string, cb: (...data: unknown[]) => void): () => void };
}

const binding = (): GmppCall | undefined => {
  const app = (window as unknown as WailsWindow).go?.main?.App;
  return app?.GmppCall ?? app?.DiskCall;
};

/** Does the host have a way to reach gmpp at all? */
export const hasGmppBinding = (): boolean => typeof binding() === 'function';

const wailsCall: GmppCall = async (method, params) => {
  const call = binding();
  if (!call) return { ok: false, error: { code: 'unsupported', message: 'This app has no gmpp backend.' } };
  try {
    return await call(method, params);
  } catch (e) {
    // the binding itself never throws; this is the transport (a closed window, a bad build)
    return { ok: false, error: { code: 'io', message: e instanceof Error ? e.message : String(e) } };
  }
};

export const PROGRESS_EVENT = 'gmpp:progress';

function wailsProgress(cb: (p: GmppProgress) => void): () => void {
  const on = (window as unknown as WailsWindow).runtime?.EventsOn;
  if (!on) return () => {};
  return on(PROGRESS_EVENT, (...data: unknown[]) => cb(data[0] as GmppProgress));
}

const CODES: readonly string[] = [
  'not-granted', 'outside-root', 'invalid-path', 'not-found', 'exists', 'not-empty', 'too-large', 'conflict', 'unsupported', 'disabled',
  'bad-request', 'permission', 'read-only', 'denied', 'trash-full', 'gmpp', 'panic', 'io', 'busy', 'cancelled', 'no-session', 'connection-lost',
];

/** The typed error of an error reply. An unknown method is "unsupported" whatever code the dispatcher gave it. */
export function errorOf(e: { code?: string; message?: string; path?: string } | undefined): GmppError {
  const message = e?.message ?? 'the host sent no reply';
  let code = (e?.code && CODES.includes(e.code) ? e.code : 'io') as GmppErrorCode;
  if (code === 'bad-request' && /unknown method|no such method|not implemented/i.test(message)) code = 'unsupported';
  return new GmppError({ code, message, path: e?.path });
}

const arr = <T>(x: readonly T[] | null | undefined): T[] => (x ? [...x] : []);
const normBind = (b: GmppBindBaselineResult): GmppBindBaselineResult => ({ ...b, edited: arr(b.edited), written: arr(b.written), removed: arr(b.removed), defines: arr(b.defines), notes: arr(b.notes) });
const normDiff = (d: GmppSnapshotDiff): GmppSnapshotDiff => ({ ...d, added: arr(d.added), removed: arr(d.removed), changed: arr(d.changed) });
const rec = <T>(x: Record<string, T> | null | undefined): Record<string, T> => x ?? {};

// ---- normalizers: nil slices and maps become empty ones, and nothing else changes

export function normFetch(f: GmppFetchSummary | null | undefined): GmppFetchSummary | undefined {
  if (!f) return undefined;
  return { ...f, requested: arr(f.requested), fetched: arr(f.fetched), problems: arr(f.problems) };
}

export function normStanding(r: GmppStandingReport): GmppStandingReport {
  return {
    ...r,
    tracked: arr(r.tracked),
    counts: rec(r.counts),
    syncCounts: rec(r.syncCounts),
    objects: arr(r.objects).map((o) => ({
      ...o,
      counts: rec(o.counts),
      units: arr(o.units).map((u) => ({ ...u, reasons: arr(u.reasons) })),
    })),
  };
}

export function normSchedule(s: GmppUploadSchedule | null | undefined): GmppUploadSchedule | null {
  if (!s) return null;
  const steps = (xs: GmppUploadSchedule['steps']): GmppUploadSchedule['steps'] => arr(xs).map((x) => ({ ...x, commands: arr(x.commands), steps: x.steps ? steps(x.steps) : undefined }));
  return { ...s, steps: steps(s.steps), problems: arr(s.problems), creates: arr(s.creates), decls: arr(s.decls) };
}

export function normUploadResult(r: GmppUploadResult | null | undefined): GmppUploadResult | undefined {
  if (!r) return undefined;
  return { ...r, steps: arr(r.steps), creates: arr(r.creates) };
}

export function normVerify(r: GmppVerifyReport | null | undefined): GmppVerifyReport | undefined {
  if (!r) return undefined;
  return { ...r, objects: arr(r.objects), counts: rec(r.counts), differences: arr(r.differences), transformed: arr(r.transformed), standing: r.standing ? normStanding(r.standing) : undefined };
}

/**
 * The steps of an upload result that wait for a decision: the run stopped with ErrNeedsDecision, which the
 * host reports as the error text of the reply and an "ambiguous" step. (The wire has no field of its own for
 * it yet: see the report.)
 */
export function needsDecision(r: GmppUploadRunResult): number[] {
  if (r.status === 'done' || !r.result) return [];
  if (!/accept it to send it again/.test(r.error ?? '') && !/accept it to send it again/.test(r.result.stopped ?? '')) return [];
  const last = [...r.result.steps].reverse().find((s) => s.status === 'ambiguous');
  return last ? [last.seq] : [];
}

// ---- the interface

export interface GmppBridge {
  /** The generic core: any gmpp.* method, params as an object, the typed error on failure. A new method needs only its types and a one-line wrapper (or none: callers may use this directly). */
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  // the text calls (pure, or about one open project)
  detect(name: string, head: string): Promise<GmppDetection>;
  detectFile(root: string, path: string): Promise<GmppDetectFile>;
  projectFor(root: string, path: string): Promise<GmppProjectRef>;
  open(root: string, dir: string): Promise<GmppInfo>;
  close(root: string, dir: string): Promise<void>;
  files(root: string, dir: string): Promise<string[]>;
  updateFile(root: string, dir: string, name: string, text: string): Promise<GmppFileUpdate>;
  lint(root: string, dir: string, file?: string, o?: { confidence?: string; kind?: string }): Promise<GmppLintFinding[]>;
  expand(text: string, o?: GmppExpandOptions): Promise<GmppTextResult>;
  collapse(text: string, o?: { noNormalize?: boolean }): Promise<GmppTextResult>;
  canonical(text: string, o?: GmppCanonicalOptions): Promise<GmppCanonicalResult>;
  /** gmpp.highlight / gmpp.highlight.lines: syntax tokens as data (the editor's overlay; wire shape in common lib/mushcode/gmpp/overlay.ts) */
  highlight(req: HighlightRequest): Promise<WireResult>;
  highlightLines(req: LinesRequest): Promise<WireResult>;
  format(text: string, o?: GmppFormatOptions): Promise<GmppFormatResult>;

  // the live calls
  /** null: no open game session */
  sessionCurrent(): Promise<GmppSession | null>;
  /** The game connections the player has open and which one is in front. identify: ask each connected one who is logged in (3 commands against its quota). */
  sessionList(opts?: { identify?: boolean }): Promise<GmppSessionList>;
  /** The objects the project's own files name (created.minc, existing/, changes/): offline, nothing is tracked by it. */
  discover(root: string, dir: string): Promise<GmppDiscovery>;
  /** Which define set matches the game on a connection: read-only probes of the game. Nothing is changed. */
  suggestDefines(req: GmppLiveReq & { objects?: string[]; maxFlags?: number }): Promise<GmppSuggestDefinesResult>;
  /** Proposes which object of the game is each object of the project, by similarity (no baseline needed). Reads the game; nothing is changed or applied. */
  match(req: GmppLiveReq & { objects?: string[]; names?: Record<string, string>; candidates?: string[]; noLookup?: boolean }): Promise<GmppMatchResult>;
  /** Records a confirmed mapping ("#project": "#game") as the base of the game and keeps it in the game's profile. */
  matchAdopt(req: GmppLiveReq & { game: string; map: Record<string, string>; source?: 'game' | 'existing'; name?: string }): Promise<GmppAdoptBaseResult>;
  /** Is the game the one existing/ came from? Reads a bounded sample of its objects (paced, cancellable) and compares each attribute with existing/. Nothing is changed. */
  recognise(req: GmppLiveReq & { maxObjects?: number }): Promise<GmppRecogniseResult>;
  /** The files of existing/ exactly as they are become the baseline of the game (nothing is rewritten, no game is read). */
  baselineAdoptExisting(root: string, dir: string, game: string, o?: { name?: string; role?: string }): Promise<GmppAdoptFolderResult>;
  /** Which game the project's existing/ folder shows and whether a file of it was edited by hand; with game: what the store holds for that game. */
  baselineStatus(root: string, dir: string, game?: string): Promise<GmppBaselineStatusResult>;
  /** Makes existing/ show the baseline of the game the project is bound to (the folder's game is saved first). edited answers hand edits: 'keep' or 'discard'. */
  baselineBind(root: string, dir: string, game: string, edited?: 'keep' | 'discard'): Promise<GmppBindBaselineResult>;
  /** Reads the project's objects from the game (read-only) and makes them the game's baseline; existing/ then shows it. */
  baselineCreate(req: GmppLiveReq & { game: string; objects?: string[]; edited?: 'keep' | 'discard' }): Promise<GmppCreateBaselineJob>;
  /** Puts hand-edited or missing files of existing/ back (the named ones, else all). Returns the files restored. */
  baselineRestore(root: string, dir: string, files?: string[]): Promise<string[]>;
  /** What the last move of the game's baseline changed; null when it has not moved. */
  baselineCompare(root: string, dir: string, game: string): Promise<GmppSnapshotDiff | null>;
  fetch(req: GmppFetchReq): Promise<GmppFetchResult>;
  sync(req: GmppSyncReq): Promise<GmppSyncResult>;
  standing(req: GmppStandingReq): Promise<GmppStandingResult>;
  uploadPlan(req: GmppUploadPlanReq): Promise<GmppUploadPlan>;
  uploadRun(req: GmppUploadRunReq): Promise<GmppUploadRunResult>;
  uploadVerify(req: GmppUploadVerifyReq): Promise<GmppVerifyResult>;
  /** The editor's derived-data cache (outside the project, disposable): one entry by kind and key. */
  cacheGet(root: string, dir: string, kind: string, key: string): Promise<{ found: boolean; at?: number; payload?: unknown }>;
  cachePut(root: string, dir: string, kind: string, key: string, payload: unknown): Promise<void>;
  /** Forgets one kind (or everything) kept for the project. */
  cacheClear(root: string, dir: string, kind?: string): Promise<number>;
  /** A hash of what a cached result is computed from: the tracked objects, the defines and the text of every project file. */
  cacheFingerprint(root: string, dir: string): Promise<string>;
  gamesList(root: string, dir: string): Promise<GmppGameProfile[]>;
  gamesGet(root: string, dir: string, id: string): Promise<GmppGameProfile>;
  gamesSave(root: string, dir: string, game: GmppGameProfile): Promise<GmppGameProfile>;
  init(req: GmppInitReq): Promise<GmppInitJob>;
  /** Asks the call of that id to stop. false: nothing of this caller's runs under it. */
  cancel(id: string): Promise<boolean>;

  /**
   * Tracked objects: not in contract.go today. `gmpp.add` / `gmpp.remove` {root, dir, objects[]} are what the
   * page calls; a host without them answers unsupported and the page says so.
   */
  trackAdd(root: string, dir: string, objects: string[]): Promise<void>;
  trackRemove(root: string, dir: string, objects: string[]): Promise<void>;

  // ---- the workbench (P = {root, dir}); the Go side keeps the built output under `id` (8 per project)
  /** A build of the entry file with the project's options (unsaved buffers included). The summary; the lines come by page. */
  output(root: string, dir: string, req?: GmppOutputReq): Promise<GmppOutputSummary>;
  outputLines(id: string, from?: number, count?: number): Promise<GmppOutLinesPage>;
  outputCommands(id: string, from?: number, count?: number): Promise<GmppOutCommandsPage>;
  outputLocate(id: string, line: number, col?: number): Promise<GmppLocate>;
  outputLinesAt(id: string, file: string, line: number): Promise<GmppLinesAt>;
  defines(root: string, dir: string, o?: { entry?: string; guesses?: boolean }): Promise<GmppDefinesReport>;
  includes(root: string, dir: string, o?: { entry?: string }): Promise<GmppIncludeTree>;
  offLines(root: string, dir: string, file: string): Promise<GmppOffLines>;
  symbolAt(root: string, dir: string, file: string, line: number, col: number): Promise<GmppSymbolInfo>;
  definitionOf(root: string, dir: string, name: string, entry?: string): Promise<GmppDefinitionOf>;
  usesOf(root: string, dir: string, name: string, entry?: string): Promise<GmppUsesOf>;
  check(root: string, dir: string, o?: { entry?: string; markers?: GmppOutputReq['markers'] }): Promise<GmppCheckSummary>;
  dryrun(root: string, dir: string, o?: { entry?: string; markers?: GmppOutputReq['markers']; pace?: Record<string, unknown> }): Promise<GmppDryRun>;
  optionsGet(root: string, dir: string): Promise<GmppOptionsState>;
  optionsSet(root: string, dir: string, patch: GmppOptionsPatch): Promise<GmppOptionsChange>;
  configPlan(root: string, dir: string, patch?: GmppOptionsPatch): Promise<GmppConfigPlan>;
  configSave(root: string, dir: string, token: string): Promise<GmppConfigSaved>;
  suggestRoots(root: string, dir: string): Promise<GmppRootCandidate[]>;
  /** Reads every file of the project from disk again (after files were made behind the project's back). */
  reloadAll(root: string, dir: string): Promise<void>;
  extractMinc(root: string, dir: string, o: { steps?: unknown[]; uploadResultId?: string; path: string; overwrite?: boolean; guard?: string }): Promise<GmppMincWritten>;

  /** A fresh job id (so the page can listen and cancel before the call replies). */
  newId(): string;
  /** The "gmpp:progress" event. Returns what stops listening. */
  onProgress(cb: (p: GmppProgress) => void): () => void;
}

/** What the host can do, found by asking once. */
export interface GmppAvailability {
  /** the text calls answer */
  text: boolean;
  /** the live calls answer (a session may still be missing) */
  live: boolean;
}

let counter = 0;

/** A GmppBridge over a call function (default: the Wails binding) and a progress subscription. */
export function createGmppBridge(call: GmppCall = wailsCall, onSubscribe: (cb: (p: GmppProgress) => void) => () => void = wailsProgress): GmppBridge {
  const ask = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    const r = await call(method, params);
    if (r.ok) return r.data as T;
    throw errorOf(r.error);
  };
  const clean = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  /** a long call: the data is {id,status,error?,...}; a status the page does not know is an error */
  const job = async <T extends GmppJob>(method: string, req: Record<string, unknown>): Promise<T> => {
    const d = await ask<T | null>(method, clean(req));
    if (!d || typeof d !== 'object') throw new GmppError({ code: 'io', message: 'the host sent no result' });
    const status = (['done', 'cancelled', 'connection-lost', 'error'] as GmppJobStatus[]).includes(d.status) ? d.status : 'error';
    return { ...d, status };
  };
  const withId = <R extends { id?: string }>(req: R): R => ({ ...req, id: req.id ?? `j${++counter}` });
  return {
    call: <T,>(method: string, params: Record<string, unknown> = {}) => ask<T>(method, clean(params)),
    detect: (name, head) => ask('gmpp.detect', { name, head }),
    detectFile: async (root, path) => {
      const r = await ask<GmppDetectFile>('gmpp.detectFile', { root, path });
      return { detection: { ...r.detection, reasons: arr(r.detection?.reasons) }, project: r.project ?? null };
    },
    projectFor: (root, path) => ask('gmpp.projectFor', { root, path }),
    open: async (root, dir) => {
      const i = await ask<GmppInfo>('gmpp.open', { root, dir });
      return { ...i, roots: arr(i.roots) };
    },
    close: async (root, dir) => void (await ask('gmpp.close', { root, dir })),
    files: async (root, dir) => arr(await ask<string[] | null>('gmpp.files', { root, dir })),
    updateFile: async (root, dir, name, text) => {
      const u = await ask<GmppFileUpdate>('gmpp.updateFile', { root, dir, name, text });
      return { ...u, diagnostics: arr(u.diagnostics) };
    },
    lint: async (root, dir, file, o) => arr(await ask<GmppLintFinding[] | null>('gmpp.lint', clean({ root, dir, file, ...o }))),
    expand: async (text, options) => {
      const r = await ask<GmppTextResult>('gmpp.expand', clean({ text, options }));
      return { ...r, messages: arr(r.messages) };
    },
    collapse: async (text, options) => {
      const r = await ask<GmppTextResult>('gmpp.collapse', clean({ text, options }));
      return { ...r, messages: arr(r.messages) };
    },
    highlight: (req) => ask<WireResult>('gmpp.highlight', clean({ ...req })),
    highlightLines: (req) => ask<WireResult>('gmpp.highlight.lines', clean({ ...req })),
    canonical: async (text, options) => {
      const r = await ask<GmppCanonicalResult>('gmpp.canonical', clean({ text, options }));
      return { ...r, unsureLines: arr(r.unsureLines), rules: arr(r.rules) };
    },
    format: async (text, options) => {
      const r = await ask<GmppFormatResult>('gmpp.format', clean({ text, options }));
      return { ...r, messages: arr(r.messages), cursorsAfter: arr(r.cursorsAfter), folds: arr(r.folds) };
    },

    sessionCurrent: async () => (await ask<{ session: GmppSession | null } | null>('gmpp.session.current'))?.session ?? null,
    sessionList: async (opts) => {
      try {
        const r = await ask<{ sessions: GmppSession[] | null; current: string | null } | null>('gmpp.session.list', clean({ identify: opts?.identify }));
        return { sessions: arr(r?.sessions), current: r?.current || null };
      } catch (e) {
        // a host with no list call knows only the session in front
        if (!(e instanceof GmppError && e.code === 'unsupported')) throw e;
        const s = (await ask<{ session: GmppSession | null } | null>('gmpp.session.current'))?.session ?? null;
        return { sessions: s ? [s] : [], current: s?.id ?? null };
      }
    },
    discover: async (root, dir) => {
      const r = await ask<{ discovery: GmppDiscovery }>('gmpp.discover', { root, dir });
      const d = r.discovery;
      return { ...d, objects: arr(d.objects).map((o) => ({ ...o, sources: arr(o.sources), names: arr(o.names), files: arr(o.files) })), counts: rec(d.counts), notes: arr(d.notes) };
    },
    suggestDefines: async (req) => {
      const r = await job<GmppSuggestDefinesResult>('gmpp.suggestDefines', withId(req) as unknown as Record<string, unknown>);
      const s = r.suggestion;
      return {
        ...r,
        suggestion: s && { ...s, defines: arr(s.defines), add: arr(s.add), remove: arr(s.remove), reasons: arr(s.reasons), candidates: arr(s.candidates).map((c) => ({ ...c, flags: arr(c.flags), defines: arr(c.defines) })), fetched: arr(s.fetched), problems: arr(s.problems), created: { ...s.created, missing: arr(s.created?.missing) } },
      };
    },
    match: async (req) => {
      const r = await job<GmppMatchResult>('gmpp.match', withId(req) as unknown as Record<string, unknown>);
      const m = r.match;
      return {
        ...r,
        match: m && {
          ...m,
          objects: arr(m.objects).map((o) => ({ ...o, sameAttrs: arr(o.sameAttrs), differAttrs: arr(o.differAttrs), absentAttrs: arr(o.absentAttrs), extraAttrs: arr(o.extraAttrs), alternatives: arr(o.alternatives) })),
          counts: rec(m.counts),
          read: arr(m.read),
          problems: arr(m.problems),
          notes: arr(m.notes),
        },
      };
    },
    matchAdopt: async (req) => {
      const r = await job<GmppAdoptBaseResult>('gmpp.match.adopt', withId(req) as unknown as Record<string, unknown>);
      return r.adopted ? { ...r, adopted: { ...r.adopted, missing: arr(r.adopted.missing), problems: arr(r.adopted.problems) } } : r;
    },
    recognise: async (req) => {
      const r = await job<GmppRecogniseResult>('gmpp.recognise', withId(req) as unknown as Record<string, unknown>);
      const c = r.recognition;
      return c ? { ...r, recognition: { ...c, differing: arr(c.differing), objects: arr(c.objects), problems: arr(c.problems) } } : r;
    },
    baselineAdoptExisting: async (root, dir, game, o) => {
      const r = await ask<{ adopted: GmppAdoptFolderResult }>('gmpp.baseline.adoptExisting', { root, dir, game, ...(o?.name ? { name: o.name } : {}), ...(o?.role ? { role: o.role } : {}) });
      return { ...r.adopted, notes: arr(r.adopted.notes) };
    },
    baselineStatus: async (root, dir, game) => {
      const r = await ask<GmppBaselineStatusResult>('gmpp.baseline.status', { root, dir, ...(game ? { game } : {}) });
      return { ...r, status: { ...r.status, edited: arr(r.status.edited), missing: arr(r.status.missing), extra: arr(r.status.extra) } };
    },
    baselineBind: async (root, dir, game, edited) => {
      const r = await ask<{ bind: GmppBindBaselineResult }>('gmpp.baseline.bind', { root, dir, game, ...(edited ? { edited } : {}) });
      return normBind(r.bind);
    },
    baselineCreate: async (req) => {
      const r = await job<GmppCreateBaselineJob>('gmpp.baseline.create', withId(req) as unknown as Record<string, unknown>);
      const c = r.created;
      return { ...r, created: c && { ...c, problems: arr(c.problems), bind: c.bind && normBind(c.bind), diff: c.diff && normDiff(c.diff) } };
    },
    baselineRestore: async (root, dir, files) => arr((await ask<{ restored: string[] }>('gmpp.baseline.restore', { root, dir, ...(files?.length ? { files } : {}) })).restored),
    baselineCompare: async (root, dir, game) => {
      const r = await ask<{ diff: GmppSnapshotDiff | null }>('gmpp.baseline.compare', { root, dir, game });
      return r.diff ? normDiff(r.diff) : null;
    },
    fetch: async (req) => {
      const r = await job<GmppFetchResult>('gmpp.fetch', withId(req) as unknown as Record<string, unknown>);
      return { ...r, fetch: normFetch(r.fetch) };
    },
    sync: async (req) => {
      const r = await job<GmppSyncResult>('gmpp.sync', withId(req) as unknown as Record<string, unknown>);
      return {
        ...r,
        fetch: normFetch(r.fetch),
        report: r.report && { ...r.report, tracked: arr(r.report.tracked), counts: rec(r.report.counts), items: arr(r.report.items) },
      };
    },
    standing: async (req) => {
      const r = await job<GmppStandingResult>('gmpp.standing', withId(req) as unknown as Record<string, unknown>);
      return { ...r, fetch: normFetch(r.fetch), report: r.report && normStanding(r.report) };
    },
    uploadPlan: async (req) => {
      const r = await ask<GmppUploadPlan>('gmpp.upload.plan', clean(req as unknown as Record<string, unknown>));
      return { ...r, schedule: normSchedule(r.schedule) };
    },
    uploadRun: async (req) => {
      const r = await job<GmppUploadRunResult>('gmpp.upload.run', withId(req) as unknown as Record<string, unknown>);
      return { ...r, result: normUploadResult(r.result) };
    },
    uploadVerify: async (req) => {
      const r = await job<GmppVerifyResult>('gmpp.upload.verify', withId(req) as unknown as Record<string, unknown>);
      return { ...r, report: normVerify(r.report) };
    },
    cacheGet: async (root, dir, kind, key) => ask('gmpp.cache.get', { root, dir, kind, key }),
    cachePut: async (root, dir, kind, key, payload) => void (await ask('gmpp.cache.put', { root, dir, kind, key, payload })),
    cacheClear: async (root, dir, kind) => (await ask<{ removed: number }>('gmpp.cache.clear', { root, dir, ...(kind ? { kind } : {}) })).removed,
    cacheFingerprint: async (root, dir) => (await ask<{ fingerprint: string }>('gmpp.cache.fingerprint', { root, dir })).fingerprint,
    gamesList: async (root, dir) => arr((await ask<{ games: GmppGameProfile[] | null }>('gmpp.games.list', { root, dir })).games),
    gamesGet: async (root, dir, id) => (await ask<{ game: GmppGameProfile }>('gmpp.games.get', { root, dir, id })).game,
    gamesSave: async (root, dir, game) => (await ask<{ game: GmppGameProfile }>('gmpp.games.save', { root, dir, game })).game,
    init: async (req) => {
      const r = await job<GmppInitJob>('gmpp.init', withId(req) as unknown as Record<string, unknown>);
      return {
        ...r,
        fetch: normFetch(r.fetch),
        result: r.result && { ...r.result, objects: arr(r.result.objects), files: arr(r.result.files) },
      };
    },
    cancel: async (id) => !!(await ask<{ cancelled: boolean } | null>('gmpp.cancel', { id }))?.cancelled,

    trackAdd: async (root, dir, objects) => void (await ask('gmpp.add', { root, dir, objects })),
    trackRemove: async (root, dir, objects) => void (await ask('gmpp.remove', { root, dir, objects })),

    output: async (root, dir, req = {}) => {
      const r = await job<GmppOutputSummary & GmppJob>('gmpp.output', { root, dir, id: req.id ?? `o${++counter}`, ...req });
      return { ...r, problems: arr(r.problems), markers: arr(r.markers), chunks: arr(r.chunks), defines: arr(r.defines), include: arr(r.include), counts: r.counts ?? { commands: 0, errors: 0, warnings: 0 }, lines: r.lines ? arr(r.lines) : undefined };
    },
    outputLines: async (id, from, count) => {
      const r = await ask<GmppOutLinesPage>('gmpp.output.lines', clean({ id, from, count }));
      return { ...r, lines: arr(r.lines) };
    },
    outputCommands: async (id, from, count) => {
      const r = await ask<GmppOutCommandsPage>('gmpp.output.commands', clean({ id, from, count }));
      return { ...r, commands: arr(r.commands).map((c) => ({ ...c, source: arr(c.source) })) };
    },
    outputLocate: async (id, line, col) => {
      const r = await ask<GmppLocate>('gmpp.output.locate', clean({ id, line, col }));
      return { ...r, source: arr(r.source) };
    },
    outputLinesAt: async (id, file, line) => {
      const r = await ask<GmppLinesAt>('gmpp.output.linesAt', { id, file, line });
      return { ...r, lines: arr(r.lines), positions: arr(r.positions) };
    },
    defines: async (root, dir, o) => {
      const r = await job<GmppDefinesReport & GmppJob>('gmpp.defines', { root, dir, ...o });
      return { ...r, defined: arr(r.defined), tested: arr(r.tested).map((t) => ({ ...t, tests: arr(t.tests) })), notDefined: arr(r.notDefined), guesses: arr(r.guesses), attributes: arr(r.attributes) };
    },
    includes: async (root, dir, o) => {
      const norm = (n: GmppIncludeNode): GmppIncludeNode => ({ ...n, tried: arr(n.tried), candidates: arr(n.candidates), children: arr(n.children).map(norm) });
      const t = await ask<GmppIncludeTree>('gmpp.includes', clean({ root, dir, ...o }));
      return { ...t, node: norm(t.node) };
    },
    offLines: async (root, dir, file) => {
      const r = await ask<GmppOffLines>('gmpp.offlines', { root, dir, file });
      return { ...r, ranges: arr(r.ranges) };
    },
    symbolAt: (root, dir, file, line, col) => ask('gmpp.symbolAt', { root, dir, file, line, col }),
    definitionOf: async (root, dir, name, entry) => {
      const r = await ask<GmppDefinitionOf>('gmpp.definitionOf', clean({ root, dir, name, entry }));
      return { ...r, sites: arr(r.sites) };
    },
    usesOf: async (root, dir, name, entry) => {
      const r = await ask<GmppUsesOf>('gmpp.usesOf', clean({ root, dir, name, entry }));
      return { ...r, uses: arr(r.uses) };
    },
    check: async (root, dir, o) => {
      const r = await job<GmppCheckSummary & GmppJob>('gmpp.check', { root, dir, ...o });
      return { ...r, objects: arr(r.objects), created: arr(r.created), once: arr(r.once), chunks: arr(r.chunks), tooLong: arr(r.tooLong), problems: arr(r.problems), blocked: arr(r.blocked) };
    },
    dryrun: async (root, dir, o) => {
      const r = await job<GmppDryRun & GmppJob>('gmpp.dryrun', { root, dir, ...o });
      return { ...r, problems: arr(r.problems) };
    },
    optionsGet: async (root, dir) => {
      const r = await ask<GmppOptionsState>('gmpp.options.get', { root, dir });
      const o = r.options;
      return { ...r, overrides: rec(r.overrides), presets: rec(r.presets), options: { ...o, defines: arr(o?.defines), include: arr(o?.include), roots: arr(o?.roots) } };
    },
    optionsSet: async (root, dir, patch) => {
      const o = await ask<GmppOptionsChange>('gmpp.options.set', { root, dir, patch });
      return { ...o, defines: arr(o.defines), include: arr(o.include), roots: arr(o.roots) };
    },
    configPlan: async (root, dir, patch) => {
      const p = await ask<GmppConfigPlan>('gmpp.config.plan', clean({ root, dir, patch }));
      return { ...p, fields: arr(p.fields) };
    },
    configSave: async (root, dir, token) => {
      const r = await ask<GmppConfigSaved>('gmpp.config.save', { root, dir, token });
      return { ...r, plan: { ...r.plan, fields: arr(r.plan?.fields) } };
    },
    reloadAll: async (root, dir) => void (await ask('gmpp.reloadAll', { root, dir })),
    suggestRoots: async (root, dir) => arr((await ask<{ roots: GmppRootCandidate[] | null }>('gmpp.suggestRoots', { root, dir })).roots),
    extractMinc: async (root, dir, o) => {
      const r = await ask<GmppMincWritten>('gmpp.extractMinc', clean({ root, dir, ...o }));
      return { ...r, names: arr(r.names) };
    },

    newId: () => `j${++counter}`,
    onProgress: onSubscribe,
  };
}

/** Asks once what the host can do. Never throws. */
export async function probeGmpp(b: GmppBridge): Promise<GmppAvailability> {
  let text = true;
  try {
    await b.detect('probe.txt', '');
  } catch {
    text = false;
  }
  let live = true;
  try {
    await b.sessionCurrent();
  } catch (e) {
    live = !(e instanceof GmppError && ['unsupported', 'disabled', 'io', 'permission', 'bad-request'].includes(e.code));
  }
  return { text, live };
}

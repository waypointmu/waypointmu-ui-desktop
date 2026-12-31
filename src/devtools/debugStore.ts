// The debugger's state in DevTools (waypointmu docs/design/24-execution-contexts.md, section 5):
// the contexts of the engine the panel looks at, the selected context's scripts and source, the
// breakpoints, pauses, "would pause" hits, watches and the trace. Everything comes from the debug
// protocol (proto.ts), for this window's engine or an attached host alike.
import { create } from 'zustand';
import {
  proto,
  type Breakpoint,
  type ContextInfo,
  type LogpointParams,
  type PausedParams,
  type Scope,
  type Script,
  type Source as ProtoSource,
  type TraceEvent,
  type Watch,
  type Location,
} from './proto';
import { errText } from './errtext';
import { useDevTools } from '@common/devtools/store';

const TRACE_KEEP = 20000;

/** A script's text. synthetic: the engine has no file or macro for it (a typed line), so this is
 * the statement the paused frame is at. */
export type Source = ProtoSource & { synthetic?: boolean };

export interface DebugState {
  target: string;
  contexts: ContextInfo[];
  ctx: string;
  scripts: Script[];
  script: string;
  source: Source | null;
  /** Why the picked script has no text. */
  sourceError: string | null;
  bps: Breakpoint[];
  paused: Record<string, PausedParams>;
  frame: number;
  scopes: Scope[];
  watchExprs: string[];
  watches: Watch[];
  /** The newest "would pause" hit per location (`script:line` or `script#row`). */
  would: Record<string, LogpointParams>;
  /** The "would pause" hit shown in the paused view (clicked marker). */
  wouldSel: LogpointParams | null;
  tracing: boolean;
  kinds: string[];
  traceFilter: string;
  trace: TraceEvent[];
  traceNote: string;
  view: 'source' | 'trace';
  error: string | null;
  note: string | null;
}

export const useDebug = create<DebugState>(() => ({
  target: '',
  contexts: [],
  ctx: '',
  scripts: [],
  script: '',
  source: null,
  sourceError: null,
  bps: [],
  paused: {},
  frame: 0,
  scopes: [],
  watchExprs: [],
  watches: [],
  would: {},
  wouldSel: null,
  tracing: false,
  kinds: ['tf.macro', 'lua.call', 'js.call', 'engine.call'],
  traceFilter: '',
  trace: [],
  traceNote: '',
  view: 'source',
  error: null,
  note: null,
}));

const st = useDebug.getState;
const set = useDebug.setState;

/** The key of a location: a line of a file, or a statement row of a TF macro. */
export const locKey = (script: string, line?: number, row?: number): string =>
  row !== undefined && row !== null ? `${script}#${row}` : `${script}:${line ?? 0}`;

/** This window has used the debugger (or had DevTools popped out, which may have). */
let used = false;
export const markUsed = (): void => {
  used = true;
};

const call = <T>(method: string, params?: unknown): Promise<T> => {
  used = true;
  return proto.call<T>(st().target, method, params);
};

/** Runs a command; a failure is shown in the panel. */
async function attempt<T>(what: string, f: () => Promise<T>): Promise<T | undefined> {
  try {
    const r = await f();
    return r;
  } catch (e) {
    set({ error: `${what}: ${errText(e)}` });
    return undefined;
  }
}

/** A script id in words: a loaded file by the name the list gives it (the path is in the title). */
export function scriptLabel(id: string): string {
  const named = st().scripts.find((s) => s.id === id)?.name;
  if (named) return named;
  const file = /^tf:file\/(.*)$/.exec(id)?.[1];
  return file !== undefined ? file.split(/[\\/]/).pop()! : id.replace(/^tf:macro\//, 'macro ').replace(/^(lua|js|tf):/, '');
}

/** Switches to an engine ("" = this window's) and loads its contexts and breakpoints. */
export async function switchTarget(target: string): Promise<void> {
  if (target !== st().target) {
    set({
      target,
      contexts: [],
      ctx: '',
      scripts: [],
      script: '',
      source: null,
      bps: [],
      paused: {},
      frame: 0,
      scopes: [],
      watches: [],
      would: {},
      wouldSel: null,
      tracing: false,
      trace: [],
      traceNote: '',
      error: null,
      note: null,
    });
  }
  await refresh();
}

/** Loads the contexts and the breakpoints again. */
export async function refresh(): Promise<void> {
  const target = st().target;
  set({ error: null });
  const ctxs = await attempt('Listing the contexts', () => call<ContextInfo[]>('Context.list'));
  if (ctxs === undefined || target !== st().target) return;
  const paused: Record<string, PausedParams> = {};
  for (const c of ctxs ?? []) if (c.paused) paused[c.id] = c.paused;
  set({ contexts: ctxs ?? [], paused });
  const bps = await attempt('Listing the breakpoints', () => call<Breakpoint[]>('Debugger.listBreakpoints'));
  if (bps !== undefined && target === st().target) set({ bps: bps ?? [] });
  const s = st();
  const keep = s.ctx && (ctxs ?? []).some((c) => c.id === s.ctx);
  if (!keep && ctxs && ctxs.length) await selectContext(pickContext(ctxs));
  else if (keep) await loadScripts();
}

/** The context to show first: a paused one, else the panel world's, else TF. */
function pickContext(ctxs: ContextInfo[]): string {
  const p = ctxs.find((c) => c.state === 'paused');
  return (p ?? ctxs.find((c) => c.kind === 'world') ?? ctxs[0]).id;
}

export async function selectContext(ctx: string): Promise<void> {
  set({ ctx, scripts: [], script: '', source: null, frame: 0, scopes: [], wouldSel: null });
  await loadScripts();
  const p = st().paused[ctx];
  if (p) await showPause(p);
  if (st().watchExprs.length) void sendWatches();
}

async function loadScripts(): Promise<void> {
  const { ctx, target } = st();
  if (!ctx) return;
  const scripts = await attempt('Listing the scripts', () => call<Script[]>('Debugger.listScripts', { ctx }));
  if (scripts !== undefined && ctx === st().ctx && target === st().target) set({ scripts: scripts ?? [] });
}

export async function openScript(script: string): Promise<void> {
  if (!script) return;
  const { ctx } = st();
  set({ script, source: null, sourceError: null });
  try {
    const src = await call<Source>('Debugger.getSource', { ctx, script });
    if (st().script === script) set({ source: src });
  } catch (e) {
    if (st().script !== script) return;
    const frames = st().paused[ctx]?.frames ?? [];
    const at = frames[st().frame]?.script === script ? frames[st().frame] : frames.find((f) => f.script === script);
    if (at?.stmt) set({ source: { script, text: at.stmt, rows: [at.stmt], synthetic: true } });
    else set({ sourceError: `No source to show: ${errText(e)}` });
  }
}

/** Shows a pause: its frame's script, its scopes. */
async function showPause(p: PausedParams, frame = 0): Promise<void> {
  set({ frame, wouldSel: null, watches: p.watches ?? st().watches });
  const f = p.frames[frame];
  if (f?.script && (f.script !== st().script || !st().source || st().source?.synthetic))
    await openScript(f.script);
  const scopes = await attempt('Reading the scopes', () =>
    call<Scope[]>('Debugger.getScopes', { ctx: p.ctx, frame }),
  );
  if (scopes !== undefined && st().ctx === p.ctx) set({ scopes: scopes ?? [] });
}

export function selectFrame(i: number): void {
  const p = st().paused[st().ctx];
  if (p) void showPause(p, i);
}

// ---- breakpoints ----

export function bpAt(script: string, line?: number, row?: number): Breakpoint | undefined {
  return st().bps.find(
    (b) =>
      b.location &&
      b.location.script === script &&
      (row !== undefined ? b.location.row === row : b.location.line === line && b.location.row === undefined),
  );
}

/** Click on the gutter: a breakpoint there goes, else a plain one comes. */
export async function toggleBreakpoint(loc: Location): Promise<void> {
  const have = bpAt(loc.script, loc.line, loc.row);
  if (have) {
    await removeBreakpoint(have.id);
    return;
  }
  await setBreakpoint({ location: loc });
}

export async function setBreakpoint(b: Partial<Breakpoint> & { location: Location }): Promise<void> {
  const ctx = st().ctx;
  const params: Record<string, unknown> = { ctx, enabled: b.enabled ?? true, location: b.location };
  if (b.id) params.id = b.id;
  if (b.condition) params.condition = b.condition;
  if (b.logMessage) params.logMessage = b.logMessage;
  if (b.hitCondition) params.hitCondition = b.hitCondition;
  const r = await attempt('Setting the breakpoint', () =>
    call<{ breakpoint: Breakpoint }>('Debugger.setBreakpoint', params),
  );
  if (r?.breakpoint) {
    const bp = r.breakpoint;
    set({ bps: [...st().bps.filter((x) => x.id !== bp.id), bp] });
  }
}

export async function enableBreakpoint(b: Breakpoint, on: boolean): Promise<void> {
  const { id, ...rest } = b;
  const r = await attempt('Changing the breakpoint', () =>
    call<{ breakpoint: Breakpoint }>('Debugger.setBreakpoint', { ...rest, id, enabled: on }),
  );
  if (r?.breakpoint) set({ bps: st().bps.map((x) => (x.id === id ? r.breakpoint : x)) });
}

export async function removeBreakpoint(id: string): Promise<void> {
  const ok = await attempt('Removing the breakpoint', () => call('Debugger.removeBreakpoint', { id }));
  if (ok !== undefined) set({ bps: id === '*' ? [] : st().bps.filter((b) => b.id !== id) });
}

// ---- running ----

export type StepCmd = 'resume' | 'stepOver' | 'stepInto' | 'stepOut' | 'pause';

export async function step(cmd: StepCmd): Promise<void> {
  const ctx = st().ctx;
  if (!ctx) return;
  await attempt(cmd === 'resume' ? 'Resuming' : cmd === 'pause' ? 'Pausing' : 'Stepping', () =>
    call(`Debugger.${cmd}`, { ctx }),
  );
}

export async function stopScript(ctx: string): Promise<void> {
  const r = await attempt('Stopping the script', () =>
    call<{ stopped: number }>('Debugger.stopScript', { ctx }),
  );
  if (r)
    set({
      note: r.stopped
        ? `Stopped ${r.stopped} call${r.stopped > 1 ? 's' : ''} in ${ctx}.`
        : `Nothing was running in ${ctx}.`,
    });
}

/** The debugger keys while DevTools has the focus: F8 resume, F10 over, F11 into, Shift-F11 out. */
export function debugKey(e: { key: string; shiftKey: boolean; preventDefault(): void }): boolean {
  const cmd: StepCmd | null =
    e.key === 'F8'
      ? 'resume'
      : e.key === 'F10'
        ? 'stepOver'
        : e.key === 'F11'
          ? e.shiftKey
            ? 'stepOut'
            : 'stepInto'
          : null;
  if (!cmd) return false;
  const s = st();
  if (!s.ctx || !s.paused[s.ctx]) return false;
  e.preventDefault();
  void step(cmd);
  return true;
}

// ---- watches ----

export function setWatchExprs(exprs: string[]): void {
  set({ watchExprs: exprs });
  void sendWatches();
}

async function sendWatches(): Promise<void> {
  const { ctx, watchExprs } = st();
  if (!ctx) return;
  const w = await attempt('Setting the watches', () =>
    call<Watch[]>('Debugger.setWatches', { ctx, exprs: watchExprs }),
  );
  if (w && w.length) set({ watches: w });
  else if (w) set({ watches: watchExprs.map((expr) => ({ expr })) });
}

// ---- trace ----

export async function startTrace(): Promise<void> {
  const { kinds, traceFilter } = st();
  const ok = await attempt('Starting the trace', () =>
    call('Trace.start', { kinds, filter: traceFilter.trim() }),
  );
  if (ok !== undefined) set({ tracing: true, traceNote: '' });
}

export async function stopTrace(): Promise<void> {
  await attempt('Stopping the trace', () => call('Trace.stop'));
  set({ tracing: false });
}

/** A trace call with its return: the rows of the trace view. */
export interface TraceRow {
  ev: TraceEvent;
  dur?: number;
  result?: string;
}

/** Pairs each call with its return (by depth and name), in call order. */
export function traceRows(events: TraceEvent[]): TraceRow[] {
  const rows: TraceRow[] = [];
  const open: TraceRow[] = [];
  for (const ev of events) {
    if (ev.phase === 'return') {
      for (let i = open.length - 1; i >= 0; i--) {
        const o = open[i];
        if (o.ev.ctx === ev.ctx && o.ev.name === ev.name && o.ev.depth === ev.depth) {
          o.dur = ev.dur;
          o.result = ev.result;
          open.splice(i, 1);
          break;
        }
      }
      continue;
    }
    const r: TraceRow = { ev };
    rows.push(r);
    if (ev.phase === 'call') open.push(r);
  }
  return rows;
}

// ---- events ----

function upsertContext(c: ContextInfo): void {
  const list = st().contexts;
  const i = list.findIndex((x) => x.id === c.id);
  set({ contexts: i < 0 ? [...list, c] : list.map((x) => (x.id === c.id ? c : x)) });
}

/** Takes one protocol event of the engine the panel looks at. */
export function takeEvent(target: string, method: string, params: unknown): void {
  if (target !== st().target) return;
  switch (method) {
    case 'Context.created':
    case 'Context.changed': {
      const c = params as ContextInfo;
      upsertContext(c);
      if (method === 'Context.created' && !st().ctx) void selectContext(c.id);
      break;
    }
    case 'Context.destroyed': {
      const id = (params as { id: string }).id;
      const paused = { ...st().paused };
      delete paused[id];
      set({ contexts: st().contexts.filter((c) => c.id !== id), paused });
      if (st().ctx === id) set({ ctx: '', scripts: [], script: '', source: null, scopes: [] });
      break;
    }
    case 'Debugger.paused': {
      const p = params as PausedParams;
      set({ paused: { ...st().paused, [p.ctx]: p } });
      consoleLine(`${p.ctx} paused (${p.reason}). Step or resume in Sources, or here: /devtools cont, step, next, out, stop.`);
      if (st().ctx === p.ctx || !st().ctx) {
        if (st().ctx !== p.ctx) set({ ctx: p.ctx });
        void showPause(p);
      }
      break;
    }
    case 'Debugger.resumed': {
      const ctx = (params as { ctx: string }).ctx;
      const paused = { ...st().paused };
      delete paused[ctx];
      set({ paused, ...(st().ctx === ctx ? { scopes: [], frame: 0 } : {}) });
      break;
    }
    case 'Debugger.logpoint': {
      const p = params as LogpointParams;
      if (p.wouldPause && p.frame?.script) {
        set({ would: { ...st().would, [locKey(p.frame.script, p.frame.line, p.frame.row)]: p } });
      }
      break;
    }
    case 'Debugger.stopped': {
      const p = params as { ctx: string; call: string };
      set({ note: `Stopped ${p.call} in ${p.ctx}.` });
      break;
    }
    case 'Debugger.breakpointsChanged':
      set({ bps: (params as Breakpoint[] | null) ?? [] });
      break;
    case 'Trace.event': {
      const t = st().trace;
      const next = t.length >= TRACE_KEEP ? t.slice(t.length - TRACE_KEEP + 1) : t.slice();
      next.push(params as TraceEvent);
      set({ trace: next });
      break;
    }
    case 'Trace.stopped': {
      const reason = (params as { reason?: string })?.reason ?? '';
      set({
        tracing: false,
        traceNote: reason === 'limit' ? 'The trace stopped itself at its limit of events.' : '',
      });
      break;
    }
  }
}

// ---- the Console ----

let lineSeq = 0;

/** A line of the debugger's own in the Console (not one of the hub's: its seq is negative). */
export function consoleLine(text: string, level: 'info' | 'error' = 'info'): void {
  const entry = { seq: --lineSeq, t: Date.now(), level, source: 'debugger', text };
  useDevTools.setState((s) => ({ logs: [...s.logs, entry] }));
}

// ---- DevTools closed and opened again ----

// Nothing may stay stopped with nobody there to see it: closing the tools resumes what is paused
// and sets the breakpoints aside, as a browser does; opening them brings the breakpoints back.

let closedTargets: string[] = [];
let offClosed: (() => void) | null = null;

async function release(): Promise<void> {
  closedTargets = [...new Set(['', st().target])];
  let reopened = false;
  // a Pause asked for and not reached yet stops the next thing that runs: let it go on
  offClosed?.();
  const stop = proto.onEvent((target, method, params) => {
    if (method === 'Debugger.paused')
      void proto.call(target, 'Debugger.resume', { ctx: (params as PausedParams).ctx }).catch(() => undefined);
  });
  offClosed = () => {
    reopened = true;
    stop();
  };
  for (const t of closedTargets) {
    try {
      await proto.call(t, 'Debugger.setBreakpointsActive', { active: false });
      const ctxs = (await proto.call<ContextInfo[]>(t, 'Context.list')) ?? [];
      for (const c of ctxs) if (c.paused) await proto.call(t, 'Debugger.resume', { ctx: c.id });
    } catch {
      /* an engine that is gone, or does not let us debug, holds nothing of ours */
    }
  }
  if (!reopened) set({ paused: {}, scopes: [], frame: 0 });
}

async function reopen(): Promise<void> {
  offClosed?.();
  offClosed = null;
  for (const t of closedTargets) {
    await proto.call(t, 'Debugger.setBreakpointsActive', { active: true }).catch(() => undefined);
  }
  closedTargets = [];
}

useDevTools.subscribe((s, prev) => {
  if (s.popped) used = true;
  const now = s.open || s.popped;
  if (now === (prev.open || prev.popped)) return;
  if (!now && used) void release();
  else if (now && offClosed) void reopen();
});

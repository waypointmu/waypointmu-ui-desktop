// The debug protocol client (waypointmu docs/design/24-execution-contexts.md, section 3): commands
// go out through DebugSend(target, json) ("" = this window's engine, else a squatter id, over its
// link); answers and events come back as the "debug" event, {target, msg}. Shapes follow
// waypointmu/debug/proto.go.
import { dtApi } from '@common/devtools/api';
import type { Result, ScriptError, Value } from '@common/devtools/types';

export interface ProtoError {
  code: string;
  message: string;
}
export interface ProtoMsg {
  id?: number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: ProtoError;
}
export interface DebugOut {
  target: string;
  msg: ProtoMsg;
}

export interface ContextInfo {
  id: string;
  kind: 'tf' | 'extension' | 'user' | 'world' | string;
  name: string;
  world?: string;
  langs: string[];
  state: 'idle' | 'running' | 'paused' | 'stopped' | string;
  paused?: PausedParams | null;
}
export interface Script {
  id: string;
  ctx: string;
  lang: string;
  name: string;
  path?: string;
  lines?: number;
}
export interface Source {
  script: string;
  text?: string;
  rows?: string[];
}
export interface Location {
  script: string;
  line?: number;
  row?: number;
}
export interface Breakpoint {
  id: string;
  ctx?: string;
  location?: Location;
  function?: { lang: string; name: string };
  tfMacro?: { name: string };
  tfCommand?: { name: string };
  condition?: string;
  logMessage?: string;
  hitCondition?: string;
  enabled: boolean;
}
export interface DbgFrame {
  index: number;
  lang: string;
  name?: string;
  script?: string;
  line?: number;
  row?: number;
  stmt?: string;
}
export interface Scope {
  kind: string;
  value: Value;
}
export interface Watch {
  expr: string;
  value?: Value;
  error?: ScriptError;
}
export interface PausedParams {
  ctx: string;
  lang: string;
  reason: string;
  frames: DbgFrame[];
  breakpoints?: string[];
  watches?: Watch[];
}
export interface LogpointParams {
  bp: string;
  ctx: string;
  lang: string;
  text: string;
  frame: DbgFrame;
  wouldPause?: boolean;
  why?: string;
  scopes?: Scope[];
}
export interface TraceEvent {
  ctx: string;
  kind: string;
  phase: 'call' | 'return' | 'instant';
  name: string;
  depth: number;
  t: number;
  dur?: number;
  args?: string;
  result?: string;
  where?: string;
}

export const TRACE_KINDS = ['tf.macro', 'tf.command', 'lua.call', 'js.call', 'engine.call'] as const;

/** A failed command, with the protocol's code. */
export class ProtoFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type EventFn = (target: string, method: string, params: unknown) => void;

let nextId = 0;
const waiting = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
>();
const listeners = new Set<EventFn>();
let off: (() => void) | null = null;

function take(o: DebugOut): void {
  const m = o?.msg;
  if (!m) return;
  if (m.method) {
    for (const f of listeners) f(o.target ?? '', m.method, m.params);
    return;
  }
  const w = m.id !== undefined ? waiting.get(m.id) : undefined;
  if (!w) return;
  waiting.delete(m.id!);
  clearTimeout(w.timer);
  if (m.error) w.reject(new ProtoFailure(m.error.code, m.error.message));
  else w.resolve(m.result);
}

function ensure(): void {
  if (!off) off = dtApi.on('debug', (p) => take(p as DebugOut));
}

/** How long a command waits for its answer. */
export const CALL_TIMEOUT = 30_000;

export const proto = {
  /** Sends a command and waits for its result. */
  call<T = unknown>(target: string, method: string, params?: unknown): Promise<T> {
    ensure();
    const id = ++nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new ProtoFailure('unavailable', `${method}: no answer from the engine`));
      }, CALL_TIMEOUT);
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      dtApi.debugSend(target, JSON.stringify({ id, method, params })).catch((e: unknown) => {
        clearTimeout(timer);
        waiting.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      });
    });
  },
  /** Listens to the protocol's events of every engine. */
  onEvent(fn: EventFn): () => void {
    ensure();
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Tests: forget the subscription and every waiting call. */
  reset(): void {
    off?.();
    off = null;
    for (const w of waiting.values()) clearTimeout(w.timer);
    waiting.clear();
    listeners.clear();
  },
};

/** The engine a window session lives on: "" for this window's own, else the squatter id of an
 * attached engine's session ("@<squatter>/<id>"). */
export function targetOf(session: string): string {
  if (!session.startsWith('@')) return '';
  const i = session.indexOf('/');
  return i > 1 ? session.slice(1, i) : '';
}

export type { Result };

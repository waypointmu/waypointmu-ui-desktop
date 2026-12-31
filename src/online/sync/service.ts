/**
 * Sync as it runs: on sign-in and start, when a chosen file changes, when the window comes to the front
 * and every minute for what other devices did. One pass at a time, quietly; the File Manager shows
 * where things stand.
 */
import { create } from 'zustand';
import { useUi } from '@common/state/stores';
import { useOnline } from '../store';
import { open, rowsOf, stateText, syncPass, unlock, type FileRow, type Saved, type SyncBindings } from './controller';
import { chosen, setRule } from './rules';
import { isStartup } from './scope';

export interface SyncState {
  phase: 'off' | 'signedout' | 'nocap' | 'nokey' | 'locked' | 'ready';
  busy: boolean;
  paused: boolean;
  error: string;
  problems: string[];
  rows: FileRow[];
  conflicts: string[];
  folder: string;
  places: Record<string, string>;
  rules: Record<string, boolean>;
  /** startup files the player is about to tick, waiting for their yes */
  warn: string[];
}

export const useSync = create<SyncState>()(() => ({
  phase: 'off',
  busy: false,
  paused: false,
  error: '',
  problems: [],
  rows: [],
  conflicts: [],
  folder: '',
  places: {},
  rules: {},
  warn: [],
}));

const LOOK = 3000;
const EVERY = 60_000;

const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));

let app: SyncBindings | null = null;
let live: { account: string; keyId: string; saved: Saved } | null = null;
let running: Promise<void> | null = null;
let again = false;

const shown = (saved: Saved): Partial<SyncState> => ({ paused: saved.paused, rules: { ...saved.rules }, conflicts: [...saved.conflicts] });

async function pass(): Promise<void> {
  if (!app) return;
  const o = await open(app);
  if (o.phase !== 'ready') {
    live = null;
    useSync.setState({ phase: o.phase, rows: [], conflicts: [], rules: {}, problems: [], error: '' });
    return;
  }
  if (live?.account !== o.account || live.keyId !== o.keyId) live = { account: o.account, keyId: o.keyId, saved: o.saved };
  const { saved } = live;
  useSync.setState({ phase: 'ready', folder: o.folder, places: o.places, ...shown(saved) });
  if (!saved.paused && Object.values(saved.rules).some(Boolean)) {
    useSync.setState({ busy: true });
    const r = await syncPass(app, o.cipher, saved);
    if (r.conflicts.length) {
      saved.conflicts.push(...r.conflicts);
      useUi.getState().toast('warn', `Cloud sync kept both versions: ${r.conflicts.join(', ')}`);
    }
    if (r.changedHere.some(isStartup)) useUi.getState().toast('info', 'Cloud sync changed a startup file. It takes effect the next time the app starts.');
    useSync.setState({ problems: r.problems });
  }
  const rows = await rowsOf(app, o.cipher, saved);
  // a conflict copy that is gone has been dealt with
  saved.conflicts = saved.conflicts.filter((c) => rows.some((x) => x.path === c && x.local));
  await app.SyncSaveState(stateText(saved));
  useSync.setState({ rows, error: '', ...shown(saved) });
}

/** A pass now, or one more after the pass that is running. */
export function syncSoon(): Promise<void> {
  again = true;
  running ??= (async () => {
    while (again) {
      again = false;
      try {
        await pass();
      } catch (e) {
        useSync.setState({ error: say(e) });
      }
    }
    useSync.setState({ busy: false });
    running = null;
  })();
  return running;
}

async function keep(saved: Saved): Promise<void> {
  useSync.setState(shown(saved));
  await app?.SyncSaveState(stateText(saved));
}

/** The player's Sync / Don't sync. Choosing Sync again also brings back what was deleted here. */
export async function setSync(names: string[], on: boolean): Promise<void> {
  if (!live) return;
  const { saved } = live;
  for (const name of names) setRule(saved.rules, name, on);
  if (on) {
    const here = new Set(useSync.getState().rows.filter((r) => r.local).map((r) => r.path));
    const under = (p: string): boolean => names.some((n) => p === n || n === '' || (n.endsWith('/') && p.startsWith(n)));
    for (const p of [...saved.base.keys()]) if (under(p) && !here.has(p) && chosen(saved.rules, p)) saved.base.delete(p);
  }
  await keep(saved);
  await syncSoon();
}

/** As setSync, but a startup file is ticked only after the player has read what that means. */
export function askSync(names: string[], on: boolean): void {
  const startup = on ? names.filter(isStartup) : [];
  if (startup.length) useSync.setState({ warn: startup });
  const rest = names.filter((n) => !startup.includes(n));
  if (rest.length) void setSync(rest, on);
}

export function answerWarning(yes: boolean): void {
  const { warn } = useSync.getState();
  useSync.setState({ warn: [] });
  if (yes) void setSync(warn, true);
}

export async function setPaused(paused: boolean): Promise<void> {
  if (!live) return;
  live.saved.paused = paused;
  await keep(live.saved);
  if (!paused) await syncSoon();
}

export async function unlockWithPassword(password: string): Promise<void> {
  if (!app) return;
  await unlock(app, password);
  await syncSoon();
}

/** Returns the stop, for tests. */
export function startSync(bindings: SyncBindings): () => void {
  app = bindings;
  live = null;
  let seen: string | null = null;
  let moved = false;
  const watch = async (): Promise<void> => {
    if (!live || live.saved.paused || running) return;
    try {
      const now = await bindings.SyncStamp();
      if (seen !== null && now !== seen) moved = true;
      else if (moved) {
        moved = false; // it has stopped changing
        void syncSoon();
      }
      seen = now;
    } catch {
      /* the next look sees it */
    }
  };
  const front = (): void => void syncSoon();
  const fast = setInterval(() => void watch(), LOOK);
  const slow = setInterval(front, EVERY);
  window.addEventListener('focus', front);
  window.addEventListener('online', front);
  const signedIn = useOnline.subscribe((s, was) => {
    if (s.signedIn !== was.signedIn || s.signingIn !== was.signingIn) {
      if (!s.signedIn) live = null;
      void syncSoon();
    }
  });
  void syncSoon();
  return () => {
    clearInterval(fast);
    clearInterval(slow);
    window.removeEventListener('focus', front);
    window.removeEventListener('online', front);
    signedIn();
    app = null;
    live = null;
  };
}

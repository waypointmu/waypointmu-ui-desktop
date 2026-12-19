// SPDX-License-Identifier: GPL-3.0-or-later
//
// "Is this game the one existing/ came from?" A quiet, read-only probe that runs once when a game with no baseline is bound:
// gmpp reads a bounded sample of the objects existing/ names (paced to the account's limit, cancellable, in the background)
// and compares each attribute with existing/. The answer is kept in memory per project (so the Game tab, the chip's tooltip,
// the sync line and the Upload dialog read the same one) and, as derived data, in the editor's cache (kind "recognise", per
// game) so it survives a restart. Read back it is worded as an earlier session's and called stale when the project's files
// changed since or it is older than 24 hours. Nothing is written to the game or the project until the person clicks.
import { useEffect, useSyncExternalStore } from 'react';
import type { GmppBridge } from '../gmppBridge';
import type { GmppProgress, GmppRecognition, GmppSession } from '../gmppTypes';
import { bindingKey, type GameBinding } from './binding';
import { fingerprintOf, gameKey } from './checkCache';
import { STALE_HOURS, ago } from './syncStore';
import { sayError } from './shared';

export const RECOGNISE_KIND = 'recognise';
const SCHEMA = 1;

export interface RecogRecord {
  /** the connection and the game it was made on (host:port, else the world's name) */
  session: string;
  game: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  rec?: GmppRecognition;
  at: number;
  /** read back from the cache: made in an earlier session */
  restored?: { filesChanged: boolean };
  message?: string;
  progress?: GmppProgress | null;
  jobId?: string;
}

const states = new Map<string, RecogRecord | null>();
const listeners = new Set<() => void>();
/** project, connection and game pairs whose probe was looked for already (once per run of the app) */
export const recogniseTried = new Set<string>();
const emit = (): void => listeners.forEach((f) => f());

export const recogniseOf = (root: string, dir: string): RecogRecord | null => states.get(bindingKey(root, dir)) ?? null;
export const forgetRecognise = (): void => (states.clear(), recogniseTried.clear(), emit());
const put = (root: string, dir: string, r: RecogRecord | null): void => (states.set(bindingKey(root, dir), r), emit());

export function useRecognition(root: string, dir: string): RecogRecord | null {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => recogniseOf(root, dir),
  );
}

/** The record is for this game (and not another one the project was bound to before). */
export const recogFor = (r: RecogRecord | null, session: Pick<GmppSession, 'id' | 'name' | 'host' | 'port'> | null): RecogRecord | null => (r && session && r.game === gameKey(session) ? r : null);

export type RecogStale = 'files' | 'old' | null;
export function recogStaleness(r: Pick<RecogRecord, 'at' | 'restored'>, now = Date.now()): RecogStale {
  if (!r.restored) return null;
  if (r.restored.filesChanged) return 'files';
  return now - r.at > STALE_HOURS * 3600_000 ? 'old' : null;
}

interface Stored {
  v: number;
  takenAt: number;
  game: { key: string };
  fingerprint: string;
  rec: GmppRecognition;
}

async function save(bridge: GmppBridge, root: string, dir: string, session: GmppSession, at: number, fingerprint: string, rec: GmppRecognition): Promise<void> {
  if (!fingerprint) return;
  const v: Stored = { v: SCHEMA, takenAt: at, game: { key: gameKey(session) }, fingerprint, rec };
  try {
    await bridge.cachePut(root, dir, RECOGNISE_KIND, gameKey(session), v);
  } catch {
    /* the cache is optional */
  }
}

async function load(bridge: GmppBridge, root: string, dir: string, session: GmppSession): Promise<{ at: number; rec: GmppRecognition; filesChanged: boolean } | null> {
  try {
    const key = gameKey(session);
    const r = await bridge.cacheGet(root, dir, RECOGNISE_KIND, key);
    const v = r.found ? (r.payload as Partial<Stored> | undefined) : undefined;
    if (!v || v.v !== SCHEMA || v.game?.key !== key || typeof v.takenAt !== 'number' || !v.fingerprint || !v.rec || !['original', 'close', 'other'].includes(v.rec.class)) return null;
    const now = await fingerprintOf(bridge, root, dir);
    return { at: v.takenAt, rec: v.rec, filesChanged: now !== '' && now !== v.fingerprint };
  } catch {
    return null;
  }
}

/** Runs the probe on this connection (cancellable with cancelRecognise); keeps the answer in memory and in the cache. */
export async function runRecognise(bridge: GmppBridge, root: string, dir: string, session: GmppSession): Promise<void> {
  const cur = recogniseOf(root, dir);
  if (cur?.status === 'running') return;
  const id = bridge.newId();
  const game = gameKey(session);
  put(root, dir, { session: session.id, game, status: 'running', at: Date.now(), jobId: id, progress: null });
  const off = bridge.onProgress((p) => {
    const r = recogniseOf(root, dir);
    if (p.id !== id || !r || r.status !== 'running') return;
    put(root, dir, { ...r, progress: r.progress && (p.at < r.progress.at || (p.phase === r.progress.phase && p.done < r.progress.done)) ? r.progress : p });
  });
  try {
    const fp = await fingerprintOf(bridge, root, dir);
    const r = await bridge.recognise({ root, dir, id, session: session.id });
    const at = Date.now();
    if (r.recognition && r.status === 'done') {
      put(root, dir, { session: session.id, game, status: 'done', rec: r.recognition, at });
      void save(bridge, root, dir, session, at, fp, r.recognition);
    } else
      put(root, dir, { session: session.id, game, status: r.status === 'cancelled' ? 'cancelled' : 'error', at, message: r.status === 'cancelled' ? 'Stopped. Nothing was changed.' : (r.error ?? 'The game could not be read.') });
  } catch (e) {
    put(root, dir, { session: session.id, game, status: 'error', at: Date.now(), message: sayError(e) });
  } finally {
    off();
  }
}

export function cancelRecognise(bridge: GmppBridge, root: string, dir: string): void {
  const r = recogniseOf(root, dir);
  if (r?.status === 'running' && r.jobId) void bridge.cancel(r.jobId).catch(() => undefined);
}

/**
 * When a game with no baseline is bound (and connected) and the baseline binding is done: puts back the probe kept for this
 * project and game, else runs it, once per run of the app. A game that has a baseline is not probed.
 */
export function useRecogniser(bridge: GmppBridge, root: string, dir: string, live: boolean, binding: Pick<GameBinding, 'status' | 'session'>, hasBaseline: boolean, bound: boolean): void {
  const s = binding.status === 'bound' ? binding.session : null;
  const key = s ? gameKey(s) : '';
  const id = s?.id ?? '';
  useEffect(() => {
    if (!live || !s || hasBaseline || !bound) return;
    const k = `${bindingKey(root, dir)}|${s.id}|${key}`;
    if (recogniseTried.has(k)) return;
    recogniseTried.add(k);
    if (recogFor(recogniseOf(root, dir), s)) return;
    let late = false;
    void load(bridge, root, dir, s).then((c) => {
      if (late) return recogniseTried.delete(k);
      if (c) put(root, dir, { session: s.id, game: key, status: 'done', rec: c.rec, at: c.at, restored: { filesChanged: c.filesChanged } });
      else void runRecognise(bridge, root, dir, s);
    });
    return () => void (late = true);
  }, [bridge, root, dir, live, id, key, hasBaseline, bound]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- the words

const pl = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

export type Target = 'good' | 'warn' | 'bad';
export interface RecogWords {
  /** one plain sentence for the Next line and the Baseline section */
  line: string;
  /** the primary action, when there is one */
  primary: 'use' | 'again' | null;
  /** is it a good game to upload to */
  target: Target;
  /** a short header for the Upload dialog */
  uploadHead: string;
  /** one line for the chip's tooltip */
  tip: string;
}

export function recogWords(r: RecogRecord, now = Date.now()): RecogWords | null {
  if (r.status === 'running') {
    const p = r.progress;
    return { line: p && p.total > 0 ? `Looking at the game: ${Math.min(p.done, p.total)} of ${p.total} objects read...` : 'Looking at the game to see whether it is the one existing/ came from...', primary: null, target: 'warn', uploadHead: '', tip: 'Looking at the game to see whether it matches existing/...' };
  }
  if (r.status !== 'done' || !r.rec) return null;
  const c = r.rec;
  const st = recogStaleness(r, now);
  const when = r.restored ? ` (read ${ago(r.at, now)}, in an earlier session)` : '';
  if (st) {
    return {
      line: `An earlier look at this game${when} is stale: ${st === 'files' ? 'your files changed since' : `it is older than ${STALE_HOURS} hours`}. Look again.`,
      primary: 'again',
      target: 'warn',
      uploadHead: 'Not checked against existing/ lately',
      tip: 'An earlier look at this game is stale. Open the Game tab to look again.',
    };
  }
  const n = `${c.identical} of ${pl(c.total, 'attribute')}`;
  switch (c.class) {
    case 'original':
      return {
        line: `This game matches your existing/ files: it looks like the original database (${n} identical in ${pl(c.sampled, 'object')} looked at). That makes it a good game to upload your new code to.${when}`,
        primary: 'use',
        target: 'good',
        uploadHead: 'Good upload target: it matches existing/',
        tip: `Matches existing/: looks like the original database (${n} identical). A good game to upload to.`,
      };
    case 'close':
      return {
        line: `The game has changed since existing/ was taken: ${pl(c.differingTotal, 'attribute')} differ (${n} identical). You can still use existing/ as its baseline; Check for changes then shows what is different.${when}`,
        primary: 'use',
        target: 'warn',
        uploadHead: `Close to existing/, but ${pl(c.differingTotal, 'attribute')} differ: uploading replaces the game's changes`,
        tip: `Close to existing/: ${pl(c.differingTotal, 'attribute')} differ. Uploading replaces the game's changes.`,
      };
    default:
      return {
        line: `This does not look like the game existing/ came from: only ${n} match and ${c.found} of ${pl(c.sampled, 'object')} were found.${when} Match the game to the project, or create a baseline from the game.`,
        primary: null,
        target: 'bad',
        uploadHead: "Not the game existing/ came from: uploading would replace this game's own code",
        tip: 'Does not look like the game existing/ came from.',
      };
  }
}

/** What the next-step line says while the game has no baseline and was looked at, or null to say the usual. */
export function recogNextText(r: RecogRecord | null, now = Date.now()): string | null {
  if (!r) return null;
  const w = recogWords(r, now);
  if (!w) return null;
  if (w.primary === 'use' && r.rec?.class === 'original') return `${w.line} Use it as this game's baseline.`;
  if (r.rec?.class === 'close' && w.primary === 'use') return `${w.line}`;
  return w.line;
}

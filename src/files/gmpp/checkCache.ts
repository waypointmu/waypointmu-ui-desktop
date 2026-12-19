// SPDX-License-Identifier: GPL-3.0-or-later
//
// The last "Check for changes" of a project and game, kept in the editor's cache so it is still there after the app is
// restarted. It is derived data: it lives outside the project (never in the project or in .murcs), is the last result only,
// and is rebuilt by checking again. What is stored, per project and game: the result, when it was taken, the game it was
// taken on (host:port, or the world's name) and a fingerprint of what it was computed from (the tracked objects, the
// defines and the text of every project file). Read back, it is worded as an earlier session's, and as stale when the
// fingerprint no longer matches or it is old (syncStore.ts). Every call here is best effort: a cache that cannot be read or
// written is the same as no cache.
import { useEffect } from 'react';
import type { GmppBridge } from '../gmppBridge';
import type { GmppSession, GmppStandingResult } from '../gmppTypes';
import { bindingKey, hostPort, worldName, type GameBinding } from './binding';
import { recordRestored, restoreTried, syncOf } from './syncStore';

export const CHECK_KIND = 'check';
const SCHEMA = 1;

/** Who a check was made against: host:port, else the world's name. A different identity is a different game. */
export const gameKey = (s: Pick<GmppSession, 'name' | 'host' | 'port'>): string => hostPort(s) || worldName(s);

interface Stored {
  v: number;
  takenAt: number;
  game: { key: string; world: string };
  fingerprint: string;
  result: GmppStandingResult;
}

/** What the project's files are now (a hash), or '' when it cannot be told. */
export async function fingerprintOf(bridge: GmppBridge, root: string, dir: string): Promise<string> {
  try {
    return (await bridge.cacheFingerprint(root, dir)) || '';
  } catch {
    return '';
  }
}

/** Keeps a finished check. Without a fingerprint the check cannot be vouched for later, so it is not kept. */
export async function saveCheck(bridge: GmppBridge, root: string, dir: string, session: GmppSession, takenAt: number, fingerprint: string, result: GmppStandingResult): Promise<void> {
  if (!fingerprint || result.status !== 'done' || !result.report) return;
  const v: Stored = { v: SCHEMA, takenAt, game: { key: gameKey(session), world: worldName(session) }, fingerprint, result };
  try {
    await bridge.cachePut(root, dir, CHECK_KIND, gameKey(session), v);
  } catch {
    /* the cache is optional */
  }
}

/** The kept check of this project on this game, with whether the project's files are still what they were, or null. */
export async function loadCheck(bridge: GmppBridge, root: string, dir: string, session: GmppSession): Promise<{ at: number; result: GmppStandingResult; filesChanged: boolean } | null> {
  try {
    const key = gameKey(session);
    const r = await bridge.cacheGet(root, dir, CHECK_KIND, key);
    const v = r.found ? (r.payload as Partial<Stored> | undefined) : undefined;
    if (!v || v.v !== SCHEMA || v.game?.key !== key || typeof v.takenAt !== 'number' || !v.fingerprint || !v.result || v.result.status !== 'done' || !v.result.report) return null;
    const now = await fingerprintOf(bridge, root, dir);
    return { at: v.takenAt, result: v.result, filesChanged: now !== '' && now !== v.fingerprint };
  } catch {
    return null;
  }
}

/** When a game is bound (and connected), puts back the check kept for this project and game, once per run of the app. */
export function useRestoredCheck(bridge: GmppBridge, root: string, dir: string, live: boolean, binding: Pick<GameBinding, 'status' | 'session'>): void {
  const s = binding.status === 'bound' ? binding.session : null;
  const id = s?.id ?? '';
  const key = s ? gameKey(s) : '';
  useEffect(() => {
    if (!live || !s) return;
    const k = `${bindingKey(root, dir)}|${s.id}|${key}`;
    if (restoreTried.has(k)) return;
    restoreTried.add(k);
    if (syncOf(root, dir).check?.session === s.id) return; // a check of this session is there already
    let late = false;
    void loadCheck(bridge, root, dir, s).then((c) => {
      if (late) return restoreTried.delete(k);
      if (c) recordRestored(root, dir, s.id, { at: c.at, outcome: { kind: 'result', r: c.result }, filesChanged: c.filesChanged });
    });
    return () => void (late = true);
  }, [bridge, root, dir, live, id, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

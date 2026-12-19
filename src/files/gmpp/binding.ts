// SPDX-License-Identifier: GPL-3.0-or-later
//
// The game binding: a project (its root and folder) is bound to ONE of the game connections the player has open, and
// everything game-facing follows it: Upload, Check for changes, Sync, verify. The binding is kept in memory for the
// session, per project; across a restart it is only the game profile (matched by the world's name), so that when the
// player connects again the project binds to the one open connection that matches. A bound connection that closes
// leaves the project bound but "gone": the game actions say so instead of failing.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { GmppBridge } from '../gmppBridge';
import type { GmppGameProfile, GmppSession } from '../gmppTypes';
import { sayError } from './shared';

/** The name to show for a connection: the world's name, never "unnamed1". */
export function worldName(s: Pick<GmppSession, 'name' | 'host' | 'port'>): string {
  const n = (s.name ?? '').trim();
  // a quick connect is named by its address, "host:port"; one that arrives as "host,port" reads the same
  if (/^[^\s,:]+,\d{1,5}$/.test(n)) return n.replace(',', ':');
  if (n && !/^unnamed\d*$/i.test(n)) return n;
  if (s.host) return s.port ? `${s.host}:${s.port}` : s.host;
  return 'a game';
}

/** host:port of a connection, for the line under its name. */
export const hostPort = (s: Pick<GmppSession, 'host' | 'port'>): string => (s.host ? (s.port ? `${s.host}:${s.port}` : s.host) : '');

const slug = (t: string): string => t.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');

/** Is the connection named by its address (a quick connect that was not named)? */
const byAddress = (s: Pick<GmppSession, 'name' | 'host' | 'port'>): boolean => !!s.host && worldName(s) === hostPort(s);
/** the profile id a connection had while it was named by its address: a connection that is named later (Name this game...) keeps it, so its baseline and profile stay with the game */
const addressIds = new Map<string, string>();

/** The game profile id of a connection: the world's name as an id (the same world always gives the same id). A connection opened by address and named while open keeps the id of its address. */
export function profileIdOf(s: Pick<GmppSession, 'name' | 'host' | 'port'> & { id?: string }): string {
  const id = slug(worldName(s)) || 'game';
  if (s.id) {
    if (byAddress(s)) addressIds.set(s.id, id);
    else return addressIds.get(s.id) ?? id;
  }
  return id;
}

/** The profile an upload to this connection uses: the one the project already has for it, else a new one derived from the world. */
export function profileFor(s: Pick<GmppSession, 'name' | 'host' | 'port'>, games: GmppGameProfile[]): { profile: GmppGameProfile; existing: boolean } {
  const id = profileIdOf(s);
  const have = games.find((g) => g.id === id);
  return have ? { profile: have, existing: true } : { profile: { v: 1, id, name: worldName(s), role: 'test' }, existing: false };
}

/** Why a connection cannot be sent to, or null when it can. */
export function whyNot(s: GmppSession): string | null {
  if (s.state === 'connected') return null;
  if (s.state === 'connecting') return 'still connecting';
  if (s.state === 'ended') return 'the connection has ended';
  return `not connected (${s.state})`;
}

// ---- the bindings of this run of the app, by project

const bound = new Map<string, string | null>();
/** the open connections as last seen, by project: every user of a project's binding sees the same list */
interface Seen {
  sessions: GmppSession[] | null;
  front: string | null;
  error: string | null;
}
const NONE: Seen = { sessions: null, front: null, error: null };
const seen = new Map<string, Seen>();
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((f) => f());
export const bindingKey = (root: string, dir: string): string => `${root}|${dir === '' ? '.' : dir}`;
export const forgetBindings = (): void => (bound.clear(), seen.clear(), emit());
export const peekBinding = (key: string): string | null | undefined => bound.get(key);

export type BindingStatus = 'none' | 'bound' | 'connecting' | 'gone';

export interface GameBinding {
  /** the connections the player has open (null until the first answer) */
  sessions: GmppSession[] | null;
  /** the one in front */
  front: string | null;
  error: string | null;
  /** the id this project is bound to (null: none) */
  boundId: string | null;
  /** the connection that id is, while it is open */
  session: GmppSession | null;
  status: BindingStatus;
  bind(id: string | null): void;
  refresh(identify?: boolean): Promise<GmppSession[]>;
}

/** The binding of a project, and the open connections it can be moved to. */
export function useGameBinding(bridge: GmppBridge, root: string, dir: string, live: boolean, game?: string): GameBinding {
  const key = bindingKey(root, dir);
  const id = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => bound.get(key),
  );
  const list = useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => seen.get(key) ?? NONE,
  );
  const setList = (next: Seen | ((l: Seen) => Seen)): void => {
    const was = seen.get(key) ?? NONE;
    const now = typeof next === 'function' ? next(was) : next;
    // the same answer again is no news: nothing re-renders for it (a poll every 5 s must not stir the screen)
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    seen.set(key, now);
    emit();
  };
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const refresh = useCallback(
    async (identify = false): Promise<GmppSession[]> => {
      if (!live) return [];
      try {
        const r = await bridge.sessionList({ identify });
        if (alive.current) setList({ sessions: r.sessions, front: r.current, error: null });
        return r.sessions;
      } catch (e) {
        if (alive.current) setList((l) => ({ sessions: l.sessions ?? [], front: null, error: sayError(e) }));
        return [];
      }
    },
    [bridge, live, key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useEffect(() => {
    if (!live) return;
    void refresh();
    // the player opens and closes worlds while this is on screen
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [refresh, live]);

  // a project that was never bound finds its connection again by its game profile, or takes the only open game
  const tried = useRef(false);
  useEffect(() => {
    if (!live || id !== undefined || !list.sessions || tried.current || !list.sessions.length) return;
    tried.current = true;
    void bridge
      .gamesList(root, dir)
      .catch(() => [] as GmppGameProfile[])
      .then((games) => {
        const ids = new Set([...games.map((g) => g.id), ...(game ? [game] : [])]);
        const usable = list.sessions!.filter((s) => whyNot(s) === null);
        const match = usable.filter((s) => ids.has(profileIdOf(s)));
        // the connection its game profile names, else the only one there is; with several, the player picks
        const one = match.length === 1 ? match[0] : match.length === 0 && usable.length === 1 ? usable[0] : null;
        if (one && !bound.has(key)) (bound.set(key, one.id), emit());
      });
  }, [live, id, list.sessions, bridge, root, dir, key, game]);

  const boundId = id ?? null;
  const session = boundId ? (list.sessions?.find((s) => s.id === boundId) ?? null) : null;
  const status: BindingStatus = !boundId ? 'none' : !session || session.state === 'ended' ? 'gone' : session.state === 'connected' ? 'bound' : 'connecting';
  return {
    ...list,
    boundId,
    session,
    status,
    bind: (next) => (bound.set(key, next), emit()),
    refresh,
  };
}

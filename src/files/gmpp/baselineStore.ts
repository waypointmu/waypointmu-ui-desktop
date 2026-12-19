// SPDX-License-Identifier: GPL-3.0-or-later
//
// What the project's existing/ folder shows, kept in memory by project (root and folder) so that the notice, the Game tab's
// Baseline section, the project outline and the editor's warning all read the same answer. existing/ is the working view
// of ONE game's baseline: the store holds the baseline of every game, binding the project to a game swaps the folder.
import { useSyncExternalStore } from 'react';
import type { GmppBridge } from '../gmppBridge';
import type { GmppBaselineGame, GmppBaselineStatus, GmppBindBaselineResult, GmppSession } from '../gmppTypes';
import { bindingKey, profileIdOf, worldName } from './binding';
import { sayError } from './shared';

/** The one small notice: what a bind did, or what it needs from the player. */
export interface BaselineNotice {
  kind: 'switched' | 'none' | 'choice' | 'info' | 'error';
  text: string;
  /** the game the notice is about: "Create baseline for ..." is offered for it */
  game?: string;
  /** the files of the earlier game that were edited by hand (kind choice) */
  edited?: string[];
}

export interface BaselineState {
  status: GmppBaselineStatus | null;
  /** what the store holds for the game the project is bound to */
  game: GmppBaselineGame | null;
  /** the project has a store */
  store: boolean;
  notice: BaselineNotice | null;
  busy: boolean;
  /** the game id the last bind was made for (so that a poll that sees the same binding does not bind again) */
  lastBound: string | null;
}

const EMPTY: BaselineState = { status: null, game: null, store: false, notice: null, busy: false, lastBound: null };
const states = new Map<string, BaselineState>();
const listeners = new Set<() => void>();

export const baselineOf = (root: string, dir: string): BaselineState => states.get(bindingKey(root, dir)) ?? EMPTY;
export const forgetBaselines = (): void => (states.clear(), listeners.forEach((f) => f()));

function put(root: string, dir: string, patch: Partial<BaselineState>): void {
  const k = bindingKey(root, dir);
  const was = states.get(k) ?? EMPTY;
  const now = { ...was, ...patch };
  if (JSON.stringify(was) === JSON.stringify(now)) return;
  states.set(k, now);
  listeners.forEach((f) => f());
}

export function useBaseline(root: string, dir: string): BaselineState {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => baselineOf(root, dir),
  );
}

/** Shows a notice (a bar above the Game tab). */
export const setNotice = (root: string, dir: string, notice: BaselineNotice | null): void => put(root, dir, { notice });
export const dismissNotice = (root: string, dir: string): void => put(root, dir, { notice: null });

/** The name to show for a game id of the store. */
export const gameName = (id: string, sessions?: Pick<GmppSession, 'name' | 'host' | 'port'>[] | null): string => {
  const s = sessions?.find((x) => profileIdOf(x) === id);
  return s ? worldName(s) : id;
};

/** Reads which game the folder shows, and what the store holds for `game`. */
export async function refreshBaseline(bridge: GmppBridge, root: string, dir: string, game?: string | null): Promise<BaselineState> {
  try {
    const r = await bridge.baselineStatus(root, dir, game ?? undefined);
    put(root, dir, { status: r.status, store: r.store, game: r.game ?? null });
  } catch {
    // a host without the baseline calls: the project looks as it did
  }
  return baselineOf(root, dir);
}

export interface BindEnv {
  bridge: GmppBridge;
  root: string;
  dir: string;
  sessions?: GmppSession[] | null;
  /** files were changed by the swap: the File Manager lists them again and reloads the open ones */
  onFilesChanged(): void;
}

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The words of a bind's outcome, or null when there is nothing to say. */
export function sayBind(r: GmppBindBaselineResult, game: string, sessions?: GmppSession[] | null): BaselineNotice | null {
  const name = gameName(game, sessions);
  switch (r.outcome) {
    case 'switched':
    case 'created': {
      const prev = r.previous && r.previous !== game && r.savedPrevious ? `; saved ${gameName(r.previous, sessions)}'s` : '';
      const kept = r.keptSnapshot ? ' Your edits are kept as a new snapshot.' : '';
      return { kind: 'switched', game, text: `Switched baseline to ${name}: ${plural(r.files, 'file')}${prev}.${kept}` };
    }
    case 'no-baseline':
      return { kind: 'none', game, text: `${name} has no baseline yet. existing/ still shows ${gameName(r.shown ?? '', sessions)}.` };
    case 'needs-choice':
      return {
        kind: 'choice',
        game,
        edited: r.edited ?? [],
        text: `${plural((r.edited ?? []).length, 'file')} in existing/ ${(r.edited ?? []).length === 1 ? 'was' : 'were'} edited by hand. It is the baseline of ${gameName(r.previous ?? '', sessions)}.`,
      };
    default:
      return null;
  }
}

/** Binds the folder to the game: saves the earlier game's baseline, writes this game's, and puts its defines in force. */
export async function bindBaseline(e: BindEnv, game: string, edited?: 'keep' | 'discard'): Promise<GmppBindBaselineResult | null> {
  put(e.root, e.dir, { busy: true });
  try {
    const r = await e.bridge.baselineBind(e.root, e.dir, game, edited);
    const notice = sayBind(r, game, e.sessions);
    put(e.root, e.dir, { notice: notice ?? (baselineOf(e.root, e.dir).notice?.kind === 'error' ? null : baselineOf(e.root, e.dir).notice), lastBound: game });
    if ((r.defines ?? []).length > 0 && (r.outcome === 'switched' || r.outcome === 'unchanged')) await e.bridge.optionsSet(e.root, e.dir, { defines: r.defines ?? [] }).catch(() => undefined);
    if ((r.written ?? []).length + (r.removed ?? []).length > 0) e.onFilesChanged();
    await refreshBaseline(e.bridge, e.root, e.dir, game);
    return r;
  } catch (err) {
    put(e.root, e.dir, { notice: { kind: 'error', text: sayError(err), game } });
    return null;
  } finally {
    put(e.root, e.dir, { busy: false });
  }
}

/** Reads the project's objects from the bound game and makes them its baseline (Create, and Refresh when it has one). */
export async function createBaseline(e: BindEnv, session: GmppSession, edited?: 'keep' | 'discard'): Promise<boolean> {
  const game = profileIdOf(session);
  put(e.root, e.dir, { busy: true, notice: null });
  try {
    const r = await e.bridge.baselineCreate({ root: e.root, dir: e.dir, session: session.id, game, ...(edited ? { edited } : {}) });
    const c = r.created;
    if (!c) {
      put(e.root, e.dir, { notice: { kind: 'error', game, text: r.error ?? 'The baseline could not be made.' } });
      return false;
    }
    if (c.bind?.outcome === 'needs-choice') {
      put(e.root, e.dir, { notice: sayBind(c.bind, game, e.sessions) });
      return false;
    }
    const base = sayBind(c.bind ?? { outcome: 'switched', files: 0, hasBaseline: true, previous: undefined }, game, e.sessions);
    const changed = c.diff ? ` ${plural(c.diff.changed.length, 'object')} changed, ${plural(c.diff.added.length, 'object')} added since the last snapshot.` : '';
    const lost = (c.problems ?? []).length ? ` ${plural(c.problems!.length, 'problem')} reading the game.` : '';
    put(e.root, e.dir, { notice: { kind: 'switched', game, text: `${c.refresh ? 'Refreshed' : 'Created'} the baseline of ${gameName(game, e.sessions)}: ${plural(c.fetched, 'object')} read.${changed}${lost}${base && !c.refresh ? ' ' + base.text : ''}`.trim() }, lastBound: game });
    if ((c.bind?.written ?? []).length + (c.bind?.removed ?? []).length > 0) e.onFilesChanged();
    await refreshBaseline(e.bridge, e.root, e.dir, game);
    return true;
  } catch (err) {
    put(e.root, e.dir, { notice: { kind: 'error', game, text: sayError(err) } });
    return false;
  } finally {
    put(e.root, e.dir, { busy: false });
  }
}

/** Puts hand-edited files back. */
export async function restoreBaseline(e: BindEnv, files?: string[]): Promise<number> {
  put(e.root, e.dir, { busy: true });
  try {
    const done = await e.bridge.baselineRestore(e.root, e.dir, files);
    if (done.length > 0) e.onFilesChanged();
    await refreshBaseline(e.bridge, e.root, e.dir, baselineOf(e.root, e.dir).game?.id);
    put(e.root, e.dir, { notice: { kind: 'info', text: done.length === 0 ? 'Nothing to restore.' : `Restored ${plural(done.length, 'file')} of existing/.` } });
    return done.length;
  } catch (err) {
    put(e.root, e.dir, { notice: { kind: 'error', text: sayError(err) } });
    return 0;
  } finally {
    put(e.root, e.dir, { busy: false });
  }
}

/** Is this project file (project-relative) one of the files of existing/ that was edited by hand? */
export function editedBaselineFile(s: BaselineState, rel: string): boolean {
  const st = s.status;
  return !!st?.labeled && [...(st.edited ?? [])].includes(rel);
}

/** The calm warning the editor shows on a file of existing/ that was edited by hand (null: it is as it was written). */
export function baselineFinding(root: string, dir: string, rel: string): { severity: 'warning'; message: string; line: number } | null {
  const s = baselineOf(root, dir);
  if (!editedBaselineFile(s, rel)) return null;
  return {
    severity: 'warning',
    line: 1,
    message: `This file was edited by hand. ${rel.split('/')[0]}/ is the baseline of ${s.status?.game ?? 'the game'} and is made again from the store: write your changes in changes/, or restore this file in the Game tab (Baseline > Restore).`,
  };
}

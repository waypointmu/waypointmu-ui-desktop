// SPDX-License-Identifier: GPL-3.0-or-later
//
// The baseline follows the Game chip. When the project is bound to a game (or moved to another), existing/ is made to show
// that game's baseline, and a small notice says what happened: it never blocks, it never asks when nothing is at stake.
// Hand edits of the game being left are the one thing it asks about (keep them as a new snapshot, or discard them);
// a game with no baseline yet gets one line and a button.
import { useEffect, useRef } from 'react';
import { shown } from '@common/files';
import { useGameBinding, profileIdOf } from './binding';
import { bindBaseline, createBaseline, dismissNotice, refreshBaseline, useBaseline, type BindEnv } from './baselineStore';
import { useGmppEnv } from './shared';
import { useRecogniser } from './recogniseStore';

/** Follows the binding of the project: a bound (connected) game binds the folder to its baseline. Renders the notice. */
export function BaselineNotice({ live, readOnly, onFilesChanged }: { live: boolean; readOnly: boolean; onFilesChanged(): void }) {
  const { bridge, root, dir } = useGmppEnv();
  const binding = useGameBinding(bridge, root, dir, live);
  const b = useBaseline(root, dir);
  const session = binding.status === 'bound' ? binding.session : null;
  const game = session ? profileIdOf(session) : null;
  const filesChanged = useRef(onFilesChanged);
  filesChanged.current = onFilesChanged;
  const env = (): BindEnv => ({ bridge, root, dir, sessions: binding.sessions, onFilesChanged: () => filesChanged.current() });

  // what the folder shows, once: even with no game bound, existing/ says which game it is the baseline of
  useEffect(() => {
    if (live) void refreshBaseline(bridge, root, dir, game);
  }, [bridge, root, dir, live, game]);
  // the binding moved to a game (or to another): the folder follows it
  useEffect(() => {
    if (!live || readOnly || !game || b.lastBound === game || b.busy) return;
    void bindBaseline(env(), game);
  }, [live, readOnly, game, b.lastBound]); // eslint-disable-line react-hooks/exhaustive-deps

  // a game with no baseline: is it the one existing/ came from? A quiet read-only look, once per bind
  useRecogniser(bridge, root, dir, live, binding, !!b.game?.hasBaseline, !!game && b.lastBound === game && !b.busy && b.status !== null);

  const n = b.notice;
  if (!n) return null;
  return (
    <div className={`wpg-baseline-notice wpg-bn-${n.kind}`} role={n.kind === 'error' || n.kind === 'choice' ? 'alert' : 'status'} aria-label="Baseline">
      <span>{shown(n.text)}</span>
      {n.kind === 'none' && session && game && !readOnly && (
        <button type="button" disabled={b.busy} onClick={() => void createBaseline(env(), session)}>
          Create baseline for {shown(session.name || game)}
        </button>
      )}
      {n.kind === 'choice' && game && (
        <>
          <button type="button" disabled={b.busy} onClick={() => void bindBaseline(env(), game, 'keep')}>
            Keep my edits as a new snapshot
          </button>
          <button type="button" disabled={b.busy} onClick={() => void bindBaseline(env(), game, 'discard')}>
            Discard
          </button>
          <button type="button" disabled={b.busy} onClick={() => dismissNotice(root, dir)}>
            Not now
          </button>
        </>
      )}
      {n.kind !== 'choice' && (
        <button type="button" className="wpg-bn-x" aria-label="Dismiss" onClick={() => dismissNotice(root, dir)}>
          {'\u00d7'}
        </button>
      )}
    </div>
  );
}

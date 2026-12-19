// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Game tab's "Baseline" section: which game existing/ shows, when its snapshot was taken and how many files it has,
// Create (or Refresh) baseline for the game the project is bound to, Compare with the previous snapshot, and the files of
// existing/ that were edited by hand with Restore. Quiet by default: one line, and the buttons.
import { useState } from 'react';
import { shown } from '@common/files';
import type { GmppSession, GmppSnapshotDiff } from '../gmppTypes';
import { createBaseline, gameName, refreshBaseline, restoreBaseline, setNotice, useBaseline, type BindEnv } from './baselineStore';
import { cancelRecognise, recogFor, recogWords, runRecognise, useRecognition } from './recogniseStore';
import { profileIdOf, worldName } from './binding';
import { sayError, useGmppEnv } from './shared';

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;

/** A snapshot time as the person reads it. */
export function when(t?: string): string {
  if (!t) return 'at an unknown time';
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? t : d.toLocaleString();
}

export interface BaselinePanelProps {
  /** the connection the project is bound to (a connected one), or null */
  session: GmppSession | null;
  sessions: GmppSession[] | null;
  readOnly: boolean;
  /** another game action is running */
  busy: boolean;
  onFilesChanged(): void;
}

export function BaselinePanel({ session, sessions, readOnly, busy, onFilesChanged }: BaselinePanelProps) {
  const { bridge, root, dir } = useGmppEnv();
  const b = useBaseline(root, dir);
  const [diff, setDiff] = useState<GmppSnapshotDiff | null | undefined>(undefined);
  const [msg, setMsg] = useState<string | null>(null);
  const env: BindEnv = { bridge, root, dir, sessions, onFilesChanged };
  const st = b.status;
  const game = session ? profileIdOf(session) : null;
  const has = !!b.game?.hasBaseline;
  const edited = [...(st?.edited ?? []), ...(st?.missing ?? [])];
  const off = readOnly || busy || b.busy;
  const rec = recogFor(useRecognition(root, dir), session);
  const said = rec ? recogWords(rec) : null;
  const [adopting, setAdopting] = useState(false);

  /** existing/ exactly as it is becomes this game's baseline: nothing is rewritten, no game is read */
  const adoptIt = async (): Promise<void> => {
    if (!session || !game) return;
    setMsg(null);
    setAdopting(true);
    try {
      const r = await bridge.baselineAdoptExisting(root, dir, game, { name: worldName(session), role: rec?.rec?.class === 'original' ? 'reference' : 'test' });
      await refreshBaseline(bridge, root, dir, game);
      onFilesChanged();
      setNotice(root, dir, { kind: 'switched', game, text: r.unchanged ? `existing/ already is the baseline of ${gameName(game, sessions)}.` : `existing/ is now the baseline of ${gameName(game, sessions)}: ${plural(r.files, 'file')}, kept as they are.` });
    } catch (e) {
      setMsg(sayError(e));
    } finally {
      setAdopting(false);
    }
  };
  const jumpTo = (n: number): void => {
    const el = document.querySelector<HTMLElement>(`.wpg-game [data-step="${n}"]`);
    el?.scrollIntoView?.({ block: 'start' });
    el?.querySelector<HTMLElement>('button, input, summary')?.focus();
  };

  const compare = async (): Promise<void> => {
    setMsg(null);
    if (!game) return;
    try {
      const d = await bridge.baselineCompare(root, dir, game);
      setDiff(d);
      if (!d) setMsg('The baseline has not moved: there is no earlier snapshot to compare with.');
    } catch (e) {
      setMsg(sayError(e));
    }
  };

  return (
    <section aria-label="Baseline" className="wpg-baseline">
      <h4>2. Baseline</h4>
      <p className="wpg-dim">A baseline is a copy of the game&apos;s code as it was. A check compares the game and your files with it, to tell who changed what.</p>
      <p>
        {st?.labeled
          ? `existing/ shows the baseline of ${shown(gameName(st.game ?? '', sessions))}: ${plural(st.files, 'file')}, snapshot taken ${when(st.created)}.`
          : st?.hasFiles
            ? 'existing/ is not labelled yet: it is taken as the project\'s own game the first time a game is bound.'
            : 'existing/ is empty. Bind a game and create its baseline.'}
      </p>
      {session && game && (
        <p className="wpg-dim">
          {has
            ? `${shown(gameName(game, sessions))}: baseline of ${plural(b.game!.objects, 'object')}${b.game!.created ? `, taken ${when(b.game!.created)}` : ''}.`
            : `${shown(gameName(game, sessions))} has no baseline yet.`}
        </p>
      )}
      {session && game && !has && rec && (
        <section className="wpg-recog" aria-label="Does this game match existing/?" data-class={rec.status === 'done' ? rec.rec?.class : rec.status}>
          {rec.status === 'running' ? (
            <>
              <p role="status">{said?.line}</p>
              <button type="button" onClick={() => cancelRecognise(bridge, root, dir)}>
                Stop looking
              </button>
            </>
          ) : rec.status === 'done' && rec.rec && said ? (
            <>
              <p role="status">
                <strong>{rec.rec.class === 'original' ? 'Looks like your original database.' : rec.rec.class === 'close' ? 'Close to your existing/ files.' : 'Not the game existing/ came from.'}</strong> {shown(said.line)}
              </p>
              <div className="wpg-row">
                {said.primary === 'use' && !readOnly && (
                  <button type="button" className="primary" disabled={off || adopting} onClick={() => void adoptIt()}>
                    Use it as this game&apos;s baseline
                  </button>
                )}
                {said.primary === 'use' && rec.rec.class === 'close' && (
                  <button type="button" disabled={off || adopting} onClick={() => jumpTo(4)}>
                    Check for changes
                  </button>
                )}
                {said.primary === 'again' && (
                  <button type="button" disabled={off || adopting} onClick={() => void runRecognise(bridge, root, dir, session)}>
                    Look at the game again
                  </button>
                )}
              </div>
              <details className="wpg-why">
                <summary>Why it says this</summary>
                <ul>
                  <li>
                    {plural(rec.rec.sampled, 'object')} looked at (a spread of the {rec.rec.candidates} existing/ names); {rec.rec.found} found in the game.
                  </li>
                  <li>
                    {rec.rec.identical} of {plural(rec.rec.total, 'attribute')} are identical to existing/, {rec.rec.similar} more are alike.
                  </li>
                  <li>Only a sample was read, and nothing was changed.</li>
                </ul>
                {rec.rec.differing.length > 0 && (
                  <>
                    <p>
                      {plural(rec.rec.differingTotal, 'difference')}
                      {rec.rec.differing.length < rec.rec.differingTotal ? ` (the first ${rec.rec.differing.length})` : ''}:
                    </p>
                    <ul className="wpg-recog-diff" aria-label="Differences from existing/">
                      {rec.rec.differing.slice(0, 60).map((d) => (
                        <li key={`${d.object}/${d.attr}`}>
                          {shown(`${d.object} ${d.attr}`)}: {d.kind === 'missing' ? 'not in the game' : `changed${d.sim !== undefined ? ` (${Math.round(d.sim * 100)}% alike)` : ''}`}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </details>
            </>
          ) : (
            <>
              <p role="status">{shown(rec.message ?? 'The game could not be read.')}</p>
              <button type="button" disabled={off} onClick={() => void runRecognise(bridge, root, dir, session)}>
                Look at the game again
              </button>
            </>
          )}
        </section>
      )}
      {session && game && (
        <div className="wpg-row">
          <button type="button" disabled={off} onClick={() => void createBaseline(env, session)}>
            {has ? 'Refresh baseline' : 'Create baseline'}
          </button>
          {has && (b.game?.moves ?? 0) > 1 && (
            <button type="button" disabled={b.busy} onClick={() => void compare()}>
              Compare with previous snapshot
            </button>
          )}
        </div>
      )}
      {!session && <p className="wpg-dim">Bind a game above to create its baseline.</p>}
      {edited.length > 0 && (
        <div className="wpg-warn">
          <p>
            {plural(edited.length, 'file')} of existing/ {edited.length === 1 ? 'was' : 'were'} changed by hand (existing/ is generated; your own changes belong in changes/).
          </p>
          <ul className="wpg-dim">
            {edited.slice(0, 8).map((f) => (
              <li key={f}>{shown(f)}</li>
            ))}
            {edited.length > 8 && <li>and {edited.length - 8} more</li>}
          </ul>
          <button type="button" disabled={off} onClick={() => void restoreBaseline(env)}>
            Restore
          </button>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      {diff && (
        <div role="status" aria-label="What changed">
          <p>
            {plural(diff.changed.length, 'object')} changed, {plural(diff.added.length, 'object')} added, {plural(diff.removed.length, 'object')} gone, {diff.unchanged} the same.
          </p>
          <ul className="wpg-dim">
            {diff.changed.slice(0, 12).map((c) => (
              <li key={c.key}>
                {c.key}: {(diff.attrs?.[c.key]?.changed ?? []).concat(diff.attrs?.[c.key]?.added ?? []).join(', ') || 'changed'}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

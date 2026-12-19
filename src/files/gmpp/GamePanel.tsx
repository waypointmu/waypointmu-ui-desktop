// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Game tab of a project folder: the tracked objects (add / remove), the game connection in use, and
// "Check for changes" (gmpp.standing, a dry run over the live connection) with its three-part view, and the
// writes that follow from it (gmpp.sync with apply, after a preview and an explicit click).
import { useState } from 'react';
import { joinPath, parentOf, shown, type FileBackend } from '@common/files';
import type { GmppFetchSummary, GmppProblem, GmppProjectRef, GmppStandingResult, GmppStandingUnit, GmppSyncResult } from '../gmppTypes';
import { Modal, ProgressBar, codeOf, parseObjects, sayError, sortObjects, useGmppEnv, useRunner } from './shared';
import { StandingView, unitsOf } from './StandingView';
import { GameChip } from './GameChip';
import { hostPort, useGameBinding, worldName } from './binding';

export interface GamePanelProps {
  backend: FileBackend;
  project: GmppProjectRef;
  /** the live calls exist in this build */
  live: boolean;
  readOnly: boolean;
  onOpen(path: string, line?: number): void;
  onFilesChanged(): void;
  onUpload(): void;
}

type Outcome = { kind: 'result'; r: GmppStandingResult } | { kind: 'error'; message: string; code: string };

const enc = new TextEncoder();
/** the project folder as a backend path ("." is the root) */
export const dirPath = (dir: string | undefined): string => (!dir || dir === '.' ? '' : dir);

/** What the objects that could not be read say, one line each. */
export function problemLines(f: GmppFetchSummary | undefined): { errors: string[]; notes: string[] } {
  const line = (p: GmppProblem): string =>
    p.object ? `could not read ${p.object}: ${p.message}` : p.message;
  const ps = f?.problems ?? [];
  return {
    errors: ps.filter((p) => p.severity === 'error').map(line),
    notes: ps.filter((p) => p.severity !== 'error').map((p) => `${p.object ? p.object + ': ' : ''}${p.message}`),
  };
}

/** The text of a changes/ file that holds the game's value: one command, continuation lines indented. */
export function changesFileText(u: GmppStandingUnit): string | null {
  const v = u.remote?.text;
  if (v === undefined) return null;
  const body = v.split('\n').join('\n  ');
  return `&${u.attr} #${u.dbref}=${body}\n`;
}

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9_.-]/g, '_');

/** What to say when a game action has no connection to go to. */
export function unboundText(b: { status: string; session: { name: string; host?: string; port?: number } | null; boundId: string | null; sessions: unknown[] | null }): string {
  if (b.status === 'gone') return 'The game connection this project was bound to has closed. Pick another open game above, or open the world again.';
  if (b.status === 'connecting') return `${b.session ? worldName(b.session) : 'The game'} is still connecting. Try again when it is connected.`;
  if ((b.sessions?.length ?? 0) === 0) return 'No game is open in your world view. Open a world and connect to it, then pick it above.';
  return 'No game is bound to this project. Pick one of your open games above.';
}

export function GamePanel({ backend, project, live, readOnly, onOpen, onFilesChanged, onUpload }: GamePanelProps) {
  const { bridge, root, dir } = useGmppEnv();
  const runner = useRunner(bridge);
  const { connect } = useGmppEnv();
  const binding = useGameBinding(bridge, root, dir, live, project.config?.game);
  // the connection this project is bound to; every game action here goes to it
  const session = binding.status === 'bound' ? binding.session : null;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [applying, setApplying] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [trackMsg, setTrackMsg] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const tracked = sortObjects(project.config?.objects ?? []);

  const check = async (): Promise<void> => {
    setNote(null);
    setOutcome(null);
    const open = await binding.refresh();
    const s = binding.boundId ? open.find((x) => x.id === binding.boundId && x.state === 'connected') : undefined;
    if (!s) {
      setOutcome({ kind: 'error', code: 'no-session', message: unboundText(binding) });
      return;
    }
    try {
      // a dry run: nothing is written. verifyWrites makes "apply" a write that was planned and checked.
      const r = await runner.run((id) => bridge.standing({ root, dir, id, session: s.id, verifyWrites: true }));
      setOutcome({ kind: 'result', r });
    } catch (e) {
      setOutcome({ kind: 'error', message: sayError(e), code: codeOf(e) });
    }
  };

  const track = async (add: boolean, objects: string[]): Promise<void> => {
    setTrackMsg(null);
    try {
      await (add ? bridge.trackAdd(root, dir, objects) : bridge.trackRemove(root, dir, objects));
      setTyped('');
      setConfirmRemove(null);
      onFilesChanged();
    } catch (e) {
      setTrackMsg(
        codeOf(e) === 'unsupported'
          ? 'This build cannot change the tracked list yet. Add or remove objects with `gmpp project add` or in gmpp-project.json.'
          : sayError(e),
      );
    }
  };
  const parsed = parseObjects(typed);

  const copyProtected = async (u: GmppStandingUnit): Promise<void> => {
    const body = changesFileText(u);
    if (body === null) {
      setNote(`The game has no value for ${u.id} to copy (it deleted it).`);
      return;
    }
    const path = joinPath(dirPath(project.dir), `changes/${u.dbref}-${safeName(u.attr)}.mush`);
    try {
      // never over a file that is there: open it instead
      if (!(await backend.stat(path))) {
        if (parentOf(path)) await backend.mkdir(parentOf(path));
        await backend.write(path, enc.encode(body));
        setNote(`Made ${shown(path)} with the game's value of ${u.id}.`);
      } else setNote(`${shown(path)} is already there. It was opened, not changed.`);
      onFilesChanged();
      onOpen(path);
    } catch (e) {
      setNote(`Could not make ${shown(path)}: ${sayError(e)}`);
    }
  };

  const report = outcome?.kind === 'result' ? outcome.r.report : undefined;
  const units = report ? unitsOf(report) : [];
  const applyUnits = units.filter((u) => u.action === 'apply-remote');
  const busy = runner.running;
  const canWrite = live && !!session && !readOnly && !busy;
  const probs = problemLines(outcome?.kind === 'result' ? outcome.r.fetch : undefined);

  return (
    <div className="wpg-game">
      <section aria-label="Tracked objects">
        <h4>Tracked objects ({tracked.length})</h4>
        {tracked.length === 0 ? (
          <p className="wpg-dim">No objects are tracked yet. Add the objects whose code this project keeps.</p>
        ) : (
          <ul className="wpg-objects">
            {tracked.map((o) => (
              <li key={o}>
                <span>{shown(o)}</span>
                {!readOnly &&
                  (confirmRemove === o ? (
                    <span role="group" aria-label={`Remove ${o}?`}>
                      <button type="button" onClick={() => void track(false, [o])}>
                        Remove {o}
                      </button>
                      <button type="button" onClick={() => setConfirmRemove(null)}>
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button type="button" aria-label={`Stop tracking ${o}`} onClick={() => setConfirmRemove(o)}>
                      Remove
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {!readOnly && (
          <form
            className="wpg-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (parsed.ok.length && !parsed.bad.length) void track(true, parsed.ok);
            }}
          >
            <label>
              Objects to track
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="#123 #456" />
            </label>
            <button type="submit" disabled={!parsed.ok.length || parsed.bad.length > 0}>
              Add
            </button>
            {parsed.bad.length > 0 && <span role="alert">Not an object number: {parsed.bad.join(', ')}</span>}
          </form>
        )}
        {trackMsg && <p role="alert">{trackMsg}</p>}
      </section>

      <section aria-label="The game">
        <h4>The game</h4>
        {!live ? (
          <p className="wpg-dim">This build cannot read from a game yet.</p>
        ) : (
          <>
            <div className="wpg-row">
              <GameChip binding={binding} connect={connect} variant="field" />
              {session && (
                <span className="wpg-dim">
                  {[hostPort(session), session.account ? `logged in as ${session.account}` : ''].filter(Boolean).map(shown).join(' - ')}
                  {session.dbref ? ` Account ${shown(session.dbref)}${session.canExamine ? ', can examine everything' : ', cannot examine objects it does not own'}${session.exempt ? ', not rate limited' : ''}.` : ''}
                </span>
              )}
              {!session && (
                <button type="button" onClick={() => void binding.refresh()} disabled={busy}>
                  Look again
                </button>
              )}
            </div>
            {!session && (
              <p role="status" className={binding.status === 'gone' ? 'wpg-warn' : undefined}>
                {binding.error ? shown(binding.error) : unboundText(binding)}
              </p>
            )}
          </>
        )}
        <div className="wpg-row">
          {live && session && (
            <button type="button" className="primary" onClick={() => void check()} disabled={busy || tracked.length === 0}>
              Check for changes
            </button>
          )}
          {live && !readOnly && (
            <button type="button" onClick={() => onUpload()} disabled={busy}>
              Upload to a game...
            </button>
          )}
        </div>
        {live && session && tracked.length === 0 && <p className="wpg-dim">Track at least one object to check it against the game.</p>}
        <ProgressBar runner={runner} what="the check" />
        {note && <p role="status">{note}</p>}
      </section>

      {outcome?.kind === 'error' && (
        <p role="alert" className="wpg-err">
          {outcome.message}{' '}
          {outcome.code === 'busy' && (
            <button type="button" onClick={() => void check()}>
              Try again
            </button>
          )}
        </p>
      )}

      {outcome?.kind === 'result' && (
        <section aria-label="Changes">
          <h4>Changes</h4>
          {outcome.r.status === 'cancelled' && (
            <p role="status" className="wpg-warn">
              Stopped. {report ? `This is what was reached: ${outcome.r.fetch?.fetched.length ?? 0} of ${outcome.r.fetch?.requested.length ?? 0} objects.` : 'Nothing was reached.'}
            </p>
          )}
          {outcome.r.status === 'connection-lost' && (
            <p role="alert" className="wpg-warn">
              The connection to the game was lost. {report ? `This is what was reached before: ${outcome.r.fetch?.fetched.length ?? 0} of ${outcome.r.fetch?.requested.length ?? 0} objects. Objects that were not reached are not shown as deleted.` : 'Nothing was reached.'}
            </p>
          )}
          {outcome.r.status === 'error' && <p role="alert">{outcome.r.error ?? 'The check failed.'}</p>}
          {probs.errors.length > 0 && (
            <div role="alert" aria-label="Objects that could not be read">
              <ul className="wpg-problems">
                {probs.errors.map((l, i) => (
                  <li key={i}>{shown(l)}</li>
                ))}
              </ul>
            </div>
          )}
          {probs.notes.length > 0 && (
            <details>
              <summary>{probs.notes.length} notes about what was read</summary>
              <ul>
                {probs.notes.map((l, i) => (
                  <li key={i}>{shown(l)}</li>
                ))}
              </ul>
            </details>
          )}
          {report ? (
            <StandingView
              report={report}
              act={{
                canApply: canWrite,
                canCopy: !readOnly,
                applyCount: applyUnits.length,
                onApply: () => setApplying(true),
                onOpen: (file, line) => onOpen(joinPath(dirPath(project.dir), file), line),
                onCopyProtected: (u) => void copyProtected(u),
              }}
            />
          ) : (
            outcome.r.status === 'done' && <p role="status">The game sent nothing for the tracked objects.</p>
          )}
        </section>
      )}

      {applying && report && (
        <ApplyBox
          units={applyUnits}
          session={session?.id}
          onClose={() => setApplying(false)}
          onDone={() => {
            setApplying(false);
            onFilesChanged();
            void check();
          }}
        />
      )}
    </div>
  );
}

/** The preview of the writes the game's changes make, and the click that makes them. */
export function ApplyBox({ units, session, onClose, onDone }: { units: GmppStandingUnit[]; session?: string; onClose(): void; onDone(): void }) {
  const { bridge, root, dir } = useGmppEnv();
  const runner = useRunner(bridge);
  const [adopt, setAdopt] = useState(false);
  const [result, setResult] = useState<GmppSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const added = units.filter((u) => u.remoteChange === 'added').length;
  const apply = async (): Promise<void> => {
    setError(null);
    try {
      // the one write of this screen: apply is explicit here, and the host's default is a dry run
      setResult(await runner.run((id) => bridge.sync({ root, dir, id, session, apply: true, adoptAdded: adopt })));
    } catch (e) {
      setError(sayError(e));
    }
  };
  const ap = result?.report?.apply;
  const refused = (result?.report?.items ?? []).filter((i) => i.action === 'refused' || (i.action === 'patch' && !i.applied));
  return (
    <Modal title="Apply the game's changes" onClose={result ? onDone : onClose} locked={runner.running}>
      {!result && (
        <>
          <p>
            The game changed these {units.length} units and we did not touch them. Applying writes the game&apos;s values into the source files. A
            dry run came first: this is what it found.
          </p>
          <ul className="wpg-applylist" aria-label="Units to apply">
            {units.map((u) => (
              <li key={u.id}>
                <strong>{shown(u.id)}</strong> {u.remoteChange}
                {u.remote?.text !== undefined && u.remoteChange !== 'deleted' && <pre className="wpg-value">{shown(u.remote.text)}</pre>}
              </li>
            ))}
          </ul>
          {added > 0 && (
            <label>
              <input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} /> Also take the {added} attributes the game added
            </label>
          )}
          <ProgressBar runner={runner} what="the write" />
          {error && <p role="alert">{error}</p>}
          <div className="wpg-row">
            <button type="button" className="primary" disabled={runner.running || units.length === 0} onClick={() => void apply()}>
              Apply {units.length} changes
            </button>
            <button type="button" onClick={onClose} disabled={runner.running}>
              Not now
            </button>
          </div>
        </>
      )}
      {result && (
        <>
          {result.status !== 'done' && <p role="alert">The write ended early ({result.status}). {result.error ?? ''}</p>}
          {ap ? (
            <p role="status">
              {result.applied ? 'Written' : 'Nothing written'}: {ap.patched} changed, {ap.added} added{ap.verified ? ', checked by compiling again' : ''}.
              {ap.rolledBack ? ' Something failed, so every file was put back as it was.' : ''} {ap.error ? shown(ap.error) : ''}
            </p>
          ) : (
            <p role="status">{result.applied ? 'Written.' : 'Nothing was written.'}</p>
          )}
          {refused.length > 0 && (
            <ul aria-label="Refused">
              {refused.map((i) => (
                <li key={i.id}>
                  {shown(i.id)}: {i.refusedWhy ? shown(i.refusedWhy) : i.refusedCode ?? 'not written'}
                </li>
              ))}
            </ul>
          )}
          <div className="wpg-row">
            <button type="button" className="primary" onClick={onDone}>
              Check again
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Game tab of a project folder: the tracked objects (add / remove), the game connection in use, and
// "Check for changes" (gmpp.standing, a dry run over the live connection) with its three-part view, and the
// writes that follow from it (gmpp.sync with apply, after a preview and an explicit click).
import { useEffect, useRef, useState } from 'react';
import { joinPath, parentOf, shown, type FileBackend } from '@common/files';
import type { GmppDefineSuggestion, GmppDiscovery, GmppFetchSummary, GmppGameProfile, GmppProblem, GmppProjectRef, GmppStandingUnit, GmppSyncResult } from '../gmppTypes';
import { Modal, ProgressBar, codeOf, parseObjects, sayError, sortObjects, useGmppEnv, useRunner } from './shared';
import { StandingView, unitsOf } from './StandingView';
import { GameChip } from './GameChip';
import { MatchPanel } from './MatchPanel';
import { BaselinePanel } from './BaselinePanel';
import { hostPort, profileFor, useGameBinding, worldName } from './binding';
import { useBaseline } from './baselineStore';
import { STALE_HOURS, STEPS, ago, checkLine, clearVerifyAsk, nextStep, recordCheck, recordVerify, recordVerifyResult, stalenessOf, useSync, whyNoVerify, type CheckOutcome } from './syncStore';
import { fingerprintOf, saveCheck, useRestoredCheck } from './checkCache';
import { VerifyView } from './UploadDialog';
import { recogFor, recogNextText, useRecognition } from './recogniseStore';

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


const enc = new TextEncoder();
export { ago };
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
  // the last check of an earlier session of the app, kept in the editor's cache, comes back when its game is bound
  useRestoredCheck(bridge, root, dir, live, binding);
  // the connection this project is bound to; every game action here goes to it
  const session = binding.status === 'bound' ? binding.session : null;
  // the last check lives in the sync store: it is still here after the drawer shows another tab, and the status bar reads it
  const sync = useSync(root, dir);
  const outcome: CheckOutcome | null = sync.check && sync.check.session === (binding.boundId ?? '') ? sync.check.outcome : null;
  const setOutcome = (o: CheckOutcome | null): void => recordCheck(root, dir, binding.boundId ?? '', o);
  const baseline = useBaseline(root, dir);
  const [applying, setApplying] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [trackMsg, setTrackMsg] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const tracked = sortObjects(project.config?.objects ?? []);
  // the guided step for a project that tracks nothing: what its own files name
  const [found, setFound] = useState<GmppDiscovery | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [findMsg, setFindMsg] = useState<string | null>(null);
  const [suggest, setSuggest] = useState<GmppDefineSuggestion | null>(null);
  const [suggestMsg, setSuggestMsg] = useState<string | null>(null);
  const [saved, setSaved] = useState<GmppGameProfile | null>(null);
  const suggestRunner = useRunner(bridge);

  const check = async (): Promise<void> => {
    setNote(null);
    const open = await binding.refresh();
    const s = binding.boundId ? open.find((x) => x.id === binding.boundId && x.state === 'connected') : undefined;
    if (!s) {
      setOutcome({ kind: 'error', code: 'no-session', message: unboundText(binding) });
      return;
    }
    try {
      // what the files are when the check starts: it is kept with the result, to tell later whether the files have changed since
      const fp = await fingerprintOf(bridge, root, dir);
      // a dry run: nothing is written. verifyWrites makes "apply" a write that was planned and checked.
      const r = await runner.run((id) => bridge.standing({ root, dir, id, session: s.id, verifyWrites: true, ...(saved?.map || saved?.baseRef ? { game: saved.id } : {}) }));
      recordCheck(root, dir, s.id, { kind: 'result', r });
      void saveCheck(bridge, root, dir, s, Date.now(), fp, r);
    } catch (e) {
      recordCheck(root, dir, s.id, { kind: 'error', message: sayError(e), code: codeOf(e) });
    }
  };

  // "Find the project's objects": read the project's own files (no game is asked), offer what they name
  const find = async (explicit: boolean): Promise<void> => {
    setFindMsg(null);
    try {
      const d = await bridge.discover(root, dir);
      const fresh = d.objects.filter((o) => !o.tracked);
      setFound(d);
      setPicked(new Set(fresh.map((o) => o.object)));
      if (explicit && fresh.length === 0) setFindMsg(d.objects.length ? 'Every object the files name is tracked already.' : 'The project\'s files name no object: no created.minc, and no existing/ or changes/ file sets an attribute of an object by number or by a #define.');
    } catch (e) {
      if (explicit) setFindMsg(sayError(e));
    }
  };
  const triedFind = useRef(false);
  useEffect(() => {
    if (!live || readOnly || tracked.length > 0 || triedFind.current) return;
    triedFind.current = true;
    void find(false);
  }, [live, readOnly, tracked.length]); // eslint-disable-line react-hooks/exhaustive-deps

  /** tracks what was picked, then (with a connected game bound) checks it in the same go */
  const trackPicked = async (andCheck: boolean): Promise<void> => {
    const objs = [...picked];
    if (!objs.length) return;
    setTrackMsg(null);
    try {
      await bridge.trackAdd(root, dir, objs);
    } catch (e) {
      setTrackMsg(sayError(e));
      return;
    }
    setFound(null);
    onFilesChanged();
    if (andCheck) await check();
  };

  // the game profile this connection has in the project, with the defines saved for it
  useEffect(() => {
    if (!live || !session) {
      setSaved(null);
      return;
    }
    let late = false;
    bridge
      .gamesList(root, dir)
      .then((gs) => !late && setSaved(gs.find((g) => g.id === profileFor(session, gs).profile.id) ?? null))
      .catch(() => !late && setSaved(null));
    return () => void (late = true);
  }, [bridge, root, dir, live, session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestFor = async (): Promise<void> => {
    setSuggest(null);
    setSuggestMsg(null);
    const open = await binding.refresh();
    const s = binding.boundId ? open.find((x) => x.id === binding.boundId && x.state === 'connected') : undefined;
    if (!s) {
      setSuggestMsg(unboundText(binding));
      return;
    }
    try {
      const r = await suggestRunner.run((id) => bridge.suggestDefines({ root, dir, id, session: s.id }));
      if (r.suggestion) setSuggest(r.suggestion);
      else setSuggestMsg(r.status === 'cancelled' ? 'Stopped.' : (r.error ?? 'The game could not be read.'));
    } catch (e) {
      setSuggestMsg(sayError(e));
    }
  };

  /** puts the suggested defines in force for the project, and keeps them with the game */
  const useDefines = async (sg: GmppDefineSuggestion, remember: boolean): Promise<void> => {
    setSuggestMsg(null);
    try {
      await bridge.optionsSet(root, dir, { addDefines: sg.add, removeDefines: sg.remove });
      let said = `Defines now: ${sg.defines.join(' ') || 'none'}.`;
      if (remember && session) {
        const games = await bridge.gamesList(root, dir).catch(() => [] as GmppGameProfile[]);
        const { profile } = profileFor(session, games);
        const g = await bridge.gamesSave(root, dir, { ...profile, role: sg.role === 'reference' ? 'reference' : profile.role, defines: sg.defines });
        setSaved(g);
        said += ` Kept with the game ${shown(g.name ?? g.id)}.`;
      }
      setSuggest(null);
      setSuggestMsg(said);
    } catch (e) {
      setSuggestMsg(sayError(e));
    }
  };
  const useSaved = async (g: GmppGameProfile): Promise<void> => {
    setSuggestMsg(null);
    try {
      await bridge.optionsSet(root, dir, { defines: g.defines ?? [] });
      setSuggestMsg(`Defines now: ${(g.defines ?? []).join(' ') || 'none'} (those kept with ${shown(g.name ?? g.id)}).`);
    } catch (e) {
      setSuggestMsg(sayError(e));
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
  const recog = recogNextText(recogFor(useRecognition(root, dir), session));
  const step = nextStep({ binding, hasBaseline: !!baseline.game?.hasBaseline || !!saved?.baseRef, definesKept: !!saved?.defines?.length, tracked: tracked.length, sync, recog });
  const jump = (n: number): void => {
    const el = document.querySelector<HTMLElement>(`.wpg-game [data-step="${n}"]`);
    el?.scrollIntoView?.({ block: 'start' });
    el?.querySelector<HTMLElement>('button, input, summary')?.focus();
  };
  const up = sync.upload && sync.upload.session === binding.boundId ? sync.upload : null;
  const verifyWhy = whyNoVerify(sync, binding);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  /** reads the game with the bound connection and compares it with what the last upload sent */
  const verifyNow = async (): Promise<void> => {
    setVerifyMsg(null);
    if (!up?.game) return;
    const open = await binding.refresh();
    const s = binding.boundId ? open.find((x) => x.id === binding.boundId && x.state === 'connected') : undefined;
    if (!s) return setVerifyMsg(unboundText(binding));
    try {
      const v = await runner.run((id) => bridge.uploadVerify({ root, dir, id, game: up.game!, session: s.id, build: up.build }));
      recordVerifyResult(root, dir, s.id, v);
      if (v.report) recordVerify(root, dir, v.report.ok ? 'ok' : 'differs');
    } catch (e) {
      setVerifyMsg(sayError(e));
    }
  };
  // a menu item or the palette asked for the verify: it runs here, where the progress and the result are shown
  const askedVerify = !!sync.verifyAsked;
  useEffect(() => {
    if (!askedVerify) return;
    clearVerifyAsk(root, dir);
    if (verifyWhy === null && !runner.running) void verifyNow();
  }, [askedVerify]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastUpload = up ? `Last upload ${ago(up.at)}: ${up.ok ? (up.verify === 'ok' ? 'verified' : up.verify === 'differs' ? 'the game differs from what was sent' : 'not verified yet') : 'stopped before the end'}.` : '';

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
  const stale = sync.check && sync.check.session === binding.boundId ? stalenessOf(sync.check) : null;
  // a report of an earlier session that is stale is shown, but not acted on: check again first
  const canWrite = live && !!session && !readOnly && !busy && !stale;
  const probs = problemLines(outcome?.kind === 'result' ? outcome.r.fetch : undefined);

  return (
    <div className="wpg-game">
      <div role="group" className="wpg-next" aria-label="Where you are">
        <ol className="wpg-steps">
          {STEPS.map((name, i) => (
            <li key={name} aria-current={step.current === i + 1 ? 'step' : undefined} className={step.done[i] ? 'done' : step.current === i + 1 ? 'now' : undefined}>
              <button type="button" onClick={() => jump(i + 1)} aria-label={`${i + 1} ${name}${step.done[i] ? ', done' : step.current === i + 1 ? ', next' : ''}`}>
                <span aria-hidden="true">{step.done[i] ? '\u2713' : i + 1}</span> {name}
              </button>
            </li>
          ))}
        </ol>
        <p className="wpg-nexttext">
          <strong>Next:</strong> {step.text}
        </p>
      </div>

      <section aria-label="The game" data-step="1">
        <h4>1. The game</h4>
        {!live ? (
          <p className="wpg-dim">This build cannot read from a game yet.</p>
        ) : (
          <>
            <div className="wpg-row">
              <GameChip binding={binding} connect={connect} variant="field" root={root} dir={dir} />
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
      </section>

      {live && (
        <div data-step="2" className="wpg-step">
          <BaselinePanel session={session} sessions={binding.sessions} readOnly={readOnly} busy={busy || suggestRunner.running} onFilesChanged={onFilesChanged} />
          {session && tracked.length > 0 && (
            <MatchPanel session={session} readOnly={readOnly} busy={busy || suggestRunner.running} onAdopted={(g) => setSaved(g)} />
          )}
        </div>
      )}

      {live && session && (
        <section aria-label="Defines for this game" className="wpg-defs" data-step="3">
          <h4>3. Defines</h4>
          <div className="wpg-row">
            <button type="button" onClick={() => void suggestFor()} disabled={busy || suggestRunner.running}>
              Suggest defines for this game
            </button>
            <span className="wpg-dim">Reads the game (nothing is changed) to see whether the project is installed there and whose texts it holds.</span>
          </div>
          {saved?.defines && saved.defines.length > 0 && (
            <p className="wpg-row">
              Defines kept with this game: <strong>{saved.defines.map(shown).join(' ')}</strong>
              {!readOnly && (
                <button type="button" onClick={() => void useSaved(saved)}>
                  Use them
                </button>
              )}
            </p>
          )}
          <ProgressBar runner={suggestRunner} what="the probes" />
          {suggestMsg && <p role="status">{suggestMsg}</p>}
          {suggest && <SuggestView sg={suggest} readOnly={readOnly} onUse={(remember) => void useDefines(suggest, remember)} onClose={() => setSuggest(null)} />}
        </section>
      )}

      <section aria-label="Check for changes" data-step="4">
        <h4>4. Check</h4>
        <div className="wpg-row">
          {live && session && (
            <button type="button" className="primary" onClick={() => void check()} disabled={busy || tracked.length === 0}>
              Check for changes
            </button>
          )}
          {live && session && sync.check && sync.check.session === binding.boundId && <span className={`wpg-dim${stalenessOf(sync.check) ? ' wpg-warn' : ''}`}>{checkLine(sync.check)}</span>}
        </div>
        {live && session && tracked.length === 0 && <p className="wpg-dim">Track at least one object to check it against the game.</p>}
        <ProgressBar runner={runner} what="the check" />
        {note && <p role="status">{note}</p>}
        <details className="wpg-tracked" aria-label="Tracked objects" open={tracked.length === 0 || undefined}>
          <summary>Tracked objects ({tracked.length})</summary>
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
          {live && !readOnly && (
            <div className="wpg-find">
              <div className="wpg-row">
                <button type="button" onClick={() => void find(true)} disabled={busy}>
                  Find the project&apos;s objects
                </button>
                <span className="wpg-dim">Reads the project&apos;s own files (created.minc, existing/, changes/). No game is asked.</span>
              </div>
              {findMsg && <p role="status">{findMsg}</p>}
              {found && found.objects.some((o) => !o.tracked) && (
                <div role="group" aria-label="Objects the project's files name">
                  <p>
                    The files name {found.objects.length} objects{found.tracked ? `, ${found.tracked} tracked already` : ''}. Pick the ones to track.
                  </p>
                  <ul className="wpg-objects">
                    {found.objects
                      .filter((o) => !o.tracked)
                      .map((o) => (
                        <li key={o.object}>
                          <label>
                            <input
                              type="checkbox"
                              checked={picked.has(o.object)}
                              onChange={(e) => setPicked((p) => (e.target.checked ? new Set(p).add(o.object) : new Set([...p].filter((x) => x !== o.object))))}
                            />{' '}
                            {shown(o.object)}
                          </label>{' '}
                          <span className="wpg-dim">
                            {[...(o.names ?? []), o.sources.map((x) => (x === 'created' ? 'made by this project' : x === 'existing' ? 'in existing/' : 'rewritten in changes/')).join(', ')].filter(Boolean).map(shown).join(' - ')}
                          </span>
                        </li>
                      ))}
                  </ul>
                  <div className="wpg-row">
                    <button type="button" onClick={() => void trackPicked(false)} disabled={busy || picked.size === 0}>
                      Track the {picked.size} picked
                    </button>
                    {session && (
                      <button type="button" className="primary" onClick={() => void trackPicked(true)} disabled={busy || picked.size === 0}>
                        Track the {picked.size} picked and check for changes
                      </button>
                    )}
                  </div>
                  {!session && <p className="wpg-dim">Pick an open game below to check them against it in the same step.</p>}
                </div>
              )}
            </div>
          )}
        </details>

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
          {sync.check?.restored && (
            <p role="status" aria-label="About this check" className={stale ? 'wpg-warn' : 'wpg-dim'}>
              {stale
                ? `This is the check of your last session (${ago(sync.check.at)}). ${stale === 'files' ? 'Stale: your files changed since.' : `Stale: older than ${STALE_HOURS} hours.`} Check for changes again before you rely on it.`
                : `This is the check of your last session (${ago(sync.check.at)}). Your files have not changed since.`}
            </p>
          )}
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

      {live && !readOnly && (
        <section aria-label="Upload" data-step="5">
          <h4>5. Upload</h4>
          <div className="wpg-row">
            <button type="button" className={step.current === 5 ? 'primary' : undefined} onClick={() => onUpload()} disabled={busy}>
              Upload to a game...
            </button>
            <span className="wpg-dim">{lastUpload}</span>
          </div>
          <div className="wpg-row">
            <button type="button" onClick={() => void verifyNow()} disabled={busy || verifyWhy !== null} aria-describedby="wpg-verify-why">
              Verify against the game
            </button>
            <span id="wpg-verify-why" className="wpg-dim">
              {verifyWhy ?? 'Reads the game and checks that it holds what the last upload sent. Nothing is changed.'}
            </span>
          </div>
          {verifyMsg && <p role="alert">{verifyMsg}</p>}
          {sync.verify && sync.verify.session === binding.boundId && <VerifyView v={sync.verify.result} />}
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

/** What the probes found and the define set they suggest: the reasons, the switches to change, and every set tried. */
export function SuggestView({ sg, readOnly, onUse, onClose }: { sg: GmppDefineSuggestion; readOnly: boolean; onUse(remember: boolean): void; onClose(): void }) {
  return (
    <section aria-label="Suggested defines" className="wpg-suggest">
      <h4>Suggested defines</h4>
      <ul>
        {sg.reasons.map((r, i) => (
          <li key={i}>{shown(r)}</li>
        ))}
      </ul>
      <p>
        {sg.same ? (
          <strong>The project&apos;s defines already match this game: {sg.defines.join(' ') || 'none'}.</strong>
        ) : (
          <>
            Turn on: <strong>{sg.add.join(' ') || 'nothing'}</strong>. Turn off: <strong>{sg.remove.join(' ') || 'nothing'}</strong>. Defines then: {sg.defines.join(' ') || 'none'}.
          </>
        )}
        {sg.role ? ` This game looks like a ${sg.role === 'reference' ? 'reference game (the original)' : 'test game'}.` : ''}
      </p>
      <details>
        <summary>{sg.candidates.length} define sets tried</summary>
        <table aria-label="Define sets tried">
          <thead>
            <tr>
              <th>Switches on</th>
              <th>Attributes set</th>
              <th>Equal to the game</th>
              <th>Different</th>
              <th>Not in the game</th>
            </tr>
          </thead>
          <tbody>
            {sg.candidates.map((c) => (
              <tr key={c.name} aria-current={c.chosen ? 'true' : undefined}>
                <td>
                  {shown(c.name)}
                  {c.chosen ? ' (chosen)' : ''}
                </td>
                <td>{c.units}</td>
                <td>{c.equal}</td>
                <td>{c.differ}</td>
                <td>{c.absent}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <div className="wpg-row">
        {!readOnly && !sg.same && (
          <button type="button" className="primary" onClick={() => onUse(false)}>
            Use these defines
          </button>
        )}
        {!readOnly && (
          <button type="button" onClick={() => onUse(true)}>
            Use them and keep them with this game
          </button>
        )}
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </section>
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

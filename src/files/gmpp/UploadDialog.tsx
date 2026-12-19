// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Upload dialog: choose the game profile, look at the plan (a dry run: nothing is sent), run it on the
// connection that is open, decide what a dropped connection left uncertain, and verify what the game now
// holds. Passwords are plain text and gmpp never stores them: an account is the connection in use, and a
// password is asked for only when the source creates a player, held in the host's memory for this upload.
import { useEffect, useState } from 'react';
import { shown } from '@common/files';
import { needsDecision } from '../gmppBridge';
import type {
  GmppGameProfile,
  GmppProjectRef,
  GmppSession,
  GmppUploadPlan,
  GmppUploadRunResult,
  GmppUploadSchedule,
  GmppVerifyReport,
  GmppVerifyResult,
} from '../gmppTypes';
import { Modal, ProgressBar, codeOf, sayError, useGmppEnv, useRunner } from './shared';

export interface UploadDialogProps {
  project: GmppProjectRef;
  session: GmppSession;
  onClose(): void;
  /** called with the build record id when the build-record link is used */
  onBuildRecord?(id: string): void;
  /** the build's own options (the workbench's -D switches and include paths), as the plan is made with them */
  argv?: string[];
  /** the main file of the build, relative to the project folder */
  entry?: string;
  /** the game profile to start on */
  initialGame?: string;
  /** a run finished (or stopped) under this job id: its replies can be read again by gmpp.extractMinc */
  onRunId?(id: string): void;
  /** what the build holds (for the summary the player confirms): the accounts that send, the commands and the bytes */
  build?: { accounts: string[]; commands: number; bytes: number };
}

const GAME_ID = /^[A-Za-z0-9._-]+$/;
const NEW = '\u0000new';
/** the longest line the game takes */
export const MAX_LINE = 4095;

export interface ScheduleSummary {
  switches: number;
  sends: number;
  onces: number;
  trailers: number;
  chunks: number;
}

/** What a schedule is made of: how many captures of each kind. */
export function summarize(s: GmppUploadSchedule): ScheduleSummary {
  const out: ScheduleSummary = { switches: 0, sends: 0, onces: 0, trailers: 0, chunks: 0 };
  for (const st of s.steps) {
    if (st.kind === 'switch') out.switches++;
    else if (st.kind === 'send') (out.sends++, out.chunks++);
    else if (st.kind === 'once') (out.onces++, (out.chunks += (st.steps ?? []).length));
    else if (st.kind === 'trailer') out.trailers++;
  }
  return out;
}

const blankGame = (): GmppGameProfile => ({ v: 1, id: '', name: '', role: 'test' });

export function UploadDialog({ project, session, onClose, onBuildRecord, argv, entry, initialGame, onRunId, build }: UploadDialogProps) {
  const { bridge, root, dir } = useGmppEnv();
  const runner = useRunner(bridge);
  const [games, setGames] = useState<GmppGameProfile[] | null>(null);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [choice, setChoice] = useState<string>(NEW);
  const [draft, setDraft] = useState<GmppGameProfile>({ ...blankGame(), id: project.config?.game ?? '' });
  const [minc, setMinc] = useState('');
  const [record, setRecord] = useState(true);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<GmppUploadPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [run, setRun] = useState<GmppUploadRunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<number[]>([]);
  const [verify, setVerify] = useState<GmppVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [kind, setKind] = useState<'plan' | 'run' | 'verify'>('plan');

  useEffect(() => {
    let late = false;
    bridge
      .gamesList(root, dir)
      .then((g) => {
        if (late) return;
        setGames(g);
        const mine = g.find((x) => x.id === (initialGame || project.config?.game)) ?? g[0];
        if (mine) {
          setChoice(mine.id);
          setDraft(mine);
          setMinc(mine.bindings?.path ?? '');
        }
      })
      .catch((e: unknown) => {
        if (!late) {
          setGames([]);
          setGamesError(sayError(e));
        }
      });
    return () => {
      late = true;
    };
  }, [bridge, root, dir, project.config?.game, initialGame]);

  const isNew = choice === NEW;
  const idOk = GAME_ID.test(draft.id);
  const game = isNew ? (record && idOk ? draft.id : '') : draft.id;
  const mincPath = minc.trim() || undefined;
  const sched = plan?.schedule ?? null;
  const planErrors = (sched?.problems ?? []).filter((p) => p.severity === 'error');
  const fatal = !!plan?.compiled.fatal || !sched;
  const players = (sched?.decls ?? []).filter((d) => d.Type === 'player');
  const sum = sched ? summarize(sched) : null;
  const locked = runner.running;

  const pick = (id: string): void => {
    setChoice(id);
    setPlan(null);
    setRun(null);
    setVerify(null);
    const g = (games ?? []).find((x) => x.id === id);
    if (g) {
      setDraft(g);
      setMinc(g.bindings?.path ?? '');
    } else {
      setDraft({ ...blankGame(), id: project.config?.game ?? '' });
      setMinc('');
    }
  };

  const doPlan = async (): Promise<void> => {
    setPlanError(null);
    setPlan(null);
    setRun(null);
    setVerify(null);
    try {
      // a dry run: gmpp.upload.plan sends no command to the game
      setPlan(await bridge.uploadPlan({ root, dir, argv, entry, mincPath, game: game || undefined, passwords: players.length ? passwords : undefined }));
    } catch (e) {
      setPlanError(sayError(e));
    }
  };

  const saveProfile = async (): Promise<void> => {
    setSaveNote(null);
    if (!idOk) return;
    try {
      const saved = await bridge.gamesSave(root, dir, { ...draft, bindings: mincPath ? { ...(draft.bindings ?? {}), path: mincPath } : draft.bindings });
      setGames((g) => [...(g ?? []).filter((x) => x.id !== saved.id), saved]);
      setChoice(saved.id);
      setDraft(saved);
      setSaveNote(`Saved the profile of ${saved.id}.`);
    } catch (e) {
      setSaveNote(sayError(e));
    }
  };

  const doRun = async (resume?: GmppUploadRunResult, accept?: number[]): Promise<void> => {
    if (!plan?.planId) return;
    setKind('run');
    setRunError(null);
    setDeciding([]);
    try {
      const r = await runner.run((id) =>
        bridge.uploadRun({
          root,
          dir,
          id,
          planId: plan.planId,
          game: game || undefined,
          role: isNew && game ? (draft.role === 'reference' ? 'reference' : 'test') : undefined,
          record: game ? record : undefined,
          resume: resume?.result,
          accept: accept ? Object.fromEntries(accept.map((n) => [String(n), true])) : undefined,
        }),
      );
      setRun(r);
      if (r.id) onRunId?.(r.id);
      setDeciding(needsDecision(r));
    } catch (e) {
      setRunError(codeOf(e) === 'not-found' ? `${sayError(e)} Plan again.` : sayError(e));
    }
  };

  const doVerify = async (): Promise<void> => {
    const g = run?.result?.game ?? game;
    if (!g) return;
    setKind('verify');
    setVerifyError(null);
    setVerify(null);
    try {
      setVerify(await runner.run((id) => bridge.uploadVerify({ root, dir, id, game: g, build: run?.result?.build?.id })));
    } catch (e) {
      setVerifyError(sayError(e));
    }
  };

  const result = run?.result;
  const finished = !!result?.done && run?.status === 'done';

  return (
    <Modal title="Upload to a game" onClose={onClose} locked={locked} wide>
      <p>
        Uploads this project to the game you are connected to: <strong>{shown(session.name)}</strong>. The account is the one in use on that connection.
        Nothing is sent until you click Run upload.
      </p>

      <fieldset disabled={locked || !!result}>
        <legend>Game profile</legend>
        {games === null ? (
          <p role="status">Loading the game profiles...</p>
        ) : (
          <>
            {gamesError && <p role="alert">{gamesError}</p>}
            <label>
              Game
              <select value={choice} onChange={(e) => pick(e.target.value)}>
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name ? `${g.name} (${g.id})` : g.id}
                  </option>
                ))}
                <option value={NEW}>A new game...</option>
              </select>
            </label>
            {games.length === 0 && !gamesError && <p className="wpg-dim">No game profile yet. The first upload to a game can make one.</p>}
            <div className="wpg-fields">
              <label>
                Game id
                <input value={draft.id} readOnly={!isNew} onChange={(e) => setDraft({ ...draft, id: e.target.value })} aria-invalid={isNew && draft.id !== '' && !idOk} />
              </label>
              <label>
                Name
                <input value={draft.name ?? ''} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <fieldset className="wpg-inline">
                <legend>Role</legend>
                {(['reference', 'test'] as const).map((r) => (
                  <label key={r}>
                    <input type="radio" name="wpg-role" checked={draft.role === r} onChange={() => setDraft({ ...draft, role: r })} /> {r}
                  </label>
                ))}
              </fieldset>
              <label>
                Minc file
                <input value={minc} onChange={(e) => setMinc(e.target.value)} placeholder="created.minc" />
              </label>
              {draft.baseRef && <p className="wpg-dim">Base: {shown(draft.baseRef)}</p>}
              {draft.lastBuild && <p className="wpg-dim">Last upload: {shown(draft.lastBuild)}</p>}
            </div>
            {isNew ? (
              <label>
                <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /> Create the game profile when the upload runs, and keep a
                build record of it
              </label>
            ) : (
              <button type="button" onClick={() => void saveProfile()}>
                Save the profile
              </button>
            )}
            {isNew && draft.id !== '' && !idOk && <p role="alert">A game id uses letters, digits, dot, underscore and dash.</p>}
            {saveNote && <p role="status">{saveNote}</p>}
            <p className="wpg-dim">Account: uses the current connection ({shown(session.name)}). Passwords are never stored by gmpp.</p>
          </>
        )}
      </fieldset>

      <div className="wpg-row">
        <button type="button" onClick={() => void doPlan()} disabled={locked || games === null || !!result || (isNew && record && !idOk)}>
          {plan ? 'Plan again' : 'Plan the upload (dry run)'}
        </button>
      </div>
      {planError && <p role="alert">{planError}</p>}

      {plan && (
        <section aria-label="The plan">
          <h4>The plan</h4>
          <dl className="wpg-confirm" aria-label="Upload summary">
            <dt>Target game</dt>
            <dd>{shown(session.name)} ({session.state})</dd>
            {build && (
              <>
                <dt>Accounts</dt>
                <dd>{build.accounts.length ? build.accounts.map(shown).join(', ') : 'the one in use'}</dd>
                <dt>Commands</dt>
                <dd>{build.commands.toLocaleString()}</dd>
                <dt>Size</dt>
                <dd>{build.bytes.toLocaleString()} bytes</dd>
              </>
            )}
            {sched && (
              <>
                <dt>Objects to create</dt>
                <dd>{(sched.creates ?? []).filter((c) => c.Action === 'create' || c.Action === 'recreate').length}</dd>
              </>
            )}
          </dl>
          {plan.compiled.diagnostics && <pre className="wpg-value" aria-label="Compile messages">{shown(plan.compiled.diagnostics)}</pre>}
          {fatal && <p role="alert">The build did not compile, so there is nothing to upload.</p>}
          {sched && (
            <>
              {sched.stage === 'creates' && (
                <p>
                  The source creates objects the minc file does not know yet. First only the creations are done; then the commands are compiled again with the new
                  numbers.
                </p>
              )}
              <h5>Creates ({sched.creates?.length ?? 0})</h5>
              {(sched.creates ?? []).length === 0 ? (
                <p className="wpg-dim">Nothing is created.</p>
              ) : (
                <table className="wpg-table" aria-label="Objects to create">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>In-game name</th>
                      <th>Type</th>
                      <th>Owner</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sched.creates!.map((c) => (
                      <tr key={c.Decl.Name}>
                        <td>{shown(c.Decl.Name)}</td>
                        <td>{shown(c.Decl.ObjName)}</td>
                        <td>{c.Decl.Type}</td>
                        <td>{shown(c.Decl.Owner || 'the account in use')}</td>
                        <td>
                          {c.Action}
                          {c.Dbref ? ` ${shown(c.Dbref)}` : ''}
                          {c.Reason ? `: ${shown(c.Reason)}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {players.length > 0 && (
                <fieldset>
                  <legend>Passwords of the players to create</legend>
                  <p className="wpg-dim">Plain text. Kept in the host&apos;s memory for this upload only; gmpp does not store them.</p>
                  {players.map((d) => (
                    <label key={d.Name}>
                      {shown(d.ObjName)}
                      <input value={passwords[d.ObjName] ?? ''} onChange={(e) => setPasswords({ ...passwords, [d.ObjName]: e.target.value })} />
                    </label>
                  ))}
                  <p className="wpg-dim">Use Plan again after typing them.</p>
                </fieldset>
              )}
              {sum && (
                <p>
                  {sched.commands} commands in {sched.captures} captures ({sum.chunks} chunks of at most 30 commands
                  {sum.onces ? `, ${sum.onces} run-once blocks` : ''}
                  {sum.switches ? `, ${sum.switches} account switches` : ''}).
                </p>
              )}
              {planErrors.length > 0 && (
                <div role="alert" aria-label="Refused lines">
                  <p>
                    These lines are refused and nothing is sent (a line over {MAX_LINE} bytes or with a line break is never cut):
                  </p>
                  <ul>
                    {planErrors.map((p, i) => (
                      <li key={i}>{shown(p.message)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(sched.problems ?? []).filter((p) => p.severity !== 'error').map((p, i) => (
                <p key={i} className="wpg-dim">
                  {shown(p.message)}
                </p>
              ))}
            </>
          )}
          {sched && !fatal && !result && (
            <div className="wpg-row">
              <button type="button" className="primary" disabled={locked || planErrors.length > 0} onClick={() => void doRun()}>
                Run upload
              </button>
              <span className="wpg-dim">
                {(sched.creates ?? []).filter((c) => c.Action === 'create' || c.Action === 'recreate').length} objects will be created and {sched.commands} commands
                sent to {shown(session.name)}.
              </span>
            </div>
          )}
        </section>
      )}

      {kind === 'run' && <ProgressBar runner={runner} what="the upload" />}
      {runError && <p role="alert">{runError}</p>}

      {run && result && (
        <section aria-label="The result">
          <h4>The result</h4>
          {finished ? (
            <p role="status">The upload is done: {result.commands} commands in {result.captures} captures.</p>
          ) : (
            <p role="alert">
              {run.status === 'cancelled' ? 'Stopped.' : run.status === 'connection-lost' ? 'The connection to the game was lost.' : 'The upload did not finish.'}{' '}
              {result.stopped ? shown(result.stopped) : ''}
            </p>
          )}
          {result.profileCreated && <p role="status">The game profile of {shown(result.game ?? game)} was created.</p>}
          {(result.creates ?? []).length > 0 && (
            <ul aria-label="Creations">
              {result.creates!.map((c) => (
                <li key={c.name}>
                  {shown(c.name)}: {c.action} {shown(c.dbref)}
                </li>
              ))}
            </ul>
          )}
          <table className="wpg-table" aria-label="Steps">
            <thead>
              <tr>
                <th>Step</th>
                <th>Kind</th>
                <th>Status</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {result.steps.map((s) => (
                <tr key={s.seq} className={s.status === 'done' || s.status === 'skipped' ? '' : 'wpg-bad'}>
                  <td>{s.seq}</td>
                  <td>{s.kind}</td>
                  <td>{s.status}</td>
                  <td>{[...(s.errors ?? []), s.message ?? ''].filter(Boolean).map(shown).join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.build && (
            <p>
              Build record {result.build.n} for {shown(result.build.game)}:{' '}
              <button
                type="button"
                className="wpg-link"
                onClick={() => {
                  if (onBuildRecord) onBuildRecord(result.build!.id);
                  else void Promise.resolve(navigator.clipboard?.writeText(result.build!.id)).then(() => setCopied(result.build!.id));
                }}
              >
                {shown(result.build.ref)}
              </button>
              {copied ? ' (id copied)' : ''}
            </p>
          )}
          {deciding.length > 0 && (
            <div role="alertdialog" aria-label="A step may have run already" className="wpg-decide">
              <p>
                Step {deciding.join(', ')} was in flight when the run stopped, so it may have run already. It is not safe to send twice (it could create or
                trigger something a second time).
              </p>
              <div className="wpg-row">
                <button type="button" onClick={() => void doRun(run, deciding)}>
                  Accept this step
                </button>
                <button type="button" onClick={() => setDeciding([])}>
                  Stop
                </button>
              </div>
            </div>
          )}
          {!finished && deciding.length === 0 && run.status !== 'done' && plan?.planId && (
            <div className="wpg-row">
              <button type="button" onClick={() => void doRun(run)} disabled={locked}>
                Resume
              </button>
              <span className="wpg-dim">Steps that finished are not sent again.</span>
            </div>
          )}
          {finished && (result.game || game) && (
            <div className="wpg-row">
              <button type="button" onClick={() => void doVerify()} disabled={locked}>
                Verify what the game holds
              </button>
            </div>
          )}
        </section>
      )}

      {kind === 'verify' && <ProgressBar runner={runner} what="the verify" />}
      {verifyError && <p role="alert">{verifyError}</p>}
      {verify && <VerifyView v={verify} />}
    </Modal>
  );
}

export function VerifyView({ v }: { v: GmppVerifyResult }) {
  const r: GmppVerifyReport | undefined = v.report;
  if (!r) return <p role="alert">{v.status === 'done' ? 'The verify returned nothing.' : `The verify ended early (${v.status}). ${v.error ?? ''}`}</p>;
  const order = ['equal', 'converged', 'transformed', 'differs', 'gone', 'volatile', 'unverified'];
  const keys = [...order.filter((k) => k in r.counts), ...Object.keys(r.counts).filter((k) => !order.includes(k))];
  return (
    <section aria-label="Verify result">
      <h4>What the game holds</h4>
      {v.status !== 'done' && <p role="alert">The verify ended early ({v.status}): this is what was reached.</p>}
      <p role="status">{r.ok ? 'The game holds what was sent.' : 'The game differs from what was sent.'}</p>
      <ul className="wpg-counts" aria-label="Verify counts">
        {keys.map((k) => (
          <li key={k}>
            {k} <strong>{r.counts[k]}</strong>
          </li>
        ))}
      </ul>
      {r.unverifiable > 0 && <p className="wpg-dim">{r.unverifiable} attributes could not be checked (their objects could not be read).</p>}
      {r.transformed.length > 0 && (
        <details>
          <summary>Changed in a way the game is known to change ({r.transformed.length})</summary>
          <ul>
            {r.transformed.map((t) => (
              <li key={t.id}>
                {shown(t.id)}: {t.class ?? 'transformed'}
              </li>
            ))}
          </ul>
        </details>
      )}
      {r.differences.length > 0 && (
        <details open>
          <summary>Differences ({r.differences.length})</summary>
          {r.differences.map((d) => (
            <div key={d.id} className="wpg-unit">
              <h5>
                {shown(d.id)}: {d.verdict}
              </h5>
              <p>Sent</p>
              <pre className="wpg-value">{shown(d.sent)}</pre>
              {d.live !== undefined && (
                <>
                  <p>The game has</p>
                  <pre className="wpg-value">{shown(d.live)}</pre>
                </>
              )}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

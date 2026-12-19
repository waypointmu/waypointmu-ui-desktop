// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Upload dialog: choose the game profile, look at the plan (a dry run: nothing is sent), run it on the
// connection that is open, decide what a dropped connection left uncertain, and verify what the game now
// holds. Passwords are plain text and gmpp never stores them: an account is the connection in use, and a
// password is asked for only when the source creates a player, held in the host's memory for this upload.
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { recogFor, recogWords, useRecognition } from './recogniseStore';
import { hostPort, profileFor, useGameBinding, whyNot, worldName } from './binding';
import { STALE_HOURS, ago, recordUpload, recordVerify, recordVerifyResult, stalenessOf, useSync, wouldOverwrite, type CheckRecord } from './syncStore';

export interface UploadDialogProps {
  project: GmppProjectRef;
  onClose(): void;
  /** called with the build record id when the build-record link is used */
  onBuildRecord?(id: string): void;
  /** the build's own options (the workbench's -D switches and include paths), as the plan is made with them */
  argv?: string[];
  /** the main file of the build, relative to the project folder */
  entry?: string;
  /** a run finished (or stopped) under this job id: its replies can be read again by gmpp.extractMinc */
  onRunId?(id: string): void;
  /** what the build holds (for the summary the player confirms): the accounts that send, the commands and the bytes */
  build?: { accounts: string[]; commands: number; bytes: number };
}

const GAME_ID = /^[A-Za-z0-9._-]+$/;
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

export function UploadDialog({ project, onClose, onBuildRecord, argv, entry, onRunId, build }: UploadDialogProps) {
  const { bridge, root, dir, connect } = useGmppEnv();
  const runner = useRunner(bridge);
  const binding = useGameBinding(bridge, root, dir, true, project.config?.game);
  const { refresh } = binding;
  const [games, setGames] = useState<GmppGameProfile[] | null>(null);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [role, setRole] = useState<'test' | 'reference'>('test');
  const [adv, setAdv] = useState<{ id?: string; name?: string; minc?: string }>({});
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<GmppUploadPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [run, setRun] = useState<GmppUploadRunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<number[]>([]);
  const [verify, setVerify] = useState<GmppVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [kind, setKind] = useState<'plan' | 'run' | 'verify'>('plan');
  const sync = useSync(root, dir);

  // who is logged in on each open connection: asked once, when the dialog opens
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void refresh(true);
  }, [refresh]);
  useEffect(() => {
    let late = false;
    bridge
      .gamesList(root, dir)
      .then((g) => !late && setGames(g))
      .catch((e: unknown) => {
        if (!late) {
          setGames([]);
          setGamesError(sayError(e));
        }
      });
    return () => {
      late = true;
    };
  }, [bridge, root, dir]);

  const open = binding.sessions ?? [];
  // the connection that is sent to: what the player picked here, else the one the project is bound to, else the one in front
  const usable = (id: string | null): (typeof open)[number] | undefined => open.find((s) => s.id === id && whyNot(s) === null);
  const chosen = usable(picked) ?? usable(binding.boundId) ?? usable(binding.front) ?? open.find((s) => whyNot(s) === null) ?? null;
  const derived = useMemo(() => (chosen ? profileFor(chosen, games ?? []) : null), [chosen, games]);
  // a profile the project already has for this world is used as it is; its role is the one it was made with
  const existing = derived?.existing ? derived.profile : (games ?? []).find((g) => g.id === adv.id) ?? null;
  const gameId = adv.id ?? derived?.profile.id ?? '';
  const idOk = GAME_ID.test(gameId);
  const isNew = !existing;
  const roleNow = existing ? (existing.role === 'reference' ? 'reference' : 'test') : role;
  const mincPath = (adv.minc ?? existing?.bindings?.path ?? '').trim() || undefined;
  const sched = plan?.schedule ?? null;
  const planErrors = (sched?.problems ?? []).filter((p) => p.severity === 'error');
  const fatal = !!plan?.compiled.fatal || !sched;
  const players = (sched?.decls ?? []).filter((d) => d.Type === 'player');
  const sum = sched ? summarize(sched) : null;
  const locked = runner.running;
  const session = chosen;

  const pick = (id: string): void => {
    setPicked(id);
    binding.bind(id);
    setAdv({});
    setPlan(null);
    setRun(null);
    setVerify(null);
  };

  const doPlan = async (): Promise<void> => {
    setPlanError(null);
    setPlan(null);
    setRun(null);
    setVerify(null);
    try {
      // a dry run: gmpp.upload.plan sends no command to the game
      setPlan(await bridge.uploadPlan({ root, dir, argv, entry, mincPath, game: gameId || undefined, passwords: players.length ? passwords : undefined }));
    } catch (e) {
      setPlanError(sayError(e));
    }
  };

  const doRun = async (resume?: GmppUploadRunResult, accept?: number[]): Promise<void> => {
    if (!plan?.planId || !session) return;
    setKind('run');
    setRunError(null);
    setDeciding([]);
    try {
      const r = await runner.run((id) =>
        bridge.uploadRun({
          root,
          dir,
          id,
          session: session.id,
          planId: plan.planId,
          game: gameId || undefined,
          role: isNew && gameId ? roleNow : undefined,
          record: gameId ? true : undefined,
          resume: resume?.result,
          accept: accept ? Object.fromEntries(accept.map((n) => [String(n), true])) : undefined,
        }),
      );
      setRun(r);
      recordUpload(root, dir, session.id, !!r.result?.done && r.status === 'done', 'none', r.result?.game ?? (gameId || undefined), r.result?.build?.id);
      if (r.id) onRunId?.(r.id);
      setDeciding(needsDecision(r));
    } catch (e) {
      setRunError(codeOf(e) === 'not-found' ? `${sayError(e)} Plan again.` : sayError(e));
    }
  };

  const doVerify = async (): Promise<void> => {
    const g = run?.result?.game ?? gameId;
    if (!g) return;
    setKind('verify');
    setVerifyError(null);
    setVerify(null);
    try {
      const v = await runner.run((id) => bridge.uploadVerify({ root, dir, id, game: g, session: session?.id, build: run?.result?.build?.id }));
      setVerify(v);
      if (v.report) recordVerify(root, dir, v.report.ok ? 'ok' : 'differs');
      if (session) recordVerifyResult(root, dir, session.id, v);
    } catch (e) {
      setVerifyError(sayError(e));
    }
  };

  const result = run?.result;
  const finished = !!result?.done && run?.status === 'done';

  return (
    <Modal title="Upload to a game" onClose={onClose} locked={locked}>
      <div className="wpg-upload">
        <section aria-label="Send to">
          <h4>Send to</h4>
          {binding.sessions === null ? (
            <p role="status">Looking for the games you have open...</p>
          ) : open.length === 0 ? (
            <div className="wpg-none">
              <p role="status">No game is open in your world view. Open a world and connect to it, and it appears here.</p>
              {connect && (
                <button type="button" className="primary" onClick={() => (onClose(), connect())}>
                  Open a world...
                </button>
              )}
            </div>
          ) : (
            <div role="radiogroup" aria-label="Open games" className="wpg-cards">
              {open.map((s) => {
                const why = whyNot(s);
                const on = chosen?.id === s.id;
                const has = games?.find((g) => g.id === profileFor(s, games ?? []).profile.id && profileFor(s, games ?? []).existing);
                return (
                  <label key={s.id} className={`wpg-card${on ? ' on' : ''}${why ? ' off' : ''}`}>
                    <input type="radio" name="wpg-send-to" disabled={locked || !!result || why !== null} checked={on} onChange={() => pick(s.id)} aria-label={shown(worldName(s))} />
                    <span className="wpg-card-main">
                      <strong>{shown(worldName(s))}</strong>
                      <span className="wpg-dim">
                        {[hostPort(s), why ?? (s.state === 'connected' ? 'connected' : s.state), !why && (s.account ? `logged in as ${s.account}` : s.identityError ? 'account not known' : '')].filter((x): x is string => !!x).map(shown).join(' - ')}
                      </span>
                    </span>
                    {has && <span className="wpg-badge">{has.role === 'reference' ? 'Reference game' : 'Test game'}</span>}
                    {why && <span className="wpg-badge">{why}</span>}
                  </label>
                );
              })}
              {open.length > 0 && !chosen && <p role="alert">None of the open games is connected yet. Wait until one is, then it can be chosen.</p>}
            </div>
          )}
          {gamesError && <p role="alert">{gamesError}</p>}
          {binding.error && <p role="alert">{shown(binding.error)}</p>}
        </section>

        {chosen && (
          <>
            <UploadTarget root={root} dir={dir} session={chosen} />
            <fieldset className="wpg-seg" disabled={locked || !!result || !!existing}>
              <legend>This game is a</legend>
              {(['test', 'reference'] as const).map((r) => (
                <label key={r} className={roleNow === r ? 'on' : undefined}>
                  <input type="radio" name="wpg-role" checked={roleNow === r} onChange={() => setRole(r)} /> {r === 'test' ? 'Test game' : 'Reference game'}
                </label>
              ))}
              <p className="wpg-dim">{roleNow === 'test' ? 'A copy you can send to freely and try things on.' : 'The game your source is compared against: send to it with care.'}</p>
            </fieldset>
            <p className="wpg-dim wpg-quiet">
              {isNew
                ? `A game profile "${gameId}" is made for ${shown(worldName(chosen))} when the upload runs, and a build record is kept.`
                : `The game profile "${gameId}" of this project is used, and a build record is kept.`}
            </p>
            <details className="wpg-adv">
              <summary>Advanced</summary>
              <div className="wpg-fields">
                <label>
                  Game id
                  <input value={gameId} readOnly={!!derived?.existing} onChange={(e) => setAdv({ ...adv, id: e.target.value })} aria-invalid={gameId !== '' && !idOk} />
                </label>
                <label>
                  Name
                  <input value={adv.name ?? existing?.name ?? derived?.profile.name ?? ''} readOnly={!!derived?.existing} onChange={(e) => setAdv({ ...adv, name: e.target.value })} />
                </label>
                <label>
                  Minc file
                  <input value={adv.minc ?? existing?.bindings?.path ?? ''} onChange={(e) => setAdv({ ...adv, minc: e.target.value })} placeholder="created.minc" />
                </label>
              </div>
              {existing?.lastBuild && <p className="wpg-dim">Last upload: {shown(existing.lastBuild)}</p>}
            </details>
            {gameId !== '' && !idOk && <p role="alert">A game id uses letters, digits, dot, underscore and dash.</p>}
          </>
        )}
      </div>

      <div className="wpg-row">
        <button type="button" className={plan ? undefined : 'primary'} onClick={() => void doPlan()} disabled={locked || games === null || !chosen || !!result || !idOk}>
          {plan ? 'Plan again' : 'Plan upload'}
        </button>
      </div>
      {planError && <p role="alert">{planError}</p>}

      {plan && (
        <section aria-label="The plan">
          <h4>The plan</h4>
          <dl className="wpg-confirm" aria-label="Upload summary">
            <dt>Send to</dt>
            <dd>{session ? `${shown(worldName(session))} (${session.state})` : ''}</dd>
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
          {!result && <BeforeYouSend checked={sync.check && sync.check.session === session?.id ? sync.check : null} game={session ? shown(worldName(session)) : 'the game'} />}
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
                sent to {session ? shown(worldName(session)) : 'the game'}.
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
            <p role="status">The upload is done: {result.commands} commands in {result.captures} captures. {verify ? '' : 'It is not verified yet: Verify reads the game back and checks that it holds what was sent.'}</p>
          ) : (
            <p role="alert">
              {run.status === 'cancelled' ? 'Stopped.' : run.status === 'connection-lost' ? 'The connection to the game was lost.' : 'The upload did not finish.'}{' '}
              {result.stopped ? shown(result.stopped) : ''}
              <span className="wpg-dim"> Whatever was sent before it stopped stays on the game; there is no automatic undo. Steps that finished are not sent again: Resume continues from here, or fix the cause and plan again.</span>
            </p>
          )}
          {result.profileCreated && <p role="status">The game profile of {shown(result.game ?? gameId)} was created.</p>}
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
          {finished && (result.game || gameId) && (
            <div className="wpg-row">
              <button type="button" className={verify ? undefined : 'primary'} onClick={() => void doVerify()} disabled={locked}>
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

/** What the last check found, put in front of the person right where they confirm: an upload replaces the game's text with the project's. */
export function BeforeYouSend({ checked, game }: { checked: { at: number; restored?: CheckRecord['restored']; outcome: { kind: string; r?: { report?: { objects: { units: { remoteChange: string }[] }[] } } } } | null; game: string }) {
  const stale = checked ? stalenessOf(checked) : null;
  if (checked && stale)
    return (
      <p role="status" className="wpg-warn" aria-label="Before you send">
        The last check ({ago(checked.at)}, in an earlier session) is stale: {stale === 'files' ? 'your files changed since' : `it is older than ${STALE_HOURS} hours`}, so it is not shown as what {game} holds now. An upload replaces what is on the game with the project&apos;s text, including anything the game changed on its own. You can close this, run Check for changes in the Game tab, and come back.
      </p>
    );
  if (!checked || checked.outcome.kind !== 'result' || !checked.outcome.r?.report)
    return (
      <p role="status" className="wpg-dim" aria-label="Before you send">
        {game} has not been checked for changes since the app started. An upload replaces what is on the game with the project&apos;s text, including anything the game changed on its own. You can close this, run Check for changes in the Game tab, and come back.
      </p>
    );
  const n = wouldOverwrite(checked.outcome.r.report);
  return n > 0 ? (
    <p role="status" className="wpg-warn" aria-label="Before you send">
      The last check ({ago(checked.at)}) found {n} {n === 1 ? 'attribute' : 'attributes'} the game changed or deleted. Uploading replaces {n === 1 ? 'it' : 'them'} with the project&apos;s text. Review {n === 1 ? 'it' : 'them'} in the Game tab first if that is not what you want.
    </p>
  ) : (
    <p role="status" className="wpg-dim" aria-label="Before you send">
      The last check ({ago(checked.at)}) found nothing on {game} that this upload would replace.
    </p>
  );
}

const VERIFY_WORDS: Record<string, string> = {
  equal: 'as sent',
  converged: 'same on both sides',
  transformed: 'changed by the game itself',
  differs: 'different from what was sent',
  gone: 'missing on the game',
  volatile: 'changes by itself, not compared',
  unverified: 'could not be read',
};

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
          <li key={k} title={`Class: ${k}`}>
            {VERIFY_WORDS[k] ?? k} <strong>{r.counts[k]}</strong>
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

/** Under "Send to": whether the chosen game is a good one to upload to, from the look at it (a game that matches existing/ is the original). */
export function UploadTarget({ root, dir, session }: { root: string; dir: string; session: GmppSession }) {
  const rec = recogFor(useRecognition(root, dir), session);
  const w = rec && rec.status === 'done' ? recogWords(rec) : null;
  if (!w || !w.uploadHead) return null;
  return (
    <p className={`wpg-target wpg-target-${w.target}`} role={w.target === 'good' ? 'status' : 'note'} aria-label="Upload target">
      <strong>{w.target === 'good' ? 'Good upload target.' : 'Careful.'}</strong> {w.uploadHead}.
    </p>
  );
}

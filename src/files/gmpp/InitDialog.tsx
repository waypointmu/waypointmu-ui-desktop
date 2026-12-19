// SPDX-License-Identifier: GPL-3.0-or-later
//
// "Start a project from a game": choose the objects (a list of dbrefs, or pasted text), the source (the game
// connection that is open, or a dump file) and the folder (the one the File Manager is looking at), run
// gmpp.init, and show what it made: the files, the attributes, and whether the round trip passed. The new
// project is opened from here.
import { useEffect, useState } from 'react';
import { shown, type FileBackend } from '@common/files';
import type { GmppBridge } from '../gmppBridge';
import type { GmppInitJob, GmppSession } from '../gmppTypes';
import { Modal, ProgressBar, parseObjects, sayError, useRunner } from './shared';
import { problemLines } from './GamePanel';

export interface InitDialogProps {
  bridge: GmppBridge;
  root: string;
  /** the folder the project goes into (root-relative; "" is the root) */
  dir: string;
  backend: FileBackend;
  /** the game connection in use, or null */
  session: GmppSession | null;
  /** the live calls exist in this build */
  live: boolean;
  onClose(): void;
  /** opens the new project in the File Manager */
  onOpenProject(dir: string): void;
}

/** "init not-empty: ..." -> "not-empty": the code of an init refusal in the host's message. */
export const initCode = (message: string): string => /^init (\S+):/.exec(message)?.[1] ?? '';

export function InitDialog({ bridge, root, dir, backend, session, live, onClose, onOpenProject }: InitDialogProps) {
  const runner = useRunner(bridge);
  const [text, setText] = useState('');
  const [source, setSource] = useState<'connection' | 'dump'>(live && session ? 'connection' : 'dump');
  const [dumpPath, setDumpPath] = useState('');
  const [dumps, setDumps] = useState<string[]>([]);
  const [game, setGame] = useState('');
  const [force, setForce] = useState(false);
  const [job, setJob] = useState<GmppInitJob | null>(null);
  const [error, setError] = useState<{ message: string; code: string } | null>(null);
  const { ok: objects, bad } = parseObjects(text);

  useEffect(() => {
    let late = false;
    backend
      .list(dir)
      .then((l) => !late && setDumps(l.filter((e) => !e.dir && !e.private).map((e) => e.path)))
      .catch(() => {});
    return () => {
      late = true;
    };
  }, [backend, dir]);

  const ready = !runner.running && bad.length === 0 && (source === 'connection' ? objects.length > 0 && !!session : dumpPath !== '');

  const start = async (): Promise<void> => {
    setError(null);
    setJob(null);
    try {
      const r = await runner.run((id) =>
        bridge.init({
          root,
          dir,
          id,
          ...(source === 'connection' ? { fetch: true } : { dumpPath, allInDump: objects.length === 0 }),
          ...(objects.length ? { objects } : {}),
          ...(game.trim() ? { game: game.trim() } : {}),
          ...(force ? { force: true } : {}),
        }),
      );
      setJob(r);
    } catch (e) {
      const message = sayError(e);
      setError({ message, code: initCode(message) });
    }
  };

  const r = job?.result;
  const probs = problemLines(job?.fetch);
  return (
    <Modal title="Start a project from a game" onClose={onClose} locked={runner.running} wide>
      <p>
        The project goes into <strong>{dir === '' ? 'the top folder' : shown(dir)}</strong>. Only the objects you name are read; their code is saved as
        files in existing/ (not to be edited) and changes/ (yours).
      </p>
      {!r && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void start();
          }}
        >
          <label>
            Objects (numbers like #123, separated by spaces, commas or lines; paste a list)
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-invalid={bad.length > 0} />
          </label>
          {bad.length > 0 && <p role="alert">Not an object number: {bad.map(shown).join(', ')}</p>}
          {objects.length > 0 && <p className="wpg-dim">{objects.length} objects.</p>}
          <fieldset className="wpg-inline">
            <legend>Where the code is read from</legend>
            <label>
              <input type="radio" name="wpg-src" checked={source === 'connection'} disabled={!live || !session} onChange={() => setSource('connection')} /> The game I am connected to
              {live && session ? ` (${shown(session.name)})` : ''}
            </label>
            <label>
              <input type="radio" name="wpg-src" checked={source === 'dump'} onChange={() => setSource('dump')} /> A dump file
            </label>
          </fieldset>
          {live && !session && <p className="wpg-dim">No game is connected, so the code can only be read from a dump file.</p>}
          {!live && <p className="wpg-dim">This build cannot read from a game yet; use a dump file.</p>}
          {source === 'dump' && (
            <div className="wpg-fields">
              <label>
                Dump file
                <select value={dumps.includes(dumpPath) ? dumpPath : ''} onChange={(e) => setDumpPath(e.target.value)}>
                  <option value="">Choose a file in this folder...</option>
                  {dumps.map((p) => (
                    <option key={p} value={p}>
                      {shown(p)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                or its path
                <input value={dumpPath} onChange={(e) => setDumpPath(e.target.value)} placeholder="dumps/game.db" />
              </label>
              {objects.length === 0 && <p className="wpg-dim">With no objects named, every object in the dump is used.</p>}
            </div>
          )}
          <label>
            Game id (optional)
            <input value={game} onChange={(e) => setGame(e.target.value)} />
          </label>
          {error?.code === 'not-empty' && (
            <label>
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Replace the files that are already there (nothing is deleted)
            </label>
          )}
          <ProgressBar runner={runner} what="reading the game" />
          {error && (
            <p role="alert">{error.code === 'not-empty' ? 'That folder already has files. Choose an empty folder, or replace the files that are in the way.' : error.message}</p>
          )}
          <div className="wpg-row">
            <button type="submit" className="primary" disabled={!ready}>
              Start the project
            </button>
            <button type="button" onClick={onClose} disabled={runner.running}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {job && job.status !== 'done' && (
        <p role="alert">
          {job.status === 'cancelled' ? 'Stopped.' : job.status === 'connection-lost' ? 'The connection to the game was lost.' : (job.error ?? 'It failed.')}
          {r ? '' : ' Nothing was written.'}
        </p>
      )}
      {probs.errors.length > 0 && (
        <ul role="alert" aria-label="Objects that could not be read">
          {probs.errors.map((l, i) => (
            <li key={i}>{shown(l)}</li>
          ))}
        </ul>
      )}
      {r && (
        <section aria-label="What was made">
          <h4>What was made</h4>
          <p role="status">
            {r.objects.length} objects, {r.attributes} attributes, {r.files.length} files.{' '}
            <strong>{r.verified ? 'Round trip: PASS' : 'Round trip: FAILED'}</strong>
            {r.verified ? ' (the files compile back to exactly what the game holds).' : '.'}
          </p>
          <p>Objects: {r.objects.map(shown).join(', ')}</p>
          <details>
            <summary>{r.files.length} files</summary>
            <ul>
              {r.files.slice(0, 200).map((f) => (
                <li key={f}>{shown(f)}</li>
              ))}
            </ul>
          </details>
          {(r.leftOut ?? []).length > 0 && <p>Left out: {r.leftOut!.map(shown).join(', ')}</p>}
          {(r.replaced ?? []).length > 0 && <p>Replaced: {r.replaced!.map(shown).join(', ')}</p>}
          {(r.notes ?? []).map((n) => (
            <p key={n} className="wpg-dim">
              {shown(n)}
            </p>
          ))}
          <div className="wpg-row">
            <button type="button" className="primary" onClick={() => onOpenProject(dir)}>
              Open the project
            </button>
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </section>
      )}
    </Modal>
  );
}

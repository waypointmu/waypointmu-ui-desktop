/**
 * Cloud sync's small window, from the File Manager's status button: where things stand, pause, what
 * needs a look, and files in the cloud that this computer does not take yet. Choosing files is in the
 * File Manager itself.
 */
import { useState, type FormEvent } from 'react';
import { Dialog } from '@common/components/dialogs/Dialog';
import { signIn } from '../store';
import { answerWarning, askSync, setPaused, syncSoon, unlockWithPassword, useSync, type SyncState } from './service';
import { chosen } from './rules';

const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The status button's words. */
export function summary(s: SyncState): string {
  if (s.phase === 'signedout') return 'Sign in';
  if (s.phase === 'locked') return 'Locked';
  if (s.phase === 'nocap' || s.phase === 'nokey') return 'Not available';
  if (s.phase !== 'ready') return '…';
  if (s.paused) return 'Paused';
  if (s.error) return 'Needs attention';
  if (s.conflicts.length) return s.conflicts.length === 1 ? '1 conflict' : `${s.conflicts.length} conflicts`;
  if (s.busy) return 'Syncing…';
  if (s.rows.some((r) => r.selected && r.state === 'blocked')) return 'Needs attention';
  if (!Object.values(s.rules).some(Boolean)) return 'Nothing chosen';
  return s.rows.some((r) => r.selected && r.state === 'pending') ? 'Waiting' : 'Up to date';
}

/** The warning shown before a startup file is ticked. */
export function StartupWarning() {
  const warn = useSync((s) => s.warn);
  if (!warn.length) return null;
  return (
    <Dialog title="Sync a startup file?" onClose={() => answerWarning(false)} className="sync-dialog">
      <p>
        <strong>{warn.join(', ')}</strong> runs commands on this computer when the app starts. Once it syncs, changes made on your other devices are downloaded by themselves and run here at the next start. If your cloud already holds a different one, it takes this file’s name and yours is kept beside it.
      </p>
      <div className="actions">
        <button type="button" onClick={() => answerWarning(false)}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={() => answerWarning(true)}>
          Sync it
        </button>
      </div>
    </Dialog>
  );
}

export function SyncPanel({ onClose }: { onClose(): void }) {
  const s = useSync();
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState('');

  const unlockNow = (e: FormEvent) => {
    e.preventDefault();
    const typed = password;
    setPassword('');
    setWrong('');
    void unlockWithPassword(typed).catch((err: unknown) => setWrong(say(err)));
  };

  const elsewhere = s.rows.filter((r) => !r.local && !chosen(s.rules, r.path));
  const stuck = s.rows.filter((r) => r.selected && r.state === 'blocked');

  return (
    <Dialog title="Cloud sync" onClose={onClose} className="sync-dialog">
      {s.error && <p role="alert">{s.error}</p>}
      {s.phase === 'signedout' && (
        <>
          <p>Sign in to Waypoint Online to keep chosen files the same on your devices.</p>
          <button type="button" className="primary" onClick={signIn}>
            Sign In to Waypoint Online
          </button>
        </>
      )}
      {s.phase === 'nocap' && <p>Your account does not include cloud sync.</p>}
      {s.phase === 'nokey' && (
        <>
          <p>Your account has no sync key yet. Signing in again makes one.</p>
          <button type="button" className="primary" onClick={signIn}>
            Sign in again
          </button>
        </>
      )}
      {s.phase === 'locked' && (
        <form onSubmit={unlockNow}>
          <p>
            Signing in could not open your synced files. That happens when they were locked under an earlier password (after a password reset, say). Sign in to the WaypointMU web app and open Cloud sync there, which moves them to your current
            password, then sign in here again. Or enter the earlier password now.
          </p>
          {wrong && <p role="alert">{wrong}</p>}
          <label className="field">
            <span>Password your files were locked with</span>
            <input type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} />
          </label>
          <div className="actions">
            <button type="button" onClick={signIn}>
              Sign in again
            </button>
            <button type="submit" className="primary" disabled={!password}>
              Unlock
            </button>
          </div>
        </form>
      )}
      {s.phase === 'ready' && (
        <>
          <p role="status">
            <strong>{summary(s)}</strong>
          </p>
          <p>
            Right-click a file or folder and choose Sync. Only your startup files and what is in <code>{s.folder}</code> can sync. Deleting a file, or choosing Don&rsquo;t sync, keeps the cloud copy.
          </p>
          {s.conflicts.length > 0 && (
            <>
              <h3>Changed in two places</h3>
              <p>The cloud&rsquo;s version has the file&rsquo;s name; yours was kept beside it. Delete the copy when you are done with it.</p>
              <ul>
                {s.conflicts.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          )}
          {(stuck.length > 0 || s.problems.length > 0) && (
            <ul>
              {stuck.map((r) => (
                <li key={r.path}>
                  {r.path}: {r.why}
                </li>
              ))}
              {s.problems.filter((p) => !stuck.some((r) => p.startsWith(`${r.path}:`))).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {elsewhere.length > 0 && (
            <>
              <h3>In your cloud, not on this computer</h3>
              <ul className="sync-elsewhere">
                {elsewhere.map((r) => (
                  <li key={r.path}>
                    <span>{r.path}</span>
                    <button type="button" aria-label={`Sync ${r.path}`} onClick={() => askSync([r.path], true)}>
                      Sync
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="actions">
            <button type="button" onClick={() => void syncSoon()} disabled={s.busy || s.paused}>
              Check now
            </button>
            <button type="button" className="primary" onClick={() => void setPaused(!s.paused)}>
              {s.paused ? 'Resume sync' : 'Pause sync'}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

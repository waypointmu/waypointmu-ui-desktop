// SPDX-License-Identifier: GPL-3.0-or-later
//
// The preview of a write to gmpp-project.json: what the file holds now against what it would hold, line by
// line, the keys that change, and a warning when saving reformats more than the options. Saving passes back
// the plan's token; a file that changed since is a conflict and nothing is written.
import { useState } from 'react';
import { shown } from '@common/files';
import { GmppError } from '../../gmppBridge';
import type { GmppConfigPlan } from '../../gmppTypes';
import { Modal, sayError } from '../shared';

export interface DiffLine {
  kind: ' ' | '+' | '-';
  text: string;
}

/** A line diff by longest common subsequence (project files are small). */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n');
  const b = after === '' ? [] : after.replace(/\n$/, '').split('\n');
  const n = a.length;
  const m = b.length;
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) (out.push({ kind: ' ', text: a[i] }), i++, j++);
    else if (t[i + 1][j] >= t[i][j + 1]) out.push({ kind: '-', text: a[i++] });
    else out.push({ kind: '+', text: b[j++] });
  }
  while (i < n) out.push({ kind: '-', text: a[i++] });
  while (j < m) out.push({ kind: '+', text: b[j++] });
  return out;
}

export function ConfigPlanDialog({
  plan,
  create,
  save,
  replan,
  onClose,
  onSaved,
}: {
  plan: GmppConfigPlan;
  /** the file does not exist: this makes it */
  create: boolean;
  save(token: string): Promise<unknown>;
  /** plan again (after a conflict) */
  replan(): Promise<GmppConfigPlan>;
  onClose(): void;
  onSaved(): void;
}) {
  const [cur, setCur] = useState(plan);
  const [err, setErr] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const diff = lineDiff(cur.before, cur.after);
  const go = async (): Promise<void> => {
    setBusy(true);
    setErr('');
    try {
      await save(cur.token);
      onSaved();
    } catch (e) {
      if (e instanceof GmppError && e.code === 'conflict') {
        setConflict(true);
        setErr('The project file changed since this preview. Look at the new preview before saving.');
      } else setErr(sayError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={create ? 'Create gmpp-project.json' : 'Save to gmpp-project.json'} onClose={onClose} wide>
      <p>{shown(cur.path)} {cur.exists ? '' : '(does not exist yet)'}</p>
      {cur.fields.length > 0 && <p>Keys that change: {cur.fields.map(shown).join(', ')}</p>}
      {cur.reformats && <p role="alert" className="wpg-warn">The file is not in the layout gmpp writes, so saving rewrites more than the options that changed.</p>}
      {!cur.changed && <p role="status">Nothing would change.</p>}
      <pre className="wbdiff" aria-label="Changes to the project file">
        {diff.map((l, i) => (
          <span key={i} className={`wbdiff-${l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : 'same'}`}>{l.kind} {shown(l.text)}{'\n'}</span>
        ))}
      </pre>
      {err && <p role="alert">{err}</p>}
      <div className="wpg-row">
        {conflict ? (
          <button type="button" onClick={() => void replan().then((p) => (setCur(p), setConflict(false), setErr(''))).catch((e: unknown) => setErr(sayError(e)))}>Show the new preview</button>
        ) : (
          <button type="button" className="primary" disabled={busy || (!cur.changed && cur.exists)} onClick={() => void go()}>{create ? 'Create the file' : 'Save'}</button>
        )}
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

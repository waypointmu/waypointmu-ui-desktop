// SPDX-License-Identifier: GPL-3.0-or-later
//
// The include tree of the main file (gmpp.includes) for the sidebar. Each edge shows its state by a mark AND
// words: ok, missing, ambiguous, cycle, outside the project, switched off. A click opens the file (a missing or
// off one: the #include line). A missing edge offers "Create from <name>.stub" when that file is there, and for a
// minc file "Extract from the last upload reply". Nothing is overwritten without a question.
import { useEffect, useState, type ReactNode } from 'react';
import { shown } from '@common/files';
import { GmppError } from '../../gmppBridge';
import type { GmppIncludeNode } from '../../gmppTypes';
import { sayError } from '../shared';
import { useWb } from './context';
import { absOf } from './store';
import { words } from './words';

export const STATE_MARK: Record<string, { mark: string; text: string }> = {
  ok: { mark: '\u2713', text: 'ok' },
  missing: { mark: '\u2717', text: 'missing' },
  ambiguous: { mark: '!', text: 'ambiguous' },
  cycle: { mark: '\u21bb', text: 'cycle' },
  outside: { mark: '\u2197', text: 'outside the project' },
  off: { mark: '\u2016', text: 'switched off by a condition' },
};
export const stateOf = (s: string): { mark: string; text: string } => STATE_MARK[s] ?? { mark: '?', text: s };

export function IncludePane() {
  const w = useWb();
  const tree = w.state.tree;
  if (w.state.error && !tree) return <p role="alert" className="wpp-note">{shown(words(w.state.error))}</p>;
  if (!tree) return <p role="status" className="wpp-note">Reading the includes...</p>;
  const t = tree;
  return (
    <div className="wbi">
      <h3>Includes</h3>
      <p className="wpp-note" aria-label="Include counts">
        {t.files} files, {t.missing} missing, {t.ambiguous} ambiguous, {t.cycles} cycles, {t.off} switched off, {t.outside} outside
      </p>
      <ul className="wpp-tree" aria-label="Include tree">
        <Node n={t.node} key="root" top />
      </ul>
      <p className="wpp-note">Main file: {shown(t.node.name)}</p>
    </div>
  );
}

function Node({ n, top }: { n: GmppIncludeNode; top?: boolean }): ReactNode {
  const w = useWb();
  const st = stateOf(n.state);
  const [stub, setStub] = useState(false);
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState<null | { kind: 'stub' | 'minc' }>(null);
  const missing = n.state === 'missing';
  const target = n.path || n.name;
  useEffect(() => {
    if (!missing || w.readOnly) return;
    let late = false;
    void w.host.backend.stat(absOf(w.dir, `${n.tried?.[0] ?? target}.stub`)).then((s) => !late && setStub(!!s && !s.dir)).catch(() => !late && setStub(false));
    return () => {
      late = true;
    };
  }, [missing, target, w.dir, w.readOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const place = n.tried?.[0] ?? target;
  const isMinc = /\.minc$/i.test(place);
  const open = (): void => {
    if (n.state === 'ok' || n.state === 'cycle' || n.state === 'ambiguous') w.openFile(n.path || n.name);
    else if (n.from?.file) w.openFile(n.from.file, n.from.line);
  };
  const fromStub = async (overwrite: boolean): Promise<void> => {
    const be = w.host.backend;
    const dest = absOf(w.dir, place);
    try {
      if (!overwrite && (await be.stat(dest))) return void setConfirm({ kind: 'stub' });
      await be.write(dest, await be.read(`${dest}.stub`));
      setMsg(`${place} was made from ${place}.stub.`);
      setConfirm(null);
      await w.bridge.reloadAll(w.root, w.dir).catch(() => {});
      w.host.onFilesChanged();
      void w.store.refresh();
    } catch (e) {
      setMsg(sayError(e));
    }
  };
  const extract = async (overwrite: boolean): Promise<void> => {
    try {
      const r = await w.bridge.extractMinc(w.root, w.dir, { uploadResultId: w.lastUpload ?? undefined, path: place, overwrite });
      if (!r.written) return void setMsg(r.reason ?? 'The reply had no NAME | #dbref lines.');
      setMsg(`${place} was written with ${r.names.length} names.`);
      setConfirm(null);
      await w.bridge.reloadAll(w.root, w.dir).catch(() => {});
      w.host.onFilesChanged();
      void w.store.refresh();
    } catch (e) {
      if (e instanceof GmppError && e.code === 'exists') setConfirm({ kind: 'minc' });
      else setMsg(sayError(e));
    }
  };
  const off = n.state === 'off';
  return (
    <li className={`wbi-node wbi-${n.state}`}>
      <button type="button" className={`wpp-row wpp-inc-${n.state}`} aria-current={top ? undefined : undefined} aria-label={`${n.name}: ${st.text}${n.repeated ? ', repeated' : ''}`} onClick={open}>
        <span className="wbi-mark" aria-hidden="true">{st.mark}</span>
        <span className="wpp-name">{shown(n.name)}</span>
        {!top && <span className="wpp-mark">{st.text}{n.repeated ? ', repeated' : ''}</span>}
      </button>
      {off && <p className="wpp-note wbi-why">Not read: the #include stands in a branch a condition leaves out.</p>}
      {(missing || n.state === 'ambiguous') && (
        <div className="wbi-info">
          {missing && n.tried && n.tried.length > 0 && <p className="wpp-note">Looked in: {n.tried.map(shown).join(', ')}</p>}
          {n.state === 'ambiguous' && n.candidates && <p className="wpp-note">Found as: {n.candidates.map(shown).join(' and ')}. The first one is used.</p>}
        </div>
      )}
      {missing && !w.readOnly && (
        <div className="wpp-acts">
          {stub && <button type="button" onClick={() => void fromStub(false)}>Create from {shown(place)}.stub</button>}
          {isMinc && (
            <button type="button" disabled={!w.lastUpload} title={w.lastUpload ? '' : 'Run an upload that prints NAME | #dbref lines first'} onClick={() => void extract(false)}>
              Extract from the last upload reply
            </button>
          )}
        </div>
      )}
      {confirm && (
        <div className="wpp-confirm" role="alertdialog" aria-label="Overwrite">
          <p>{shown(place)} already exists. Overwrite it?</p>
          <button type="button" onClick={() => void (confirm.kind === 'stub' ? fromStub(true) : extract(true))}>Overwrite {shown(place)}</button>
          <button type="button" onClick={() => setConfirm(null)}>Keep it</button>
        </div>
      )}
      {msg && <p className="wpp-note" role="status">{shown(msg)}</p>}
      {n.children.length > 0 && <ul>{n.children.map((c, i) => <Node key={`${c.name}.${i}`} n={c} />)}</ul>}
    </li>
  );
}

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
import { gameName, useBaseline } from '../baselineStore';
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

/** Every file of the tree once, with how many times it is included (the first edge is kept for its state). */
export function uniqueFiles(root: GmppIncludeNode): { node: GmppIncludeNode; times: number }[] {
  const by = new Map<string, { node: GmppIncludeNode; times: number }>();
  const walk = (n: GmppIncludeNode): void => {
    const k = n.path || n.name;
    const have = by.get(k);
    if (have) have.times++;
    else by.set(k, { node: n, times: 1 });
    n.children.forEach(walk);
  };
  walk(root);
  return [...by.values()];
}

/** The tooltip for a row: the full path, and why it is dimmed or marked. */
const tip = (n: GmppIncludeNode, times = 1): string =>
  [n.path || n.name, n.state === 'off' ? 'Not read: the #include stands in a branch a condition leaves out' : n.state !== 'ok' ? stateOf(n.state).text : '', times > 1 ? `included ${times} times` : ''].filter(Boolean).join(' - ');

export function IncludePane() {
  const w = useWb();
  const tree = w.state.tree;
  const [mode, setMode] = useState<'order' | 'folder'>('order');
  const [q, setQ] = useState('');
  const bl = useBaseline(w.root, w.dir);
  if (w.state.error && !tree) return <p role="alert" className="wpp-note">{shown(words(w.state.error))}</p>;
  if (!tree) return <p role="status" className="wpp-note">Reading the includes...</p>;
  const t = tree;
  const problems = t.missing + t.ambiguous + t.cycles + t.outside;
  const needle = q.trim().toLowerCase();
  const files = uniqueFiles(t.node);
  const found = needle ? files.filter((f) => (f.node.path || f.node.name).toLowerCase().includes(needle)) : [];
  const folders = new Map<string, typeof files>();
  for (const f of files) {
    const p = f.node.path || f.node.name;
    const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.';
    folders.set(d, [...(folders.get(d) ?? []), f]);
  }
  return (
    <div className="wbi">
      <div className="wbi-head">
        <strong className="wbi-proj" title={w.dir}>{shown(w.dir === '.' || w.dir === '' ? 'Project' : w.dir.slice(w.dir.lastIndexOf('/') + 1))}</strong>
        <span className="wbi-main" title={`Main file: ${t.node.name}`}>{shown(t.node.name)}</span>
      </div>
      {bl.status?.labeled && (
        <p className="wpp-note wbi-baseline" title="existing/ is generated from the store: binding the project to another game swaps it">
          existing/<span className="wpg-pill">baseline of {shown(gameName(bl.status.game ?? '', w.binding.sessions))}</span>
          {((bl.status.edited ?? []).length > 0) && <span className="wpg-pill" role="status">{(bl.status.edited ?? []).length} edited by hand</span>}
        </p>
      )}
      {/* the sentence is for screen readers and the tooltip; the chips are what is seen */}
      <p role="group" className="wbi-sr" aria-label="Include counts">{t.files} files, {t.missing} missing, {t.ambiguous} ambiguous, {t.cycles} cycles, {t.off} switched off, {t.outside} outside</p>
      <div className="wbi-chips" aria-hidden="true" title={`${t.files} files, ${t.missing} missing, ${t.ambiguous} ambiguous, ${t.cycles} cycles, ${t.off} switched off, ${t.outside} outside`}>
        <span className="wbi-chip">{t.files} files</span>
        <span className={`wbi-chip${problems ? ' warn' : ''}`}>{problems} problems</span>
        {t.off > 0 && <span className="wbi-chip">{t.off} off</span>}
      </div>
      <div className="wbi-tools">
        <input type="search" aria-label="Filter project files" placeholder="Filter files" value={q} onChange={(e) => setQ(e.target.value)} />
        <div role="group" aria-label="Show the files" className="wbi-seg">
          <button type="button" aria-pressed={mode === 'order'} onClick={() => setMode('order')}>In include order</button>
          <button type="button" aria-pressed={mode === 'folder'} onClick={() => setMode('folder')}>By folder</button>
        </div>
      </div>
      {needle ? (
        <ul className="wpp-tree wbi-flat" aria-label="Matching files">
          {found.map((f) => <FileRow key={f.node.path || f.node.name} f={f} />)}
          {found.length === 0 && <li className="wpp-note">No file matches.</li>}
        </ul>
      ) : mode === 'folder' ? (
        <div role="group" className="wbi-folders" aria-label="Files by folder">
          {[...folders.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, list]) => (
            <details key={d} open className="wbi-folder">
              <summary title={d}>{shown(d === '.' ? 'project folder' : d)} <span className="wbi-n">{list.length}</span>{bl.status?.labeled && (d === bl.status.root || d.startsWith(bl.status.root + '/')) && <span className="wpg-pill">baseline of {shown(gameName(bl.status.game ?? '', w.binding.sessions))}</span>}</summary>
              <ul className="wpp-tree wbi-flat">
                {list.map((f) => <FileRow key={f.node.path || f.node.name} f={f} base />)}
              </ul>
            </details>
          ))}
        </div>
      ) : (
        <ul className="wpp-tree" aria-label="Include tree">
          <Node n={t.node} key="root" top />
        </ul>
      )}
    </div>
  );
}

/** A file of the project as one row: quiet unless something is notable. */
function FileRow({ f, base }: { f: { node: GmppIncludeNode; times: number }; base?: boolean }) {
  const w = useWb();
  const { node: n, times } = f;
  const st = stateOf(n.state);
  const bl = useBaseline(w.root, w.dir);
  const edited = (bl.status?.edited ?? []).includes(n.path || n.name);
  const name = base ? (n.path || n.name).slice((n.path || n.name).lastIndexOf('/') + 1) : n.path || n.name;
  return (
    <li className={`wbi-node wbi-${n.state}`}>
      <button
        type="button"
        className={`wpp-row wpp-inc-${n.state}`}
        title={tip(n, times)}
        aria-label={`${n.path || n.name}: ${st.text}`}
        aria-current={w.host.openPath !== null && n.path === w.host.openPath ? 'true' : undefined}
        onClick={() => (n.state === 'ok' || n.state === 'cycle' || n.state === 'ambiguous' ? w.openFile(n.path || n.name) : n.from?.file && w.openFile(n.from.file, n.from.line))}
      >
        <span className="wbi-mark" aria-hidden="true">{st.mark}</span>
        <span className="wpp-name">{shown(name)}</span>
        {n.state !== 'ok' && <span className="wpp-mark">{st.text}</span>}
        {times > 1 && <span className="wpp-mark">x{times}</span>}
        {edited && <span className="wpp-mark">edited by hand</span>}
      </button>
    </li>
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
  return (
    <li className={`wbi-node wbi-${n.state}`}>
      <button type="button" className={`wpp-row wpp-inc-${n.state}`} title={tip(n)} aria-label={`${n.name}: ${st.text}${n.repeated ? ', repeated' : ''}`} onClick={open}>
        <span className="wbi-mark" aria-hidden="true">{st.mark}</span>
        <span className="wpp-name">{shown(n.name)}</span>
        {!top && (n.state !== 'ok' || n.repeated) && <span className="wpp-mark">{n.state !== 'ok' ? st.text : ''}{n.repeated ? (n.state !== 'ok' ? ', again' : 'again') : ''}</span>}
      </button>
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

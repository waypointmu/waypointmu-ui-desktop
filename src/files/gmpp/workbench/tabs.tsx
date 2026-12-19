// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench's results tabs: Commands, Problems, Defines, Include, Dry run. Each is registered with
// registerWorkspaceTab (scope "workbench"), so the pane that shows them is the one the Game tab lives in. They
// read the workbench through useWb(); a tab that needs a report beyond the build asks for it when first shown.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { shown } from '@common/files';
import type { GmppDefinedName, GmppOutCommand, GmppOutputProblem } from '../../gmppTypes';
import { registerWorkspaceTab } from '../GmppWorkspace';
import { useWb, type WbContext } from './context';
import { stateOf } from './IncludePane';
import { COMMAND_PAGE } from './store';
import { SaveAsBox } from './SaveAsBox';
import { VList } from './VList';

const MAX_LINE = 4095;
const COMMAND_LIMIT = 20000;
const where = (file?: string, line?: number): string => (file ? `${shown(file)}${line ? `:${line}` : ''}` : '');

// ---- Commands

export function useCommands(): { rows: GmppOutCommand[]; total: number; loading: boolean } {
  const { store, state } = useWb();
  const id = state.summary?.id ?? '';
  const [rows, setRows] = useState<GmppOutCommand[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let late = false;
    if (!id) return;
    setLoading(true);
    void (async () => {
      const all: GmppOutCommand[] = [];
      let from = 0;
      let t = 0;
      try {
        while (from >= 0 && all.length < COMMAND_LIMIT) {
          const r = await store.commands(from, COMMAND_PAGE);
          if (late) return;
          all.push(...r.commands);
          t = r.total;
          from = r.next;
          setRows([...all]);
          setTotal(t);
        }
      } catch {
        /* the pane says nothing: the output pane shows the error */
      }
      if (!late) setLoading(false);
    })();
    return () => {
      late = true;
    };
  }, [id, store]);
  return { rows, total, loading };
}

export function CommandsTab() {
  const w = useWb();
  const { rows, total, loading } = useCommands();
  const [q, setQ] = useState('');
  const shownRows = useMemo(() => {
    const f = q.trim().toLowerCase();
    return f ? rows.filter((r) => `${r.kind} ${r.object ?? ''} ${r.attr ?? ''} ${r.text} ${r.source[0]?.file ?? ''}`.toLowerCase().includes(f)) : rows;
  }, [rows, q]);
  return (
    <div className="wbr">
      <div className="wbr-bar">
        <input aria-label="Filter commands" placeholder="Filter commands" value={q} onChange={(e) => setQ(e.target.value)} />
        <span role="status">{shownRows.length === total ? `${total} commands` : `${shownRows.length} of ${total} commands`}{loading ? ', reading...' : ''}</span>
      </div>
      <div className="wbr-head" aria-hidden="true">
        <span>Kind</span><span>Object</span><span>Attribute</span><span>Origin</span><span>Size</span><span>Flags</span>
      </div>
      <VList
        ariaLabel="Commands"
        count={shownRows.length}
        rowHeight={26}
        render={(i) => {
          const c = shownRows[i];
          const s = c.source[0];
          return (
            <button key={c.index} type="button" className="wbr-row" style={{ height: 26 }} title={shown(c.text)} onClick={() => s && w.openFile(s.file, s.line)}>
              <span>{c.marker ? `marker (${c.marker})` : c.kind}</span>
              <span>{shown(c.object ?? '')}</span>
              <span>{shown(c.attr ?? '')}</span>
              <span>{where(s?.file, s?.line)}</span>
              <span>{c.bytes} bytes</span>
              <span>{[c.tooLong ? 'too long' : '', c.overridden ? 'overridden' : '', c.truncated ? 'text cut' : ''].filter(Boolean).join(', ')}</span>
            </button>
          );
        }}
      />
    </div>
  );
}

// ---- Problems

export interface ProblemRow {
  severity: string;
  message: string;
  file: string;
  line: number;
  via?: string;
  source: 'build' | 'lint';
}
const RANK: Record<string, number> = { error: 0, warning: 1, info: 2 };

/** The build's problems and the lint findings of the files looked at, worst first. */
export function problemRows(w: Pick<WbContext, 'state'>): ProblemRow[] {
  const out: ProblemRow[] = [];
  for (const p of w.state.summary?.problems ?? []) out.push(rowOf(p));
  for (const [file, list] of Object.entries(w.state.lint)) {
    for (const f of list) {
      const line = f.line ?? 0;
      const message = f.label ? `${f.label}: ${f.message}` : f.message;
      if (!out.some((o) => o.file === (f.file ?? file) && o.line === line && o.message === message)) out.push({ severity: f.severity, message, file: f.file ?? file, line, source: 'lint' });
    }
  }
  return out.sort((a, b) => (RANK[a.severity] ?? 3) - (RANK[b.severity] ?? 3));
}
function rowOf(p: GmppOutputProblem): ProblemRow {
  const via = p.includedFrom?.length ? p.includedFrom.map((s) => `${s.file}:${s.line}`).join(' < ') : undefined;
  return { severity: p.severity, message: p.message, file: p.file ?? '', line: p.line ?? 0, via, source: 'build' };
}

const SEV: Record<string, string> = { error: '\u2715 error', warning: '! warning', info: 'i info' };

export function ProblemsTab() {
  const w = useWb();
  const rows = problemRows(w);
  if (!w.state.summary) return <p className="wpp-note" role="status">No build yet.</p>;
  if (rows.length === 0) return <p className="wpp-note" role="status">No problems.</p>;
  return (
    <ul className="wbr-list" aria-label="Problems">
      {rows.map((r, i) => (
        <li key={i} className={`wbr-sev-${r.severity}`}>
          <button type="button" className="wbr-prob" onClick={() => r.file && w.openFile(r.file, r.line || undefined)}>
            <span className="wbr-sev">{SEV[r.severity] ?? r.severity}</span>
            <span>{shown(r.message)}</span>
            <span className="wbr-where">{where(r.file, r.line)}{r.via ? ` (in ${shown(r.via)})` : ''}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---- Defines

const ORIGIN_TEXT: Record<string, string> = {
  'project file': 'project file',
  caller: 'caller (-D)',
  preset: 'preset',
  options: 'options (-D)',
  override: 'override',
  source: '#define in source',
  pragma: '#pragma',
  generated: 'generated',
  builtin: 'built in',
};

export function DefinesTab() {
  const w = useWb();
  const { state, store, prefs, setPrefs } = w;
  const r = state.defines;
  const [q, setQ] = useState('');
  const [showBuiltin, setShowBuiltin] = useState(false);
  const asked = useRef(false);
  if (!r) return <p className="wpp-note" role="status">Reading the defines...</p>;
  const f = q.trim().toLowerCase();
  const defined = r.defined.filter((d) => (showBuiltin || d.origin !== 'builtin') && (!f || d.name.toLowerCase().includes(f)));
  const never = r.tested.filter((t) => t.neverDefined && !t.guard && !t.defined);
  const overrides = state.options?.overrides ?? {};
  const haveGuesses = r.guesses.length > 0;
  return (
    <div className="wbd">
      <div className="wbr-bar">
        <input aria-label="Filter defines" placeholder="Filter defines" value={q} onChange={(e) => setQ(e.target.value)} />
        <label><input type="checkbox" checked={showBuiltin} onChange={(e) => setShowBuiltin(e.target.checked)} /> Show built-in names</label>
        <label>
          <input type="checkbox" checked={prefs.overrides} disabled={w.readOnly} onChange={(e) => setPrefs({ overrides: e.target.checked })} /> Allow overrides
        </label>
      </div>
      <p className="wpp-note">This is the report. To switch, edit or add defines, use the <button type="button" className="um-link" onClick={w.openDefines}>Define Manager</button>.</p>
      <h4>Defined ({defined.length})</h4>
      <table className="wbd-table" aria-label="Defines">
        <thead>
          <tr><th>Name</th><th>Value</th><th>Origin</th><th>Where</th><th>Uses</th>{prefs.overrides && <th>Override</th>}</tr>
        </thead>
        <tbody>
          {defined.map((d) => (
            <DefineRow key={d.name} d={d} override={overrides[d.name]} showOverride={prefs.overrides} />
          ))}
        </tbody>
      </table>
      {prefs.overrides && (
        <section className="wbd-over" aria-label="Overrides">
          <p className="wpp-note"><strong>Editor extension, not umpp.pl behaviour.</strong> An override replaces the body of every #define of the name for this build only. umpp.pl would not do it; the uploaded text can differ from what umpp.pl prints.</p>
          {Object.entries(overrides).map(([n, v]) => (
            <p key={n}>{shown(n)} = {shown(v)} <button type="button" aria-label={`Reset override of ${n}`} onClick={() => void store.setOverride(n, null)}>Reset</button></p>
          ))}
        </section>
      )}
      <h4>Tested but never defined ({never.length})</h4>
      {never.length === 0 && <p className="wpp-note">Every name a condition tests is defined, or defined somewhere in the source.</p>}
      <ul className="wbr-list" aria-label="Tested but never defined">
        {never.map((t) => (
          <li key={t.name}>
            <div className="wbd-never">
              <strong>{shown(t.name)}</strong>
              <span>{shown(t.effect)}</span>
              {!w.readOnly && <button type="button" aria-label={`Define ${t.name}`} onClick={() => void store.setDefine(t.name, true)}>Define it</button>}
            </div>
            <ul className="wbd-sites" aria-label={`Tests of ${t.name}`}>
              {t.tests.map((x, i) => (
                <li key={i}>
                  <button type="button" className="um-link" onClick={() => w.openFile(x.file, x.line)}>{where(x.file, x.line)}</button> #{x.kind} {shown(x.arg)}{x.ran ? '' : ' (not run)'}{x.taken ? ', branch taken' : ''}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <h4>Guesses</h4>
      <p className="wpp-note">A guess is a heuristic over the compiled commands: capitalised names where an object would stand that nothing defines. It can be wrong.</p>
      {!haveGuesses && (
        <button
          type="button"
          disabled={asked.current}
          onClick={() => {
            asked.current = true;
            void store.load('guesses');
          }}
        >
          Look for names nothing defines
        </button>
      )}
      <ul className="wbr-list" aria-label="Guesses">
        {r.guesses.map((g) => (
          <li key={g.name}>
            <strong>{shown(g.name)}</strong> <span>guess, {g.confidence}</span> <span>{g.uses} uses</span>
            {g.useAt?.[0] && <button type="button" className="um-link" onClick={() => w.openFile(g.useAt![0].file, g.useAt![0].line)}>{where(g.useAt[0].file, g.useAt[0].line)}</button>}
            <span className="wpp-note">{g.reasons.map(shown).join('; ')}</span>
            {!w.readOnly && <button type="button" aria-label={`Define guessed ${g.name}`} onClick={() => void store.setDefine(g.name, true)}>Define it</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DefineRow({ d, override, showOverride }: { d: GmppDefinedName; override?: string; showOverride: boolean }) {
  const w = useWb();
  const [val, setVal] = useState(override ?? '');
  useEffect(() => setVal(override ?? ''), [override]);
  const commit = (): void => {
    if (val !== (override ?? '')) void w.store.setOverride(d.name, val === '' ? null : val);
  };
  return (
    <tr>
      <td>{shown(d.name)}{d.args ? `(${shown(d.args)})` : ''}</td>
      <td>{shown(d.value)}{d.overridden ? ` (overridden; was ${shown(d.original ?? '')})` : ''}</td>
      <td>{ORIGIN_TEXT[d.origin] ?? d.origin}{d.preset ? ` ${shown(d.preset)}` : ''}</td>
      <td>{d.at ? <button type="button" className="um-link" onClick={() => w.openFile(d.at!.file, d.at!.line)}>{where(d.at.file, d.at.line)}</button> : ''}{d.redefined?.length ? ` +${d.redefined.length} redefined` : ''}{d.undefinedAtEnd ? ' (undefined at end)' : ''}</td>
      <td>{d.uses}</td>
      {showOverride && (
        <td>
          <input aria-label={`Override ${d.name}`} value={val} disabled={w.readOnly} onChange={(e) => setVal(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
        </td>
      )}
    </tr>
  );
}

// ---- Include (the tree as a list, with the paths looked at)

export function IncludeTab() {
  const w = useWb();
  const t = w.state.tree;
  const rows = useMemo(() => {
    const out: { n: NonNullable<typeof t>['node']; depth: number }[] = [];
    const walk = (n: NonNullable<typeof t>['node'], depth: number): void => {
      out.push({ n, depth });
      n.children.forEach((c) => walk(c, depth + 1));
    };
    if (t) walk(t.node, 0);
    return out;
  }, [t]);
  if (!t) return <p className="wpp-note" role="status">Reading the includes...</p>;
  return (
    <div className="wbi-list">
      <p className="wpp-note">{t.files} files, {t.missing} missing, {t.ambiguous} ambiguous, {t.cycles} cycles, {t.off} switched off, {t.outside} outside.</p>
      <VList
        ariaLabel="Includes"
        count={rows.length}
        rowHeight={26}
        render={(i) => {
          const { n, depth } = rows[i];
          const st = stateOf(n.state);
          const detail = n.state === 'missing' ? `looked in ${(n.tried ?? []).map(shown).join(', ')}` : n.state === 'ambiguous' ? `found as ${(n.candidates ?? []).map(shown).join(' and ')}` : '';
          return (
            <button key={i} type="button" className={`wbr-row wbi-${n.state}`} style={{ height: 26, paddingLeft: 8 + depth * 14 }} onClick={() => (n.state === 'ok' ? w.openFile(n.path) : n.from?.file ? w.openFile(n.from.file, n.from.line) : undefined)}>
              <span><span aria-hidden="true">{st.mark}</span> {shown(n.name)}</span>
              <span>{st.text}{n.repeated ? ', repeated' : ''}</span>
              <span>{detail}</span>
              <span>{n.state === 'ok' ? `${n.lines} lines, ${n.units} units` : n.from?.file ? where(n.from.file, n.from.line) : ''}</span>
            </button>
          );
        }}
      />
    </div>
  );
}

// ---- Dry run

export function DryRunTab() {
  const w = useWb();
  const { state, store } = w;
  const gen = state.summary?.id ?? '';
  useEffect(() => {
    if (!gen) return;
    void store.load('check');
    void store.load('dry');
  }, [gen, store]);
  const c = state.check;
  const d = state.dry;
  if (!c && !d) return <p className="wpp-note" role="status">Planning the upload...</p>;
  const copy = (): void => void navigator.clipboard?.writeText(d?.text ?? c?.text ?? '');
  return (
    <div className="wbdr">
      <div className="wbr-bar">
        <button type="button" onClick={copy}>Copy</button>
        {!w.readOnly && <SaveAsBox label="Save the dry run" initial="dryrun.txt" onSave={(name) => w.saveText(name, d?.text ?? c?.text ?? '')} />}
        {d?.estimate && <span role="status">Estimated time: {d.estimate.seconds >= 60 ? `${Math.round(d.estimate.seconds / 60)} min` : `${Math.round(d.estimate.seconds)} s`} at the game's pace</span>}
      </div>
      {c && (
        <>
          <p role="status">{c.commands} commands, {c.outputBytes.toLocaleString()} bytes in {c.outputLines} lines, {c.chunks.length} accounts' parts, {c.errors} errors, {c.warnings} warnings.</p>
          {c.blocked.length > 0 && (
            <ul className="wbr-list" aria-label="Why an upload would be refused">
              {c.blocked.map((b, i) => <li key={i} role="alert">Blocked: {shown(b)}</li>)}
            </ul>
          )}
          <Section title={`Lines over ${MAX_LINE} bytes`} n={c.tooLong.length}>
            {c.tooLong.map((l) => (
              <li key={l.command}>
                <button type="button" className="um-link" onClick={() => l.file && w.openFile(l.file, l.srcLine)}>{where(l.file, l.srcLine) || `output line ${l.line}`}</button> {l.bytes} bytes (over by {l.bytes - MAX_LINE})
              </li>
            ))}
          </Section>
          <h4>Accounts ({c.chunks.length} parts)</h4>
          <table className="wbd-table" aria-label="Parts by account">
            <thead><tr><th>Account</th><th>Game account</th><th>Commands</th><th>Output line</th><th>Source</th></tr></thead>
            <tbody>
              {c.chunks.map((k, i) => (
                <tr key={i}>
                  <td>{shown(k.user || '(before the first marker)')}</td><td>{shown(k.game ?? '')}</td><td>{k.commands}</td><td>{k.line}</td>
                  <td>{k.file ? <button type="button" className="um-link" onClick={() => w.openFile(k.file!, k.srcLine)}>{where(k.file, k.srcLine)}</button> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Section title="Objects created" n={c.created.length}>
            {c.created.map((x, i) => <li key={i}>{shown(x.name)} {x.type ? `(${x.type})` : ''}{x.file ? ` at ${where(x.file, x.line)}` : ''}</li>)}
          </Section>
          <Section title="Run-once blocks" n={c.once.length}>
            {c.once.map((x, i) => <li key={i}>{shown(x.key)}: commands {x.first} to {x.last}{x.file ? ` at ${where(x.file, x.line)}` : ''}</li>)}
          </Section>
          <Section title="Objects touched" n={c.objects.length}>
            {c.objects.map((x) => <li key={x.object}>{shown(x.object)}: {x.commands} commands</li>)}
          </Section>
        </>
      )}
      <h4>What would be sent</h4>
      <pre className="wbdr-text" aria-label="Dry run text">{shown(d?.text ?? c?.text ?? '')}</pre>
    </div>
  );
}

function Section({ title, n, children }: { title: string; n: number; children: ReactNode }) {
  return (
    <>
      <h4>{title} ({n})</h4>
      {n === 0 ? <p className="wpp-note">None.</p> : <ul className="wbr-list" aria-label={title}>{children}</ul>}
    </>
  );
}

// ---- Uses (Shift-F12)

export function UsesTab() {
  const w = useWb();
  const u = w.uses;
  if (!u) return <p className="wpp-note">Press Shift-F12 on a name to find its uses.</p>;
  return (
    <div>
      <p role="status">{u.list.length} uses of {shown(u.name)}</p>
      <ul className="wbr-list" aria-label={`Uses of ${u.name}`}>
        {u.list.map((x, i) => (
          <li key={i}>
            <button type="button" className="wbr-prob" onClick={() => w.openFile(x.file, x.line)}>
              <span className="wbr-sev">{x.kind}</span>
              <span className="wbr-where">{where(x.file, x.line)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- registration

const count = (w: WbContext, tab: string): string => {
  const s = w.state;
  switch (tab) {
    case 'commands':
      return s.summary ? ` (${s.summary.counts.commands})` : '';
    case 'problems':
      return s.summary ? ` (${problemRows(w).filter((p) => p.severity !== 'info').length})` : '';
    case 'defines':
      return s.defines ? ` (${s.defines.defined.filter((d) => d.origin !== 'builtin').length})` : '';
    case 'include':
      return s.tree ? ` (${s.tree.files})` : '';
    case 'uses':
      return w.uses ? ` (${w.uses.list.length})` : '';
    default:
      return '';
  }
};

for (const t of [
  { id: 'commands', label: 'Commands', order: 1, render: () => <CommandsTab /> },
  { id: 'problems', label: 'Problems', order: 2, render: () => <ProblemsTab /> },
  { id: 'defines', label: 'Defines', order: 3, render: () => <DefinesTab /> },
  { id: 'include', label: 'Include', order: 4, render: () => <IncludeTab /> },
  { id: 'dryrun', label: 'Dry run', order: 5, render: () => <DryRunTab /> },
  { id: 'uses', label: 'Uses', order: 6, render: () => <UsesTab /> },
]) {
  registerWorkspaceTab({ ...t, scope: 'workbench', title: (c) => `${t.label}${count(c.wb as WbContext, t.id)}` });
}


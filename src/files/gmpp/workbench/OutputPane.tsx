// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Output pane: the preprocessed text as umpp.pl would print it, read-only, one row per output line, in a
// windowed list so that a megabyte of output scrolls as lightly as ten lines. The lines come by page from the
// host (gmpp.output.lines). A gutter shows the source file and line of each row; clicking a row opens that
// source (gmpp.output.locate); with Sync on, moving the editor's cursor scrolls to the rows made from its line
// (gmpp.output.linesAt). Rows made for different accounts carry the account's name in a margin.
import { useEffect, useMemo, useRef } from 'react';
import { shown } from '@common/files';
import { highlight } from './highlight';
import { words } from './words';
import { useWb } from './context';
import { PAGE } from './store';
import { SaveAsBox } from './SaveAsBox';
import { VList, type VListHandle } from './VList';

export const ROW = 20;

const short = (f: string): string => f.slice(f.lastIndexOf('/') + 1);

export function OutputPane() {
  const { store, state, prefs, setPrefs, syncTarget, openFile, saveText, host, showTab } = useWb();
  const list = useRef<VListHandle>(null);
  const s = state.summary;
  const count = s?.lineCount ?? 0;
  // distinct accounts in order, for the margin's marks
  const accounts = useMemo(() => [...new Set((s?.chunks ?? []).map((c) => c.user).filter(Boolean))], [s]);

  useEffect(() => {
    if (!syncTarget || !prefs.sync) return;
    list.current?.scrollToIndex(syncTarget.line - 1, 'center');
  }, [syncTarget, prefs.sync]);

  const click = async (n: number): Promise<void> => {
    const loc = await store.locate(n);
    if (loc?.found && loc.file) openFile(loc.file, loc.srcLine);
    else {
      const line = store.page(Math.floor((n - 1) / PAGE))?.[(n - 1) % PAGE];
      if (line?.origin) openFile(line.origin.file, line.origin.line);
    }
  };

  const copyAll = async (): Promise<void> => {
    const out: string[] = [];
    for (let at = 1; s && at <= count; at += 2000) out.push(...(await store.bridge.outputLines(s.id, at, 2000)).lines.map((l) => l.text));
    await navigator.clipboard?.writeText(out.join('\n') + '\n');
  };
  const saveAs = async (name: string): Promise<void> => {
    if (!s) return;
    const out: string[] = [];
    for (let at = 1; at <= count; at += 2000) out.push(...(await store.bridge.outputLines(s.id, at, 2000)).lines.map((l) => l.text));
    await saveText(name, out.join('\n') + '\n');
  };

  if (!s) {
    return (
      <section className="wbo" aria-label="Output">
        <p className="wpp-note" role="status">{state.error ? <span role="alert">{shown(words(state.error))}</span> : 'Building the output...'}</p>
      </section>
    );
  }
  return (
    <section className="wbo" aria-label="Output">
      <header className="wbo-head">
        <h3 id="wbo-title">Output</h3>
        <span className="wbo-info" role="status" aria-live="polite">
          {count.toLocaleString()} lines, {s.total.toLocaleString()} bytes{state.stale ? ', stale' : ''}
        </span>
        <label className="wbo-sync">
          <input type="checkbox" checked={prefs.sync} onChange={(e) => setPrefs({ sync: e.target.checked })} /> Sync scrolling
        </label>
        <button type="button" onClick={() => void copyAll()}>Copy</button>
        {!host.readOnly && <SaveAsBox label="Save the output" initial="upload.txt" onSave={saveAs} />}
        <button type="button" aria-pressed={prefs.outputMode === 'tab'} onClick={() => {
            setPrefs({ outputMode: prefs.outputMode === 'tab' ? 'side' : 'tab' });
            showTab(prefs.outputMode === 'tab' ? 'commands' : 'output');
          }}>
          {prefs.outputMode === 'tab' ? 'Dock beside' : 'Move to a tab'}
        </button>
      </header>
      <div className={`wbo-body${state.stale ? ' wbo-stale' : ''}`}>
        {state.stale && <p className="wbo-stale-note" role="status">Output is stale</p>}
        <VList
          ref={list}
          ariaLabel="Preprocessed output"
          count={count}
          rowHeight={ROW}
          render={(i) => {
            const line = store.page(Math.floor(i / PAGE))?.[i % PAGE];
            const n = i + 1;
            const here = syncTarget && n >= syncTarget.line && n <= syncTarget.endLine;
            const acct = line?.user ? accounts.indexOf(line.user) : -1;
            const first = !!line?.user && (i === 0 || store.page(Math.floor((i - 1) / PAGE))?.[(i - 1) % PAGE]?.user !== line.user);
            return (
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- pointer shortcut; the keyboard route is the owning listbox, tree or palette (aria-activedescendant or roving focus)
              <div
                key={n}
                className={`wbo-row${here ? ' wbo-sync-row' : ''}${acct >= 0 ? ` wbo-acct wbo-acct-${acct % 6}` : ''}`}
                style={{ height: ROW }}
                role="button"
                tabIndex={-1}
                aria-label={line ? `Output line ${n}${line.origin ? `, from ${line.origin.file} line ${line.origin.line}` : ''}` : `Output line ${n}, loading`}
                aria-current={here ? 'true' : undefined}
                data-line={n}
                onClick={() => void click(n)}
              >
                <span className="wbo-n">{n}</span>
                <span className="wbo-src" title={line?.origin ? shown(`${line.origin.file}:${line.origin.line}`) : ''}>
                  {line?.origin ? `${shown(short(line.origin.file))}:${line.origin.line}` : ''}
                </span>
                <span className="wbo-user">{first ? shown(line!.user!) : ''}</span>
                <span className="wbo-text">
                  {line ? highlight(shown(line.text)).map((t, k) => <span key={k} className={t.cls}>{t.text}</span>) : <span className="wbo-wait">...</span>}
                </span>
              </div>
            );
          }}
        />
      </div>
    </section>
  );
}

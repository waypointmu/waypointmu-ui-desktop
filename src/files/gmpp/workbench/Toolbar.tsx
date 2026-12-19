// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench toolbar: the main file, the defines in effect as switches (and a box to add a -D), presets,
// the game profile, Refresh, Dry run, Upload, Save to project, and what the last build cost. A switch writes
// the project's options (gmpp.options.set) and the build is read again; nothing is reopened.

import { shown } from '@common/files';
import { useWb } from './context';
import { Popover } from './Popover';
import { words } from './words';


/** The names offered as switches: what conditions test (guards left out), then any other -D in effect. */
export function flagNames(tested: { name: string; guard: boolean }[], inEffect: string[]): string[] {
  const names: string[] = [];
  for (const t of tested) if (!t.guard && !names.includes(t.name)) names.push(t.name);
  for (const n of inEffect) if (!names.includes(n)) names.push(n);
  return names;
}

/**
 * The Workbench's bar, the top of its drawer (closed until it is asked for): the main file and Upload, and the Define
 * Manager (the flags live there). Refresh, the build's cost, the game, Dry run, Save to project and Help are behind "...".
 */
export function Toolbar() {
  const w = useWb();
  const { state, store } = w;
  const entry = state.entry ?? state.options?.options.roots[0] ?? '';
  const mainChoices = [...new Set([...(entry ? [entry] : []), ...w.roots.map((r) => r.file), ...w.recents])];
  const busy = state.busy > 0;
  return (
    <div className="wbt" role="toolbar" aria-label="Workbench">
      <label className="wbt-field">
        <span className="wbt-lab">Main file</span>
        <select aria-label="Main file" value={entry} onChange={(e) => w.chooseMain(e.target.value)}>
          {entry === '' && <option value="">Choose...</option>}
          {mainChoices.map((f) => {
            const r = w.roots.find((x) => x.file === f);
            return (
              <option key={f} value={f}>
                {shown(f)}{r ? ` (reaches ${r.reaches}${r.suggested ? ', suggested' : ''})` : ''}
              </option>
            );
          })}
        </select>
      </label>
      <button type="button" className="wbt-defbtn" aria-haspopup="dialog" title="Every define in the project: switch, edit, add, jump to where it is set (Ctrl+Shift+D)" onClick={w.openDefines}>
        Define Manager
      </button>
      <span className="wbt-actions">
        {busy && (
          <span className="wbt-cost" role="status" aria-live="polite">
            <span className="wbt-spin" aria-hidden="true" />
            Building...
          </span>
        )}
        <button type="button" className="wbt-primary" onClick={w.upload} title="Send this project to the game you are connected to. It shows the plan first; nothing is sent until you confirm.">Upload...</button>
        <Popover label="More Workbench actions" button={<span aria-hidden="true">{'\u22ef'}</span>}>
          <p className="wbt-cost" role="status" aria-live="polite">
            {busy ? 'Building...' : state.stale ? 'Output is stale' : state.tookMs !== null ? `Built in ${state.tookMs} ms${state.summary?.cached ? ' (cached)' : ''}` : 'Not built yet'}
          </p>
          <button type="button" data-close onClick={() => void store.refresh()} aria-keyshortcuts="Control+R Meta+R">Refresh (Ctrl+R)</button>
          {w.games.length > 0 && (
            <label className="wbt-field">
              Game
              <select aria-label="Game" value={w.gameId} onChange={(e) => w.setGameId(e.target.value)}>
                <option value="">(choose in the upload)</option>
                {w.games.map((g) => (
                  <option key={g.id} value={g.id}>{shown(g.name || g.id)}</option>
                ))}
              </select>
            </label>
          )}
          <button type="button" data-close onClick={() => w.showTab('dryrun')}>Dry run</button>
          {w.createProject ? (
            <button type="button" data-close onClick={w.createProject}>Create gmpp-project.json</button>
          ) : (
            !w.readOnly && state.hasProjectFile && <button type="button" data-close onClick={w.saveProject}>Save to project</button>
          )}
          <button type="button" data-close aria-label="Help and shortcuts" onClick={w.openHelp}>Help and shortcuts</button>
        </Popover>
      </span>
      {(state.writeError || state.error) && <p className="wbt-err" role="alert">{shown(words((state.writeError ?? state.error)!))}</p>}
    </div>
  );
}

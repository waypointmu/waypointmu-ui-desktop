// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench toolbar: the main file, the defines in effect as switches (and a box to add a -D), presets,
// the game profile, Refresh, Dry run, Upload, Save to project, and what the last build cost. A switch writes
// the project's options (gmpp.options.set) and the build is read again; nothing is reopened.
import { useState } from 'react';
import { shown } from '@common/files';
import { useWb } from './context';
import { words } from './words';
import { defineName, defineValue } from './store';

/** The names offered as switches: what conditions test (guards left out), then any other -D in effect. */
export function flagNames(tested: { name: string; guard: boolean }[], inEffect: string[]): string[] {
  const names: string[] = [];
  for (const t of tested) if (!t.guard && !names.includes(t.name)) names.push(t.name);
  for (const n of inEffect) if (!names.includes(n)) names.push(n);
  return names;
}

export function Toolbar() {
  const w = useWb();
  const { state, store } = w;
  const [add, setAdd] = useState('');
  const effective = (state.options?.options.defines ?? []);
  const inEffect = effective.map(defineName);
  const tested = state.defines?.tested ?? [];
  const names = flagNames(tested, inEffect);
  const presets = Object.keys(state.options?.presets ?? {});
  const entry = state.entry ?? state.options?.options.roots[0] ?? '';
  const mainChoices = [...new Set([...(entry ? [entry] : []), ...w.roots.map((r) => r.file), ...w.recents])];
  const busy = state.busy > 0;
  return (
    <div className="wbt" role="toolbar" aria-label="Workbench">
      <label className="wbt-field">
        Main file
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
      <fieldset className="wbt-defines" aria-label="Defines">
        <legend>Defines</legend>
        {names.length === 0 && <span className="wbt-none">none tested</span>}
        {names.map((n) => {
          const on = inEffect.includes(n);
          const t = tested.find((x) => x.name === n);
          const fixed = !!t && t.definedInSource && !on;
          const full = effective.find((d) => defineName(d) === n);
          return (
            <label key={n} className={`wbt-chip${on ? ' wbt-on' : ''}`} title={fixed ? 'A #define in the source sets this name' : (t?.effect ?? '')}>
              <input
                type="checkbox"
                role="switch"
                aria-label={n}
                checked={on}
                disabled={w.readOnly || fixed}
                onChange={(e) => void store.setDefine(n, e.target.checked)}
              />
              <span>{n}</span>
              <span className="wbt-state">{on ? `on${defineValue(full ?? '') !== undefined ? `=${shown(defineValue(full!)!)}` : ''}` : fixed ? 'in source' : 'off'}</span>
            </label>
          );
        })}
        <span className="wbt-add">
          <input
            aria-label="Add -D NAME[=value]"
            placeholder="-D NAME[=value]"
            value={add}
            disabled={w.readOnly}
            onChange={(e) => setAdd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && add.trim()) void store.addDefine(add).then(() => setAdd(''));
            }}
          />
          <button type="button" disabled={w.readOnly || !add.trim()} onClick={() => void store.addDefine(add).then(() => setAdd(''))}>Add</button>
        </span>
      </fieldset>
      {presets.length > 0 && (
        <label className="wbt-field">
          Preset
          <select aria-label="Preset" value={state.options?.activePreset ?? ''} disabled={w.readOnly} onChange={(e) => void store.setPreset(e.target.value)}>
            <option value="">No preset</option>
            {presets.map((p) => (
              <option key={p} value={p}>{p}{state.options?.presets[p]?.note ? ` - ${state.options.presets[p].note}` : ''}</option>
            ))}
          </select>
        </label>
      )}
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
      <span className="wbt-actions">
        <button type="button" onClick={() => void store.refresh()} aria-keyshortcuts="Control+R Meta+R">Refresh</button>
        <button type="button" onClick={() => w.showTab('dryrun')}>Dry run</button>
        <button type="button" onClick={w.upload} disabled={!w.canUpload || !!state.error}>Upload...</button>
        {w.createProject ? (
          <button type="button" onClick={w.createProject}>Create gmpp-project.json</button>
        ) : (
          !w.readOnly && state.hasProjectFile && <button type="button" onClick={w.saveProject}>Save to project</button>
        )}
        <button type="button" aria-label="Help and shortcuts" onClick={w.openHelp}>?</button>
        <span className="wbt-cost" role="status" aria-live="polite">
          {busy ? <><span className="wbt-spin" aria-hidden="true" />Building...</> : state.stale ? 'Output is stale' : state.tookMs !== null ? `Built in ${state.tookMs} ms${state.summary?.cached ? ' (cached)' : ''}` : ''}
        </span>
      </span>
      {(state.writeError || state.error) && <p className="wbt-err" role="alert">{shown(words((state.writeError ?? state.error)!))}</p>}
    </div>
  );
}

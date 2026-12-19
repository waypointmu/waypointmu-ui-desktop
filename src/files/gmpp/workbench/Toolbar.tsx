// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench toolbar: the main file, the defines in effect as switches (and a box to add a -D), presets,
// the game profile, Refresh, Dry run, Upload, Save to project, and what the last build cost. A switch writes
// the project's options (gmpp.options.set) and the build is read again; nothing is reopened.
import { useEffect, useRef, useState } from 'react';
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

const MAX_CHIPS = 4;

/** A small popover: a button and the box under it; Escape or a click elsewhere closes it. */
function Pop({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);
  return (
    <span className="wbt-pop" ref={box} onKeyDown={(e) => e.key === 'Escape' && open && (e.stopPropagation(), setOpen(false))}>
      <button type="button" aria-label={label} title={label} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{'\u22ef'}</span>
      </button>
      {open && (
        <div className="wbt-pop-box" role="group" aria-label={label} onClick={(e) => (e.target as HTMLElement).closest('button[data-close]') && setOpen(false)}>
          {children}
        </div>
      )}
    </span>
  );
}

/**
 * The Workbench's build bar, the top of its panel (the panel is closed until it is asked for): the main file, the
 * flags the code tests as chips, the Define Manager, Refresh and Upload; Game, Save to project and Help are behind "...".
 */
export function Toolbar() {
  const w = useWb();
  const { state, store } = w;
  const effective = state.options?.options.defines ?? [];
  const inEffect = effective.map(defineName);
  const tested = state.defines?.tested ?? [];
  const names = flagNames(tested, inEffect);
  const entry = state.entry ?? state.options?.options.roots[0] ?? '';
  const mainChoices = [...new Set([...(entry ? [entry] : []), ...w.roots.map((r) => r.file), ...w.recents])];
  const busy = state.busy > 0;
  const chips = names.slice(0, MAX_CHIPS);
  return (
    <div className="wbt" role="toolbar" aria-label="Workbench">
      <label className="wbt-field">
        <span className="wbt-lab">Main</span>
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
      <fieldset className="wbt-defines" aria-label="Flags">
        <legend className="wbt-lab">Flags</legend>
        {names.length === 0 && <span className="wbt-none">none tested</span>}
        {chips.map((n) => {
          const on = inEffect.includes(n);
          const t = tested.find((x) => x.name === n);
          const fixed = !!t && t.definedInSource && !on;
          const full = effective.find((d) => defineName(d) === n);
          const val = defineValue(full ?? '');
          return (
            <label key={n} className={`wbt-chip${on ? ' wbt-on' : ''}${fixed ? ' wbt-fixed' : ''}`} title={fixed ? 'A #define in the source sets this name' : (t?.effect ?? '')}>
              <input type="checkbox" role="switch" aria-label={n} checked={on} disabled={w.readOnly || fixed} onChange={(e) => void store.setDefine(n, e.target.checked)} />
              <span>{n}{on && val !== undefined ? `=${shown(val)}` : ''}</span>
              <span className="wbt-state">{on ? 'on' : fixed ? 'in source' : 'off'}</span>
            </label>
          );
        })}
        {names.length > MAX_CHIPS && <span className="wbt-more">+{names.length - MAX_CHIPS} more</span>}
      </fieldset>
      <button type="button" className="wbt-defbtn" aria-haspopup="dialog" title="Every define in the project: switch, edit, add, jump to where it is set (Ctrl+Shift+D)" onClick={w.openDefines}>
        Define Manager{inEffect.length ? ` (${inEffect.length} on)` : ''}
      </button>
      <span className="wbt-actions">
        <span className="wbt-cost" role="status" aria-live="polite">
          {busy ? <><span className="wbt-spin" aria-hidden="true" />Building...</> : state.stale ? 'Output is stale' : state.tookMs !== null ? `Built in ${state.tookMs} ms${state.summary?.cached ? ' (cached)' : ''}` : ''}
        </span>
        <button type="button" onClick={() => void store.refresh()} aria-keyshortcuts="Control+R Meta+R">Refresh</button>
        <button type="button" className="wbt-primary" onClick={w.upload} disabled={!w.canUpload || !!state.error}>Upload...</button>
        <Pop label="More Workbench actions">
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
        </Pop>
      </span>
      {(state.writeError || state.error) && <p className="wbt-err" role="alert">{shown(words((state.writeError ?? state.error)!))}</p>}
    </div>
  );
}

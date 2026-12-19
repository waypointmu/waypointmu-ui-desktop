// SPDX-License-Identifier: GPL-3.0-or-later
//
// The Define Manager: every define the project knows about in one list, opened from one button (the status bar's
// "N defines on", the Workbench panel, Ctrl/Cmd+Shift+D). It joins what gmpp reports: the #define lines of all the
// files, the names conditions test (#ifdef, #ifndef, #if), the guessed ones, and the -D options in effect. Per name:
// switch on or off, give it a value, remove it, see where it is defined and tested (and open that line), and keep
// named sets of defines as presets. Every change is a write to the project's options; the build is read again.
import { useMemo, useState } from 'react';
import { shown } from '@common/files';
import type { GmppPlace } from '../../gmppTypes';
import { Modal } from '../shared';
import { useWb } from './context';
import { defineName, defineValue, DEFINE_RE } from './store';

type Kind = 'on' | 'off' | 'file' | 'undefined';
export interface DefineRow {
  name: string;
  kind: Kind;
  /** the value of the -D in effect, or of the #define in a file */
  value: string;
  /** a -D is in effect for it (it can be switched off or given a value) */
  option: boolean;
  origin: string;
  definedAt?: GmppPlace;
  testedAt?: GmppPlace & { how: string };
  uses: number;
  note: string;
  override?: string;
}

const ORIGIN: Record<string, string> = {
  'project file': 'the project file', caller: 'a -D', preset: 'a preset', options: 'a -D', override: 'an override', source: 'a #define in a file', pragma: 'a #pragma', generated: 'generated', builtin: 'built in',
};

/** All the names, joined: what the files define, what conditions test, what is guessed, what -D sets. */
export function defineRows(
  defined: { name: string; value: string; origin: string; at?: GmppPlace; uses: number }[],
  tested: { name: string; defined: boolean; definedInSource: boolean; guard: boolean; neverDefined: boolean; effect: string; tests: (GmppPlace & { kind: string; arg: string })[] }[],
  guesses: { name: string; uses: number; useAt?: GmppPlace[]; reasons: string[] }[],
  inEffect: string[],
  overrides: Record<string, string>,
  showBuiltin: boolean,
): DefineRow[] {
  const rows = new Map<string, DefineRow>();
  const get = (name: string): DefineRow => {
    let r = rows.get(name);
    if (!r) rows.set(name, (r = { name, kind: 'off', value: '', option: false, origin: '', uses: 0, note: '' }));
    return r;
  };
  for (const d of defined) {
    if (d.origin === 'builtin' && !showBuiltin) continue;
    const r = get(d.name);
    r.kind = d.origin === 'source' || d.origin === 'pragma' || d.origin === 'generated' ? 'file' : 'on';
    r.value = d.value ?? '';
    r.origin = d.origin;
    r.definedAt = d.at;
    r.uses = d.uses;
  }
  for (const t of tested) {
    if (t.guard) continue;
    const r = get(t.name);
    if (r.origin === '') r.kind = t.definedInSource ? 'file' : 'off';
    r.note = t.effect;
    const x = t.tests[0];
    if (x) r.testedAt = { ...x, how: `#${x.kind} ${x.arg}` };
  }
  for (const g of guesses) {
    if (rows.has(g.name)) continue;
    const r = get(g.name);
    r.kind = 'undefined';
    r.uses = g.uses;
    r.note = g.reasons.join('; ');
    r.testedAt = g.useAt?.[0] && { ...g.useAt[0], how: 'used here' };
  }
  for (const d of inEffect) {
    const n = defineName(d);
    const r = get(n);
    r.option = true;
    r.kind = 'on';
    r.value = defineValue(d) ?? r.value;
    r.origin = r.origin === 'source' ? 'source' : r.origin || 'options';
  }
  for (const [n, v] of Object.entries(overrides)) get(n).override = v;
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const place = (p?: GmppPlace): string => (p ? `${shown(p.file)}${p.line ? `:${p.line}` : ''}` : '');
const FILTERS: [string, string][] = [['all', 'All'], ['on', 'On'], ['off', 'Off'], ['file', 'Defined in a file'], ['undefined', 'Undefined']];

export function DefineManager({ onClose }: { onClose(): void }) {
  const w = useWb();
  const { state, store } = w;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [builtin, setBuiltin] = useState(false);
  const [add, setAdd] = useState('');
  const [presetName, setPresetName] = useState('');
  const effective = state.options?.options.defines ?? [];
  const rep = state.defines;
  const rows = useMemo(
    () => defineRows(rep?.defined ?? [], rep?.tested ?? [], rep?.guesses ?? [], effective, state.options?.overrides ?? {}, builtin),
    [rep, effective, state.options?.overrides, builtin],
  );
  const needle = q.trim().toLowerCase();
  const list = rows.filter((r) => (filter === 'all' || r.kind === filter) && (!needle || r.name.toLowerCase().includes(needle) || r.value.toLowerCase().includes(needle)));
  const onCount = rows.filter((r) => r.kind === 'on').length;
  const presets = state.options?.presets ?? {};
  const active = state.options?.activePreset ?? '';
  const ro = w.readOnly;
  const setValue = (name: string, value: string): void => {
    const next = effective.filter((d) => defineName(d) !== name);
    void store.mutate({ defines: [...next, value === '' ? name : `${name}=${value}`] });
  };
  const validAdd = DEFINE_RE.test(add.trim().replace(/^-D\s*/, ''));
  const addOne = (): void => void store.addDefine(add).then(() => setAdd(''));
  const savePreset = (): void => {
    const n = presetName.trim();
    if (!n) return;
    void store.mutate({ presets: { [n]: { defines: [...effective] } }, activePreset: n }).then(() => setPresetName(''));
  };
  return (
    <Modal title="Define Manager" onClose={onClose} wide>
      <div className="wdm">
        <p className="wpg-dim">Every define this project uses: set in a file, tested by a condition, or given with -D. A change builds the project again.</p>
        <div className="wdm-bar">
          <input type="search" aria-label="Search defines" placeholder="Search defines" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="wdm-filters" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          <label className="wdm-opt"><input type="checkbox" checked={builtin} onChange={(e) => setBuiltin(e.target.checked)} /> Built-in names</label>
        </div>
        <div className="wdm-bar">
          <input aria-label="New define" placeholder="NEW_NAME or NAME=value" value={add} disabled={ro} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && validAdd && addOne()} />
          <button type="button" disabled={ro || !validAdd} onClick={addOne}>Add define</button>
          <span className="wdm-gap" />
          <label className="wdm-opt">
            Preset
            <select aria-label="Preset" value={active} disabled={ro} onChange={(e) => void store.setPreset(e.target.value)}>
              <option value="">No preset</option>
              {Object.keys(presets).map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>
          <input aria-label="Save these defines as a preset" placeholder="Save as preset..." value={presetName} disabled={ro} onChange={(e) => setPresetName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && savePreset()} />
          <button type="button" disabled={ro || !presetName.trim()} onClick={savePreset}>Save preset</button>
          {active && <button type="button" disabled={ro} onClick={() => void store.mutate({ presets: { [active]: null }, activePreset: '' })}>Delete preset</button>}
        </div>
        {state.writeError && <p role="alert" className="wpg-err">{shown(state.writeError.message)}</p>}
        {!rep && <p className="wpp-note" role="status">Reading the defines...</p>}
        <p className="wpg-dim" role="status">{list.length === rows.length ? `${rows.length} defines, ${onCount} on` : `${list.length} of ${rows.length} defines, ${onCount} on`}</p>
        <ul className="wdm-list" aria-label="Defines">
          {list.map((r) => (
            <Row key={r.name} r={r} ro={ro} onSwitch={(on) => void store.setDefine(r.name, on)} onValue={(v) => setValue(r.name, v)} onResetOverride={() => void store.setOverride(r.name, null)} />
          ))}
          {list.length === 0 && rep && <li className="wpp-note">No define matches. Type a name above and press Add define to make one.</li>}
        </ul>
        <div className="wpg-row wdm-foot">
          <button type="button" className="primary" onClick={onClose}>Done</button>
          {!ro && state.hasProjectFile && <button type="button" onClick={w.saveProject}>Save to gmpp-project.json...</button>}
          <span className="wpg-dim">Switches change this build. Save to the project file to keep them.</span>
        </div>
      </div>
    </Modal>
  );
}

const KIND_TEXT: Record<Kind, string> = { on: 'on', off: 'off', file: 'in a file', undefined: 'undefined' };

function Row({ r, ro, onSwitch, onValue, onResetOverride }: { r: DefineRow; ro: boolean; onSwitch(on: boolean): void; onValue(v: string): void; onResetOverride(): void }) {
  const w = useWb();
  const [val, setVal] = useState(r.value);
  const [seen, setSeen] = useState(r.value);
  if (seen !== r.value) (setSeen(r.value), setVal(r.value));
  const commit = (): void => {
    if (val !== r.value) onValue(val);
  };
  const fixed = r.kind === 'file' && !r.option;
  return (
    <li className={`wdm-row wdm-${r.kind}`}>
      <label className="wdm-switch" title={fixed ? 'A #define in a file sets this name. Change it there.' : ''}>
        <input type="checkbox" role="switch" aria-label={r.name} checked={r.kind === 'on' || (r.kind === 'file' && !r.option)} disabled={ro || fixed} onChange={(e) => onSwitch(e.target.checked)} />
        <span className="wdm-name">{shown(r.name)}</span>
      </label>
      <span className={`wdm-state wdm-s-${r.kind}`}>{KIND_TEXT[r.kind]}</span>
      <input className="wdm-val" aria-label={`Value of ${r.name}`} placeholder={r.option ? 'value' : ''} value={val} disabled={ro || !r.option} onChange={(e) => setVal(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      <span className="wdm-where">
        {r.definedAt ? (
          <button type="button" className="um-link" aria-label={`Open where ${r.name} is defined`} title={`Defined at ${place(r.definedAt)}`} onClick={() => (w.openFile(r.definedAt!.file, r.definedAt!.line), undefined)}>
            defined {place(r.definedAt)}
          </button>
        ) : r.option ? (
          <span className="wpg-dim">{ORIGIN[r.origin] ?? r.origin}</span>
        ) : null}
        {r.testedAt && (
          <button type="button" className="um-link" aria-label={`Open where ${r.name} is tested`} title={`${r.testedAt.how} at ${place(r.testedAt)}`} onClick={() => w.openFile(r.testedAt!.file, r.testedAt!.line)}>
            {r.testedAt.how === 'used here' ? 'used' : 'tested'} {place(r.testedAt)}
          </button>
        )}
      </span>
      <span className="wdm-act">
        {r.override !== undefined && !ro && (
          <button type="button" aria-label={`Reset override of ${r.name}`} onClick={onResetOverride}>Reset override</button>
        )}
        {r.option && !ro && (
          <button type="button" aria-label={`Remove ${r.name}`} title="Remove this -D" onClick={() => onSwitch(false)}>Remove</button>
        )}
      </span>
    </li>
  );
}

/**
 * Copied from the web client (webui/src/platform/catalog/FilterPanel.tsx).
 * Every filter of the catalog's browse screen, and what the ones that are on are called.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import {
  ADULT,
  CODEBASES,
  ENHANCEMENTS,
  GENERAL_NOTE,
  codebaseName,
  languageText,
  ownLanguages,
  type Facets,
} from '@common/catalog/data';
import type { Picks } from '@common/catalog/picks';

export { filtersOf, noPicks, startPicks, type Picks } from '@common/catalog/picks';

const TOGGLES = [
  ['featured', 'Featured'],
  ['online', 'Online lately'],
  ['busyNow', 'Players online'],
  ['counted', 'With player counts'],
] as const;

const protocolLabel = (k: string) => ENHANCEMENTS.find(([v]) => v === k)?.[1] ?? k.toUpperCase();

/** The filters that are on, each with what taking it off leaves. */
export function activePicks(p: Picks, query: string): { key: string; label: string; without: Picks }[] {
  const out: { key: string; label: string; without: Picks }[] = [];
  const add = (key: string, label: string, patch: Partial<Picks>) => out.push({ key, label, without: { ...p, ...patch } });
  if (p.codebase) add('codebase', codebaseName(p.codebase), { codebase: '' });
  if (p.language) add('language', p.language === 'all' ? 'All languages' : languageText(p.language), { language: '' });
  if (p.genre) add('genre', p.genre, { genre: '', subgenre: '' });
  if (p.genre && p.subgenre) add('subgenre', p.subgenre, { subgenre: '' });
  for (const k of p.protocols) add(k, protocolLabel(k), { protocols: p.protocols.filter((x) => x !== k) });
  // General while not searching is what happens anyway
  if (p.rating && !(p.rating === 'general' && !query))
    add('rating', p.rating === 'adult' ? ADULT : p.rating === 'general' ? 'General' : 'All ratings', { rating: '' });
  if (p.gui) add('gui', 'Graphical interface', { gui: false });
  for (const [k, label] of TOGGLES) if (p[k]) add(k, label, { [k]: false });
  if (p.roleplay) add('roleplay', `Roleplay: ${p.roleplay}`, { roleplay: '' });
  if (p.registration) add('registration', `Registration: ${p.registration}`, { registration: '' });
  return out;
}

const byCount = (counts: Record<string, number> | undefined): [string, number][] =>
  Object.entries(counts ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

export function FilterPanel({ picks, facets, query, onChange, onClear, onClose }: {
  picks: Picks;
  facets: Facets;
  query: string;
  onChange(p: Picks): void;
  onClear(): void;
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const set = (patch: Partial<Picks>) => onChange({ ...picks, ...patch });
  const counted = (counts: Record<string, number> | undefined, name: (v: string) => string = (v) => v): [string, string][] =>
    byCount(counts).map(([v, n]) => [v, `${name(v)} (${n})`]);
  const select = (label: string, value: string, fixed: [string, string][], options: [string, string][], onPick: (v: string) => void) => (
    <label>
      {label}
      <select value={value} onChange={(e) => onPick(e.target.value)}>
        {fixed.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
        {/* the chosen value stays even when a search leaves it no games */}
        {value && ![...fixed, ...options].some(([v]) => v === value) && <option value={value}>{value} (0)</option>}
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const chip = (key: string, on: boolean, label: string, n: number | undefined, toggle: () => void): ReactNode => (
    <button key={key} type="button" className="wpc-chip" aria-pressed={on} onClick={toggle}>
      {label}
      {n !== undefined && <small> {n}</small>}
    </button>
  );
  const subgenres: Record<string, number> = {};
  for (const [k, n] of Object.entries(facets.subgenres ?? {})) {
    const [g, s] = k.split('/');
    if (g === picks.genre && s) subgenres[s] = n;
  }
  const codebases = CODEBASES.filter((c) => !facets.codebase || facets.codebase[c] || c === picks.codebase);
  const audience = facets.audience;
  const rating = picks.rating || (query ? 'all' : 'general');
  const ratings = [
    ['general', 'General', audience?.general, GENERAL_NOTE],
    ['adult', ADULT, audience?.adult, undefined],
    ['all', 'All', audience && (audience.general ?? 0) + (audience.adult ?? 0), undefined],
  ] as const;
  const some = (c: Record<string, number> | undefined) => !!c && Object.keys(c).length > 0;
  return (
    <div
      ref={ref}
      className="wpc-panel"
      role="dialog"
      aria-label="Filters"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // the filters close, not the whole Worlds dialog
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }}
    >
      <div className="wpc-panel-head">
        <h4>Filters</h4>
        <button type="button" onClick={onClear}>
          Clear
        </button>
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      </div>
      <div className="wpc-scroll wpc-panel-body">
        <div className="wpc-panel-grid">
          {select('Server', picks.codebase, [['', 'Any']],
            codebases.map((c) => [c, facets.codebase ? `${codebaseName(c)} (${facets.codebase[c] ?? 0})` : codebaseName(c)]),
            (codebase) => set({ codebase }))}
          {select('Language', picks.language, [['', languageText(ownLanguages().join(','))], ['all', 'All languages']],
            counted(facets.language, languageText), (language) => set({ language }))}
          {select('Theme', picks.genre, [['', 'Any']], counted(facets.genres), (genre) => set({ genre, subgenre: '' }))}
          {picks.genre && (some(subgenres) || picks.subgenre) &&
            select('Setting', picks.subgenre, [['', 'Any']], counted(subgenres), (subgenre) => set({ subgenre }))}
          {some(facets.roleplay) && select('Roleplay', picks.roleplay, [['', 'Any']], counted(facets.roleplay), (roleplay) => set({ roleplay }))}
          {some(facets.registration) &&
            select('Registration', picks.registration, [['', 'Any']], counted(facets.registration), (registration) => set({ registration }))}
        </div>
        <fieldset>
          <legend>Rating</legend>
          {ratings.map(([v, label, n, note]) => (
            <label key={v} className="wpc-radio" title={note}>
              <input type="radio" name="wpc-rating" checked={rating === v} onChange={() => set({ rating: v })} />
              {label}
              {n !== undefined && <small> {n}</small>}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Show only</legend>
          {chip('gui', picks.gui, 'Graphical interface', facets.gui?.yes, () => set({ gui: !picks.gui }))}
          {TOGGLES.map(([k, label]) => chip(k, picks[k], label, undefined, () => set({ [k]: !picks[k] })))}
        </fieldset>
        <fieldset>
          <legend>Protocols (a game must offer all you pick)</legend>
          {ENHANCEMENTS.filter(([k]) => k !== 'charset' && (k !== 'atcp' || facets.protocols?.atcp)).map(([k, label]) =>
            chip(k, picks.protocols.includes(k), label, facets.protocols && (facets.protocols[k] ?? 0), () =>
              set({ protocols: picks.protocols.includes(k) ? picks.protocols.filter((x) => x !== k) : [...picks.protocols, k] }),
            ),
          )}
        </fieldset>
      </div>
    </div>
  );
}

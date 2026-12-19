// SPDX-License-Identifier: GPL-3.0-or-later
//
// The result of "Check for changes" (gmpp.standing), in three parts. First the counts per class; then the
// classes that need a person (conflict, target-removed, calls-changed, no-base, merges-cleanly) above the
// rest; and per unit what the game had (Existing), what the game did to it (the diff from Existing, the changed
// lines marked with + and -, not by colour alone) and what we did (Our change, with its standing and the
// attributes it calls that the remote changed). The unit's action says what can be done.
import { useMemo, useState } from 'react';
import { shown } from '@common/files';
import type { GmppStandingReport, GmppStandingText, GmppStandingUnit } from '../gmppTypes';

/** The classes whose units need a person, worst first. */
export const PERSON_CLASSES = ['conflict', 'target-removed', 'calls-changed', 'no-base', 'merges-cleanly'] as const;
/** The rest, in the order they are shown. */
export const OTHER_CLASSES = ['remote-only', 'still-applies', 'converged', 'not-in-live', 'unchanged'] as const;

const MEANING: Record<string, string> = {
  conflict: 'Both sides changed it differently',
  'target-removed': 'We changed it and the game deleted it',
  'calls-changed': 'Ours is untouched by the game, but it calls something the game changed',
  'no-base': 'The base does not know this object, so who changed it cannot be told',
  'merges-cleanly': 'Both changed it and a verified merge exists',
  'remote-only': 'The game changed it and we did not',
  'still-applies': 'We changed it and the game did not',
  converged: 'Both made the same change',
  'not-in-live': 'The game data did not cover this object',
  unchanged: 'Neither side changed it',
};

/** The class in plain words (the class itself stays in the tooltip and in the report). */
export const PLAIN: Record<string, string> = {
  conflict: 'both changed it',
  'target-removed': 'you changed it, the game deleted it',
  'calls-changed': 'yours calls something the game changed',
  'no-base': 'no earlier copy to compare with',
  'merges-cleanly': 'both changed it, merges cleanly',
  'remote-only': 'changed on the game',
  'still-applies': 'yours, not on the game yet',
  converged: 'both made the same change',
  'not-in-live': 'not read from the game',
  unchanged: 'unchanged',
};
export const plainOf = (c: string): string => PLAIN[c] ?? c;

/** What the three questions a person has about a report come to: what needs them, what is safe to take, what is theirs to upload. */
export function summarizeReport(r: GmppStandingReport): { attention: number; safe: number; mine: number; units: number } {
  const all = r.objects.flatMap((o) => o.units);
  return {
    attention: all.filter((u) => u.action === 'needs-person').length,
    safe: all.filter((u) => u.action === 'apply-remote').length,
    mine: all.filter((u) => u.standing === 'still-applies').length,
    units: all.length,
  };
}

export const classesOf = (r: GmppStandingReport): string[] => {
  const known: string[] = [...PERSON_CLASSES, ...OTHER_CLASSES];
  const extra = Object.keys(r.counts).filter((c) => !known.includes(c));
  return [...known, ...extra];
};

/** Every unit of the report, flat. */
export const unitsOf = (r: GmppStandingReport): GmppStandingUnit[] => r.objects.flatMap((o) => o.units);

const text = (t?: GmppStandingText): string | null => (t && t.text !== undefined ? t.text : null);
const clip = (s: string): string => s.split('\n').map(shown).join('\n');

function Value({ label, t, none }: { label: string; t?: GmppStandingText; none: string }) {
  const v = text(t);
  return v !== null ? (
    <pre className="wpg-value" aria-label={label}>
      {clip(v)}
    </pre>
  ) : t ? (
    <p className="wpg-dim">Text not loaded (hash {t.hash.slice(0, 12)}).</p>
  ) : (
    <p className="wpg-dim">{none}</p>
  );
}

export function DiffLines({ unit }: { unit: GmppStandingUnit }) {
  const d = unit.diff;
  if (unit.remoteChange === 'none' && !d) return <p className="wpg-dim">The game did not touch it.</p>;
  if (!d) return <p className="wpg-dim">The game {unit.remoteChange} it (no line diff).</p>;
  const lines = d.lines ?? [];
  const hidden = d.linesAdded + d.linesRemoved - lines.length;
  return (
    <div className="wpg-diff">
      {d.layoutOnly && <p className="wpg-dim">Only the layout differs.</p>}
      <div role="group" aria-label="Changed lines">
        {lines.map((l, i) => (
          <div key={i} className={`wpg-line ${l.op === '+' ? 'wpg-add' : 'wpg-del'}`}>
            {/* the sign is shown as text (colour is not the only carrier) and said as words: aria-label on a plain div is not spoken */}
            <span className="wpg-op" aria-hidden="true">
              {l.op}
            </span>
            <span className="sr-only">{l.op === '+' ? 'Added: ' : 'Removed: '}</span>
            <span className="wpg-linetext">{clip(l.text)}</span>
          </div>
        ))}
      </div>
      {hidden > 0 && <p className="wpg-dim">{hidden} more changed lines not shown.</p>}
      {(d.tree ?? []).length > 0 && (
        <ul className="wpg-tree" aria-label="Structure of the change">
          {d.tree!.map((c, i) => (
            <li key={i}>
              {c.op} {shown(c.path)}
              {c.from || c.to ? `: ${shown(c.from ?? '')} to ${shown(c.to ?? '')}` : ''}
            </li>
          ))}
          {(d.treeTotal ?? 0) > d.tree!.length && <li className="wpg-dim">and {d.treeTotal! - d.tree!.length} more</li>}
        </ul>
      )}
    </div>
  );
}

export interface UnitActions {
  /** can the game's changes be written (a write is allowed, nothing is running) */
  canApply: boolean;
  /** open the apply box for the set of units the game changed and we did not */
  onApply(): void;
  /** the unit's source file and line */
  onOpen(file: string, line?: number): void;
  /** make a file under changes/ holding the game's value of this unit */
  onCopyProtected(u: GmppStandingUnit): void;
  canCopy: boolean;
  /** how many apply-remote units the set holds */
  applyCount: number;
}

export function UnitCard({ u, act }: { u: GmppStandingUnit; act: UnitActions }) {
  const [preview, setPreview] = useState(false);
  const refs = u.calls ?? [];
  const by = u.calledBy ?? [];
  return (
    <article className="wpg-unit" aria-label={`${u.id}, ${plainOf(u.standing)}`}>
      <h4>
        <span className="wpg-id">{shown(u.id)}</span> <span className={`wpg-badge wpg-c-${u.standing}`} title={`Class: ${u.standing}`}>{plainOf(u.standing)}</span>
        {u.file && (
          <button type="button" className="wpg-link" onClick={() => act.onOpen(u.file!, u.line)}>
            {shown(u.file)}
            {u.line ? `:${u.line}` : ''}
          </button>
        )}
      </h4>
      <div className="wpg-three">
        <section aria-label="As it was">
          <h5>As it was (baseline)</h5>
          <Value label={`Existing value of ${u.id}`} t={u.existing} none="The base has no such attribute." />
        </section>
        <section aria-label="What the game changed">
          <h5>
            What the game changed: {u.remoteChange}
            {u.diff ? ` (+${u.diff.linesAdded} -${u.diff.linesRemoved})` : ''}
          </h5>
          <DiffLines unit={u} />
        </section>
        <section aria-label="Your change">
          <h5>Your change: {u.ourChange}</h5>
          {u.ourChange !== 'none' && <Value label={`Our value of ${u.id}`} t={u.ours} none="We have no value for it (we deleted it)." />}
          <p>
            Where it stands: <strong>{plainOf(u.standing)}</strong>
            {u.reasons.length > 0 && <>. {u.reasons.map(shown).join(' ')}</>}
          </p>
          {refs.length > 0 && (
            <div className="wpg-calls">
              <p>Calls what the remote changed:</p>
              <ul>
                {refs.map((r, i) => (
                  <li key={i}>
                    {shown(r.unit)} {r.remoteChange ? `(the game ${r.remoteChange} it)` : ''}
                  </li>
                ))}
                {(u.callsTotal ?? 0) > refs.length && <li className="wpg-dim">and {u.callsTotal! - refs.length} more</li>}
              </ul>
            </div>
          )}
          {by.length > 0 && (
            <div className="wpg-calls">
              <p>Called by:</p>
              <ul>
                {by.map((r, i) => (
                  <li key={i}>
                    {shown(r.unit)} {r.ourChange ? `(ours: ${r.ourChange})` : ''}
                  </li>
                ))}
                {(u.calledByTotal ?? 0) > by.length && <li className="wpg-dim">and {u.calledByTotal! - by.length} more</li>}
              </ul>
            </div>
          )}
        </section>
      </div>
      <div className="wpg-actions" role="group" aria-label={`What to do about ${u.id}`}>
        {u.action === 'apply-remote' && (
          <>
            <button type="button" aria-expanded={preview} onClick={() => setPreview((p) => !p)}>
              {preview ? 'Hide the preview' : "Preview the game's value"}
            </button>
            {preview && (
              <div className="wpg-preview">
                <p>
                  Applying writes the game&apos;s value into the source of this unit
                  {u.remoteChange === 'deleted' ? ' (the attribute is deleted)' : ''}. Nothing is written until you apply.
                </p>
                {u.remoteChange !== 'deleted' && <Value label={`The game's value of ${u.id}`} t={u.remote} none="No text." />}
                <button type="button" disabled={!act.canApply} onClick={act.onApply}>
                  {act.applyCount > 1 ? `Apply... (${act.applyCount} changes together)` : 'Apply...'}
                </button>
                {act.applyCount > 1 && <p className="wpg-dim">The host applies all the units the game changed and we did not in one go: the box lists them before anything is written.</p>}
              </div>
            )}
          </>
        )}
        {u.action === 'keep-ours' && <p>Keeping ours: the game did not change it.</p>}
        {u.action === 'needs-person' && (
          <div className="wpg-person">
            <p>
              <strong>Needs your decision.</strong> {u.refusedWhy ? shown(u.refusedWhy) : u.reasons.length ? u.reasons.map(shown).join(' ') : MEANING[u.standing] ?? ''}
            </p>
            {u.merged !== undefined && (
              <>
                <p>A verified merge of both changes:</p>
                <pre className="wpg-value" aria-label={`Merged value of ${u.id}`}>
                  {clip(u.merged)}
                </pre>
              </>
            )}
            {u.refusedCode === 'protected' && (
              <div className="wpg-protected">
                <p>
                  This unit is in a protected folder (existing/): sync will not change it. The game&apos;s value is above; our changes go in
                  changes/.
                </p>
                <button type="button" disabled={!act.canCopy} onClick={() => act.onCopyProtected(u)}>
                  Copy the game&apos;s value into changes/...
                </button>
              </div>
            )}
            <p className="wpg-dim">
              Nothing is written until you decide. If you upload now, your version replaces the game&apos;s.
            </p>
            {u.file && (
              <button type="button" onClick={() => act.onOpen(u.file!, u.line)}>
                Open in editor
              </button>
            )}
            {u.refusedCode && u.refusedCode !== 'protected' && <p className="wpg-dim">Refused: {u.refusedCode}.</p>}
          </div>
        )}
        {u.action === 'none' && <p className="wpg-dim">Nothing to do.</p>}
      </div>
    </article>
  );
}

const PAGE = 25;

function Group({ cls, units, act, open }: { cls: string; units: GmppStandingUnit[]; act: UnitActions; open: boolean }) {
  const [shownN, setShownN] = useState(PAGE);
  return (
    <details className="wpg-group" open={open}>
      <summary title={MEANING[cls]}>
        <span className={`wpg-badge wpg-c-${cls}`} title={`Class: ${cls}`}>{plainOf(cls)}</span> {units.length}
      </summary>
      {units.slice(0, shownN).map((u) => (
        <UnitCard key={u.id} u={u} act={act} />
      ))}
      {units.length > shownN && (
        <button type="button" onClick={() => setShownN((n) => n + PAGE)}>
          Show {Math.min(PAGE, units.length - shownN)} more of {units.length - shownN}
        </button>
      )}
    </details>
  );
}

export interface StandingViewProps {
  report: GmppStandingReport;
  act: UnitActions;
}

export function StandingView({ report, act }: StandingViewProps) {
  const all = useMemo(() => unitsOf(report), [report]);
  const sum = summarizeReport(report);
  // grouped by what the person has to DO, then by kind inside the group
  const groups = useMemo(() => {
    const by = (pick: (u: GmppStandingUnit) => boolean): [string, GmppStandingUnit[]][] => {
      const m = new Map<string, GmppStandingUnit[]>();
      for (const u of all.filter(pick)) m.set(u.standing, [...(m.get(u.standing) ?? []), u]);
      const known: string[] = [...PERSON_CLASSES, ...OTHER_CLASSES];
      return [...m].sort((a, b) => (known.indexOf(a[0]) + 1 || 99) - (known.indexOf(b[0]) + 1 || 99));
    };
    return {
      attention: by((u) => u.action === 'needs-person'),
      safe: by((u) => u.action === 'apply-remote'),
      rest: by((u) => u.action !== 'needs-person' && u.action !== 'apply-remote' && u.standing !== 'unchanged'),
    };
  }, [all]);
  const classes = classesOf(report);
  const byClass = new Map<string, number>();
  for (const u of all) byClass.set(u.standing, (byClass.get(u.standing) ?? 0) + 1);
  const counts = classes.filter((c) => (report.counts[c] ?? 0) > 0 || byClass.has(c));
  const changed = all.filter((u) => u.standing !== 'unchanged').length;
  const section = (label: string, hint: string, list: [string, GmppStandingUnit[]][], open: boolean) =>
    list.length > 0 && (
      <section aria-label={label}>
        <h4>
          {label} ({list.reduce((n, [, us]) => n + us.length, 0)})
        </h4>
        <p className="wpg-dim">{hint}</p>
        {list.map(([c, us]) => (
          <Group key={c} cls={c} units={us} act={act} open={open} />
        ))}
      </section>
    );
  return (
    <div className="wpg-standing">
      <p className="wpg-sub">
        {report.role === 'test' ? 'Compared with the last upload' : 'Compared with the original game'}
        {report.build ? ` (build ${report.build.n})` : ''}. {report.trackedInNewData} of {report.tracked.length} tracked objects were read.
      </p>
      <p>
        {sum.units} attributes checked: <strong>{sum.attention}</strong> need you, <strong>{sum.safe}</strong> can be taken from the game, <strong>{sum.mine}</strong> of yours are not on the game yet.
      </p>
      <ul className="wpg-counts" aria-label="Counts by kind">
        {counts.map((c) => (
          <li key={c}>
            <span className={`wpg-badge wpg-c-${c}`} title={`Class: ${c}`}>{plainOf(c)}</span> <strong>{report.counts[c] ?? 0}</strong>
          </li>
        ))}
      </ul>
      {changed === 0 && report.trackedInNewData > 0 && <p role="status">Nothing changed: all {sum.units} attributes are as they were.</p>}
      {section('Needs your attention', 'Both sides changed these, or one side deleted them. Nothing is written until you decide.', groups.attention, true)}
      {section('Safe to take from the game', 'The game changed these and you did not. Taking them writes the game\'s text into your files, after a preview.', groups.safe, true)}
      {section('Nothing to decide', 'Yours that are not on the game yet (an upload sends them), or the same on both sides.', groups.rest, false)}
      {(report.notes ?? []).map((n) => (
        <p key={n} className="wpg-dim">
          {shown(n)}
        </p>
      ))}
    </div>
  );
}

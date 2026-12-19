// SPDX-License-Identifier: GPL-3.0-or-later
//
// What the project last learned about the game it is bound to, kept in memory by project (like the binding and the
// baseline) so the Game tab, the status bar's sync chip, the Upload dialog and the guided "next step" all read the same
// answer, and so that the result of "Check for changes" is still there after the drawer shows another tab. Nothing here
// is written to disk and nothing asks the game: it only remembers what was already read. The last check of a project
// and game is also kept in the editor's cache (checkCache.ts) and put back here when the project and game come up
// again: such a check is marked `restored` and is always worded as an earlier session's, and as stale when it is.
import { useSyncExternalStore } from 'react';
import type { GmppStandingResult, GmppVerifyResult } from '../gmppTypes';
import { bindingKey, type GameBinding } from './binding';
import { summarizeReport } from './StandingView';

export type CheckOutcome = { kind: 'result'; r: GmppStandingResult } | { kind: 'error'; message: string; code: string };

/** A check older than this many hours, read back from an earlier session, is called stale. */
export const STALE_HOURS = 24;

export interface CheckRecord {
  at: number;
  session: string;
  outcome: CheckOutcome;
  /** read back from the editor's cache: the check of an earlier session. filesChanged: the project's files are not what they were when it was made */
  restored?: { filesChanged: boolean };
}

export interface UploadRecord {
  at: number;
  session: string;
  ok: boolean;
  verify: 'none' | 'ok' | 'differs';
  /** the game profile the upload went to, and the build record it made (what a later verify reads against) */
  game?: string;
  build?: string;
}

export interface SyncState {
  /** the last "Check for changes" of this project (for the connection it was made on) */
  check: CheckRecord | null;
  /** the last upload that ran to the end or stopped, and whether the game was read back after it */
  upload: UploadRecord | null;
  /** the last verify against the game (what the Game tab's Upload step shows) */
  verify?: { at: number; session: string; result: GmppVerifyResult } | null;
  /** a menu or the palette asked for a verify: the Game tab runs it (it has the progress bar) as soon as it is on screen */
  verifyAsked?: boolean;
}

const EMPTY: SyncState = { check: null, upload: null };
const states = new Map<string, SyncState>();
const listeners = new Set<() => void>();
/** the project and game pairs whose cached check was looked for already (once per run of the app) */
export const restoreTried = new Set<string>();

export const syncOf = (root: string, dir: string): SyncState => states.get(bindingKey(root, dir)) ?? EMPTY;
export const forgetSync = (): void => (states.clear(), restoreTried.clear(), listeners.forEach((f) => f()));

/** "just now", "3 min ago", "2 h ago", "yesterday", "3 days ago": when something was last read */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  const h = Math.round(s / 3600);
  if (h < 24) return `${h} h ago`;
  return h < 48 ? 'yesterday' : `${Math.round(h / 24)} days ago`;
}

export type Staleness = 'files' | 'old' | null;
/** Why a check read back from an earlier session cannot be trusted as current (a check made in this session is never called stale here). */
export function stalenessOf(c: Pick<CheckRecord, 'at' | 'restored'>, now = Date.now()): Staleness {
  if (!c.restored) return null;
  if (c.restored.filesChanged) return 'files';
  return now - c.at > STALE_HOURS * 3600_000 ? 'old' : null;
}
const staleWords = (st: Exclude<Staleness, null>): string => (st === 'files' ? 'Stale: your files changed since' : `Stale: older than ${STALE_HOURS} hours`);

/** The line the Game tab shows next to Check for changes. */
export function checkLine(c: Pick<CheckRecord, 'at' | 'restored'>, now = Date.now()): string {
  if (!c.restored) return `Last checked ${ago(c.at, now)}.`;
  const st = stalenessOf(c, now);
  return `Checked ${ago(c.at, now)} (last session).${st ? ` ${staleWords(st)}; check again.` : ''}`;
}

function put(root: string, dir: string, patch: Partial<SyncState>): void {
  const k = bindingKey(root, dir);
  states.set(k, { ...(states.get(k) ?? EMPTY), ...patch });
  listeners.forEach((f) => f());
}

export const recordCheck = (root: string, dir: string, session: string, outcome: CheckOutcome | null): void =>
  put(root, dir, { check: outcome ? { at: Date.now(), session, outcome } : null });
/** Puts a check read back from the cache in, unless this session already has one for the connection. */
export function recordRestored(root: string, dir: string, session: string, c: { at: number; outcome: CheckOutcome; filesChanged: boolean }): void {
  const have = syncOf(root, dir).check;
  if (have && have.session === session) return;
  put(root, dir, { check: { at: c.at, session, outcome: c.outcome, restored: { filesChanged: c.filesChanged } } });
}
export const recordUpload = (root: string, dir: string, session: string, ok: boolean, verify: 'none' | 'ok' | 'differs' = 'none', game?: string, build?: string): void =>
  put(root, dir, { upload: { at: Date.now(), session, ok, verify, ...(game ? { game } : {}), ...(build ? { build } : {}) }, verify: null, verifyAsked: false });
export const recordVerifyResult = (root: string, dir: string, session: string, result: GmppVerifyResult): void => put(root, dir, { verify: { at: Date.now(), session, result } });
/** A menu or the palette asks for a verify; the Game tab runs it. */
export const askVerify = (root: string, dir: string): void => put(root, dir, { verifyAsked: true });
export const clearVerifyAsk = (root: string, dir: string): void => put(root, dir, { verifyAsked: false });

/** Why "Verify against the game" is not available, in one line, or null when it is. It reads the game with the bound connection and checks the last upload's build record. */
export function whyNoVerify(s: SyncState, b: Pick<GameBinding, 'status' | 'boundId'>): string | null {
  if (b.status === 'none') return 'No game is bound to this project. Pick an open game in the Game tab.';
  if (b.status !== 'bound') return 'The bound game is not connected.';
  const u = s.upload && s.upload.session === b.boundId ? s.upload : null;
  if (!u) return 'No upload to this game has been made from this project yet, so there is nothing to verify.';
  if (!u.game) return 'The last upload left no record of which game it went to.';
  return null;
}
export const recordVerify = (root: string, dir: string, verify: 'ok' | 'differs'): void => {
  const u = syncOf(root, dir).upload;
  if (u) put(root, dir, { upload: { ...u, verify } });
};

export function useSync(root: string, dir: string): SyncState {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => syncOf(root, dir),
  );
}

export type Tone = 'ok' | 'info' | 'warn' | 'bad';

export interface SyncSummary {
  /** the words of the status bar's chip (null: nothing to show, no game is bound) */
  text: string | null;
  tone: Tone;
  /** a sentence for the tooltip and the screen reader */
  title: string;
  attention: number;
  safe: number;
  mine: number;
  /** a check of this connection was made, and it can be trusted as current */
  checked: boolean;
  /** the check is from an earlier session and no longer current */
  stale?: Exclude<Staleness, null>;
}

const n = (k: number, w: string): string => `${k} ${w}`;

/** What the last check and upload say, in the words of the chip. The check is trusted only for the connection it was made on. */
export function summarizeSync(s: SyncState, b: Pick<GameBinding, 'status' | 'boundId'>, now = Date.now()): SyncSummary {
  const none = (text: string | null, title: string, tone: Tone = 'info'): SyncSummary => ({ text, tone, title, attention: 0, safe: 0, mine: 0, checked: false });
  if (b.status !== 'bound') return none(null, 'No game is connected to this project');
  const c = s.check && s.check.session === b.boundId ? s.check : null;
  const u = s.upload && s.upload.session === b.boundId ? s.upload : null;
  if (u && (!c || u.at >= c.at)) {
    if (!u.ok) return none('Upload stopped', 'The last upload did not finish. Open the Game tab to see where it stopped.', 'bad');
    if (u.verify === 'ok') return { ...none('In sync (verified)', 'The game was read back after the upload and holds what was sent.', 'ok'), checked: true };
    if (u.verify === 'differs') return none('Game differs after upload', 'The game was read back after the upload and differs from what was sent. Open the Game tab.', 'bad');
    return none('Uploaded, not verified', 'The upload finished. Open the Game tab and verify that the game holds what was sent.', 'info');
  }
  if (!c) return none('Not checked', 'This game has not been checked for changes since the app started. Click to open the Game tab.');
  if (c.outcome.kind === 'error') return none('Check failed', c.outcome.message, 'bad');
  const r = c.outcome.r.report;
  if (!r) return none('Check incomplete', 'The check did not reach the game. Open the Game tab.', 'warn');
  const k = summarizeReport(r);
  const st = stalenessOf(c, now);
  if (st) {
    const w = `${staleWords(st)}.`;
    return { ...none(`Stale check (${ago(c.at, now)})`, `${w} The last check was made ${ago(c.at, now)} in an earlier session. Open the Game tab and check again.`, 'info'), stale: st };
  }
  // a check of an earlier session that is still current says when it was made
  const when = c.restored ? `, checked ${ago(c.at, now)}` : '';
  const whenTitle = c.restored ? ` (checked ${ago(c.at, now)}, in an earlier session; your files have not changed since)` : '';
  const base = { attention: k.attention, safe: k.safe, mine: k.mine, checked: true };
  if (k.attention > 0) return { ...base, tone: 'warn', text: `${n(k.attention, 'need attention')}${when}`, title: `${n(k.attention, 'things need your attention')} before you upload${whenTitle}. Click to review them.` };
  if (k.safe > 0) return { ...base, tone: 'info', text: `${n(k.safe, 'changed on the game')}${when}`, title: `${n(k.safe, 'things were changed on the game')} that you can take into your files${whenTitle}. Click to review them.` };
  if (k.mine > 0) return { ...base, tone: 'info', text: `${n(k.mine, 'of yours to upload')}${when}`, title: `${n(k.mine, 'of your changes are')} not on the game yet${whenTitle}. The game has not changed anything of its own.` };
  return { ...base, tone: 'ok', text: `In sync${when}`, title: `The game and the project agree: nothing to take, nothing to upload${whenTitle}.` };
}

export interface StepInfo {
  /** 1 Game, 2 Baseline, 3 Defines, 4 Check, 5 Upload */
  current: 1 | 2 | 3 | 4 | 5;
  done: [boolean, boolean, boolean, boolean, boolean];
  text: string;
}

export const STEPS = ['Game', 'Baseline', 'Defines', 'Check', 'Upload'] as const;

/** The one calm line of the Game tab: what to do next, from what is known. Nothing here asks the game. */
export function nextStep(i: {
  binding: Pick<GameBinding, 'status' | 'boundId'> & { sessions: unknown[] | null };
  hasBaseline: boolean;
  definesKept: boolean;
  tracked: number;
  sync: SyncState;
  /** what the probe of the game said, in a sentence (recogniseStore): it replaces the usual words of step 2 */
  recog?: string | null;
}): StepInfo {
  const sum = summarizeSync(i.sync, i.binding);
  const bound = i.binding.status === 'bound';
  const u = i.sync.upload && i.sync.upload.session === i.binding.boundId ? i.sync.upload : null;
  const done: StepInfo['done'] = [bound, bound && i.hasBaseline, bound && i.definesKept, bound && sum.checked, bound && !!u && u.ok && u.verify === 'ok'];
  // a later step that is done means the earlier ones were done or skipped on purpose
  for (let k = 3; k >= 0; k--) if (done[k + 1]) done[k] = true;
  let current: StepInfo['current'] = (done.findIndex((d) => !d) + 1 || 5) as StepInfo['current'];
  let text: string;
  if (current === 1) text = i.binding.status === 'gone' ? 'The game this project was bound to has closed. Pick another open game, or open the world again.' : (i.binding.sessions?.length ?? 0) === 0 ? 'Open a world and connect to it, then pick it here. Everything below works on the game you pick.' : 'Pick the game this project goes to. Everything below works on that game.';
  else if (current === 2 && i.recog) text = i.recog;
  else if (current === 2) text = 'This game has no baseline yet. A baseline is a copy of its current code to compare against: create one, or match the game to the project.';
  else if (current === 3) text = 'Ask gmpp which defines this game needs, so the project builds the way the game is set up. Nothing is changed.';
  else if (current === 4 && sum.stale) text = `The last check is stale (${sum.stale === 'files' ? 'your files changed since it was made' : `it is older than ${STALE_HOURS} hours`}). Check for changes again.`;
  else if (current === 4) text = i.tracked === 0 ? 'Choose the objects whose code this project keeps in sync, then check for changes.' : 'Check for changes: compares the game with your baseline and your files. Nothing is written.';
  else {
    current = 5;
    if (u && u.ok && u.verify === 'ok') text = 'All done: the game holds what was sent.';
    else if (u && u.ok) text = 'The upload finished. Verify that the game holds what was sent.';
    else if (u) text = 'The last upload stopped part way. Open Upload to see where, and resume or plan again.';
    else if (sum.attention > 0) text = `${sum.attention === 1 ? '1 thing needs' : `${sum.attention} things need`} your attention before you upload. Review ${sum.attention === 1 ? 'it' : 'them'} under Check.`;
    else if (sum.safe > 0) text = `The game changed ${sum.safe === 1 ? '1 thing' : `${sum.safe} things`}. Take ${sum.safe === 1 ? 'it' : 'them'} into your files, or upload to overwrite ${sum.safe === 1 ? 'it' : 'them'}.`;
    else text = sum.mine > 0 ? `Ready to upload: ${sum.mine === 1 ? '1 change of yours is' : `${sum.mine} changes of yours are`} not on the game yet.` : 'Ready. Upload when you have something to send.';
  }
  return { current, done, text };
}

/** How many attributes the game changed or deleted since the baseline: an upload of the project's own text would replace them. */
export function wouldOverwrite(r: { objects: { units: { remoteChange: string }[] }[] }): number {
  return r.objects.reduce((n, o) => n + o.units.filter((u) => u.remoteChange === 'changed' || u.remoteChange === 'deleted').length, 0);
}

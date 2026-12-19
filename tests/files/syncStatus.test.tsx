// The sync status: the quiet chip in the status bar, the one-line "next step" and the five steps of the Game tab, the
// check that is still there after the drawer shows another tab, and what the Upload dialog says about the last check.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryBackend } from '@common/files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePanel } from '../../src/files/gmpp/GamePanel';
import { BeforeYouSend } from '../../src/files/gmpp/UploadDialog';
import { GmppEnvProvider } from '../../src/files/gmpp/shared';
import { forgetBindings } from '../../src/files/gmpp/binding';
import { BaselineNotice } from '../../src/files/gmpp/BaselineNotice';
import { forgetBaselines } from '../../src/files/gmpp/baselineStore';
import { forgetSync, nextStep, summarizeSync, type SyncState } from '../../src/files/gmpp/syncStore';
import { MockGmppHost } from '../../src/files/mockGmppHost';
import { openFile, useCleanState } from './workbenchHelpers';
import { workbenchHost } from './workbenchFixtures';
import { F, projectRef, standingOf, unit } from './gmppFixtures';

useCleanState();
afterEach(() => {
  cleanup();
  forgetBindings();
  forgetBaselines();
  forgetSync();
});

const SPACE = { id: 'a', name: 'Space', host: 'space.example', port: 4201, account: 'TASpace' };
const fetchSummary = (fetched: string[]) => ({ requested: fetched, fetched, complete: true, problems: [], captures: 1, commands: 4, waitedMs: 0, dumpBytes: 100 });
const bound = { status: 'bound' as const, boundId: 'a' };
const ok = (r = standingOf([])): SyncState => ({ check: { at: Date.now(), session: 'a', outcome: { kind: 'result', r: { status: 'done', report: r } as never } }, upload: null });

describe('the words of the sync chip', () => {
  it('is not shown while no game is bound', () => {
    expect(summarizeSync({ check: null, upload: null }, { status: 'none', boundId: null }).text).toBeNull();
  });
  it('says Not checked until a check of this connection was made, and ignores a check of another connection', () => {
    expect(summarizeSync({ check: null, upload: null }, bound).text).toBe('Not checked');
    expect(summarizeSync(ok(), { status: 'bound', boundId: 'b' }).text).toBe('Not checked');
  });
  it('puts what needs the person first, then what the game changed, then what is only ours, else In sync', () => {
    expect(summarizeSync(ok(F.standing), bound).text).toBe('4 need attention');
    const safe = standingOf([unit('#10/FNX'), unit('#10/STILL')]);
    expect(summarizeSync(ok(safe), bound).text).toBe('1 changed on the game');
    expect(summarizeSync(ok(standingOf([unit('#10/STILL')])), bound).text).toBe('1 of yours to upload');
    expect(summarizeSync(ok(standingOf([unit('#10/SAME')])), bound)).toMatchObject({ text: 'In sync', tone: 'ok' });
  });
  it('follows the last upload, and the verify after it', () => {
    const base = ok();
    const at = Date.now() + 1000;
    expect(summarizeSync({ ...base, upload: { at, session: 'a', ok: true, verify: 'none' } }, bound).text).toBe('Uploaded, not verified');
    expect(summarizeSync({ ...base, upload: { at, session: 'a', ok: true, verify: 'ok' } }, bound).text).toBe('In sync (verified)');
    expect(summarizeSync({ ...base, upload: { at, session: 'a', ok: true, verify: 'differs' } }, bound)).toMatchObject({ text: 'Game differs after upload', tone: 'bad' });
    expect(summarizeSync({ ...base, upload: { at, session: 'a', ok: false, verify: 'none' } }, bound).text).toBe('Upload stopped');
  });
});

describe('the next step', () => {
  const base = { binding: { ...bound, sessions: [SPACE] }, hasBaseline: false, definesKept: false, tracked: 2, sync: { check: null, upload: null } as SyncState };
  it('goes game, baseline, defines, check, upload, one at a time', () => {
    expect(nextStep({ ...base, binding: { status: 'none', boundId: null, sessions: [SPACE] } }).current).toBe(1);
    expect(nextStep(base).current).toBe(2);
    expect(nextStep({ ...base, hasBaseline: true }).current).toBe(3);
    expect(nextStep({ ...base, hasBaseline: true, definesKept: true }).current).toBe(4);
    const s = nextStep({ ...base, hasBaseline: true, definesKept: true, sync: ok(F.standing) });
    expect(s.current).toBe(5);
    expect(s.text).toContain('4 things need your attention');
  });
  it('treats an earlier step as done when a later one was done (skipping the baseline or the defines is allowed)', () => {
    const s = nextStep({ ...base, sync: ok(standingOf([unit('#10/STILL')])) });
    expect(s.done).toEqual([true, true, true, true, false]);
    expect(s.text).toContain('Ready to upload');
  });
});

describe('what the Upload dialog says about the last check', () => {
  it('warns how many attributes the game changed that the upload would replace', () => {
    render(<BeforeYouSend game="Space" checked={{ at: Date.now(), outcome: { kind: 'result', r: { report: F.standing } } }} />);
    expect(screen.getByLabelText('Before you send').textContent).toMatch(/found 6 attributes the game changed or deleted. Uploading replaces them/);
  });
  it('says so when there was no check, and when the check found nothing to replace', () => {
    const { unmount } = render(<BeforeYouSend game="Space" checked={null} />);
    expect(screen.getByLabelText('Before you send').textContent).toMatch(/has not been checked for changes since the app started/);
    unmount();
    render(<BeforeYouSend game="Space" checked={{ at: Date.now(), outcome: { kind: 'result', r: { report: standingOf([unit('#10/STILL')]) } } }} />);
    expect(screen.getByLabelText('Before you send').textContent).toMatch(/found nothing on Space that this upload would replace/);
  });
});

function panel(host: MockGmppHost) {
  const backend = new MemoryBackend({ 'proj/main.mush': 'x' });
  const el = (
    <GmppEnvProvider value={{ bridge: host.bridge(), root: 'r', dir: 'proj' }}>
      <BaselineNotice live readOnly={false} onFilesChanged={vi.fn()} />
      <GamePanel backend={backend} project={projectRef('proj', { config: { objects: ['#10', '#11'] } })} live readOnly={false} onOpen={vi.fn()} onFilesChanged={vi.fn()} onUpload={vi.fn()} />
    </GmppEnvProvider>
  );
  return { ...render(el), el, user: userEvent.setup() };
}

describe('the Game tab', () => {
  const hostWith = () =>
    new MockGmppHost()
      .sessions([SPACE])
      .reply('gmpp.discover', { discovery: { objects: [], tracked: 2, new: 0, counts: {} } })
      .reply('gmpp.games.list', { games: [] })
      .reply('gmpp.baseline.status', { status: { labeled: true, game: 'space', root: 'existing', files: 3 }, store: true, game: { id: 'space', hasBaseline: true, snapshot: 's1', objects: 2, moves: 1 } })
      .on('gmpp.standing', () => ({ status: 'done', report: F.standing, fetch: fetchSummary(['#10', '#11']) }));

  it('shows the five steps and one calm line for what to do next', async () => {
    const { user } = panel(hostWith());
    const bar = await screen.findByLabelText('Where you are');
    expect(within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toHaveLength(5);
    await waitFor(() => expect(bar.textContent).toContain('Ask gmpp which defines this game needs'));
    expect(within(bar).getByRole('button', { name: '3 Defines, next' })).toBeTruthy();
    await user.click(within(bar).getByRole('button', { name: '1 Game, done' }));
  });

  it('keeps the check after the tab is shown again, and moves the next step on', async () => {
    const host = hostWith();
    const { user, unmount, el } = panel(host);
    await user.click(await screen.findByRole('button', { name: 'Check for changes' }));
    await screen.findByRole('region', { name: 'Changes' });
    expect(screen.getByLabelText('Where you are').textContent).toContain('4 things need your attention');
    unmount();
    render(el);
    expect(await screen.findByRole('region', { name: 'Changes' })).toBeTruthy();
    expect(screen.getByText(/Last checked just now/)).toBeTruthy();
    expect(host.callsOf('gmpp.standing')).toHaveLength(1);
  });
});

describe('the chip in the status bar', () => {
  it('shows Not checked for a bound game, then what a check found, and opens the Game tab', async () => {
    const { host } = workbenchHost();
    host.sessions([SPACE]).on('gmpp.standing', () => ({ status: 'done', report: F.standing, fetch: fetchSummary(['#10']) }));
    host.reply('gmpp.games.list', { games: [] }).reply('gmpp.baseline.status', { status: { labeled: true, game: 'space', root: 'existing', files: 3 }, store: true, game: { id: 'space', hasBaseline: true, objects: 2, moves: 1 } });
    await openFile(host);
    const chip = await screen.findByRole('button', { name: 'Sync: Not checked' });
    await act(async () => void fireEvent.click(chip));
    const check = await screen.findByRole('button', { name: 'Check for changes' });
    expect(screen.getByRole('tab', { name: 'More tabs' }).textContent).toContain('Game');
    await act(async () => void fireEvent.click(check));
    expect(await screen.findByRole('button', { name: 'Sync: 4 need attention' })).toBeTruthy();
  });
});

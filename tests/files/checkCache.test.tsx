// The last "Check for changes" kept in the editor's cache across an app restart, and "Verify against the game" reachable
// beyond the post-upload prompt. A restart is simulated with a new host over the same cache, forgetSync() and a new render.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryBackend } from '@common/files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePanel } from '../../src/files/gmpp/GamePanel';
import { GmppEnvProvider } from '../../src/files/gmpp/shared';
import { forgetBindings } from '../../src/files/gmpp/binding';
import { forgetBaselines } from '../../src/files/gmpp/baselineStore';
import { CHECK_KIND, gameKey } from '../../src/files/gmpp/checkCache';
import { STALE_HOURS, ago, forgetSync, nextStep, recordUpload, summarizeSync, type SyncState } from '../../src/files/gmpp/syncStore';
import { MockCache, MockGmppHost } from '../../src/files/mockGmppHost';
import { openFile, openMore, useCleanState } from './workbenchHelpers';
import { workbenchHost } from './workbenchFixtures';
import { F, clone, projectRef, standingOf, unit } from './gmppFixtures';

useCleanState();
afterEach(() => {
  cleanup();
  forgetBindings();
  forgetBaselines();
  forgetSync();
  vi.useRealTimers();
});

const SPACE = { id: 'a', name: 'Space', host: 'space.example', port: 4201, account: 'TASpace' };
const OTHER = { id: 'b', name: 'Other', host: 'other.example', port: 4300, account: 'x' };
const fetchSummary = (fetched: string[]) => ({ requested: fetched, fetched, complete: true, problems: [], captures: 1, commands: 4, waitedMs: 0, dumpBytes: 100 });
const HOUR = 3600_000;

function hostOver(cache: MockCache, sessions = [SPACE]) {
  const host = new MockGmppHost()
    .sessions(sessions)
    .reply('gmpp.discover', { discovery: { objects: [], tracked: 2, new: 0, counts: {} } })
    .reply('gmpp.games.list', { games: [] })
    .reply('gmpp.baseline.status', { status: { labeled: true, game: 'space', root: 'existing', files: 3 }, store: true, game: { id: 'space', hasBaseline: true, snapshot: 's1', objects: 2, moves: 1 } })
    .on('gmpp.standing', () => ({ status: 'done', report: F.standing, fetch: fetchSummary(['#10', '#11']) }));
  host.cache(cache);
  return host;
}

function panel(host: MockGmppHost) {
  const backend = new MemoryBackend({ 'proj/main.mush': 'x' });
  const el = (
    <GmppEnvProvider value={{ bridge: host.bridge(), root: 'r', dir: 'proj' }}>
      <GamePanel backend={backend} project={projectRef('proj', { config: { objects: ['#10', '#11'] } })} live readOnly={false} onOpen={vi.fn()} onFilesChanged={vi.fn()} onUpload={vi.fn()} />
    </GmppEnvProvider>
  );
  return { ...render(el), user: userEvent.setup() };
}

/** The app is closed and started again: the memory of the page is gone, the cache is not. */
function restart(): void {
  cleanup();
  forgetBindings();
  forgetBaselines();
  forgetSync();
}

describe('what the cache keeps', () => {
  it('stores the last check with its time, its game and a fingerprint, outside the project, as the check ends', async () => {
    const cache = new MockCache();
    const host = hostOver(cache);
    const { user } = panel(host);
    await user.click(await screen.findByRole('button', { name: 'Check for changes' }));
    await screen.findByRole('region', { name: 'Changes' });
    await waitFor(() => expect(host.callsOf('gmpp.cache.put')).toHaveLength(1));
    const put = host.callsOf('gmpp.cache.put')[0] as { kind: string; key: string; payload: { v: number; takenAt: number; fingerprint: string; game: { key: string }; result: { status: string } } };
    expect(put).toMatchObject({ root: 'r', dir: 'proj', kind: CHECK_KIND, key: 'space.example:4201' });
    expect(put.payload).toMatchObject({ v: 1, fingerprint: 'fp-1', game: { key: 'space.example:4201' }, result: { status: 'done' } });
    expect(put.payload.takenAt).toBeGreaterThan(0);
    // the fingerprint was read before the game was asked
    const order = host.calls.map((c) => c.method);
    expect(order.indexOf('gmpp.cache.fingerprint')).toBeLessThan(order.indexOf('gmpp.standing'));
  });

  it('keeps only the last result of a project and game: a new check replaces it', async () => {
    const cache = new MockCache();
    const host = hostOver(cache);
    const { user } = panel(host);
    const check = await screen.findByRole('button', { name: 'Check for changes' });
    await user.click(check);
    await waitFor(() => expect(host.callsOf('gmpp.cache.put')).toHaveLength(1));
    await user.click(check);
    await waitFor(() => expect(host.callsOf('gmpp.cache.put')).toHaveLength(2));
    expect(cache.entries.size).toBe(1);
  });

  it('does not keep a check that did not reach the end, or one made while the cache cannot be read', async () => {
    const cache = new MockCache();
    const host = hostOver(cache).on('gmpp.standing', () => ({ status: 'cancelled', report: F.standing, fetch: fetchSummary(['#10']) }));
    const { user } = panel(host);
    await user.click(await screen.findByRole('button', { name: 'Check for changes' }));
    await screen.findByRole('region', { name: 'Changes' });
    expect(host.callsOf('gmpp.cache.put')).toHaveLength(0);
    cleanup();
    forgetSync();
    const broken = new MockCache();
    broken.broken = true;
    const host2 = hostOver(broken);
    const { user: u2 } = panel(host2);
    await u2.click(await screen.findByRole('button', { name: 'Check for changes' }));
    expect(await screen.findByRole('region', { name: 'Changes' })).toBeTruthy(); // the check itself works without a cache
    expect(broken.entries.size).toBe(0);
  });
});

describe('after the app was restarted', () => {
  async function checked(cache: MockCache): Promise<void> {
    const host = hostOver(cache);
    const { user } = panel(host);
    await user.click(await screen.findByRole('button', { name: 'Check for changes' }));
    await screen.findByRole('region', { name: 'Changes' });
    await waitFor(() => expect(cache.entries.size).toBe(1));
    restart();
  }

  it('shows the check of the last session, worded as an earlier one, with nothing asked of the game', async () => {
    const cache = new MockCache();
    await checked(cache);
    const host = hostOver(cache);
    panel(host);
    expect(await screen.findByRole('region', { name: 'Changes' })).toBeTruthy();
    expect(screen.getByText(/Checked just now \(last session\)\./)).toBeTruthy();
    expect(screen.getByLabelText('About this check').textContent).toMatch(/check of your last session.*Your files have not changed since/);
    expect(screen.queryByText(/Stale/)).toBeNull();
    expect(host.callsOf('gmpp.standing')).toHaveLength(0);
    await waitFor(() => expect(screen.getByLabelText('Where you are').textContent).toContain('4 things need your attention'));
  });

  it('says Stale: your files changed since, calmly, when the fingerprint no longer matches, and keeps Apply off', async () => {
    const cache = new MockCache();
    await checked(cache);
    cache.fingerprint = 'fp-2';
    const host = hostOver(cache);
    panel(host);
    await screen.findByRole('region', { name: 'Changes' });
    expect(screen.getByText(/Stale: your files changed since; check again\./)).toBeTruthy();
    expect(screen.getByLabelText('About this check').textContent).toContain('Stale: your files changed since.');
    expect(screen.queryByRole('button', { name: /^Apply/ })).toBeNull();
  });

  it('says Stale: older than 12 hours when the check is old, and "checked 2 h ago" when it is not', async () => {
    const cache = new MockCache();
    await checked(cache);
    const [k, e] = [...cache.entries][0];
    const payload = e.payload as { takenAt: number };
    payload.takenAt = Date.now() - 2 * HOUR;
    panel(hostOver(cache));
    await screen.findByRole('region', { name: 'Changes' });
    expect(screen.getByText(/Checked 2 h ago \(last session\)\.$/)).toBeTruthy();
    restart();
    payload.takenAt = Date.now() - (STALE_HOURS + 1) * HOUR;
    cache.entries.set(k, e);
    panel(hostOver(cache));
    await screen.findByRole('region', { name: 'Changes' });
    expect(screen.getByText(/Checked yesterday \(last session\)\. Stale: older than 24 hours; check again\./)).toBeTruthy();
  });

  it('shows nothing when the project is bound to another game than the one that was checked', async () => {
    const cache = new MockCache();
    await checked(cache);
    const host = hostOver(cache, [OTHER]);
    panel(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await waitFor(() => expect(host.callsOf('gmpp.cache.get')).toHaveLength(1));
    expect(host.callsOf('gmpp.cache.get')[0]).toMatchObject({ key: 'other.example:4300' });
    expect(screen.queryByRole('region', { name: 'Changes' })).toBeNull();
    expect(screen.queryByText(/last session/)).toBeNull();
  });

  it('ignores an entry that names another game or another version, and one that holds no report', async () => {
    const cache = new MockCache();
    await checked(cache);
    const [, e] = [...cache.entries][0];
    const p = e.payload as { v: number; game: { key: string }; result: { report?: unknown } };
    for (const bad of [() => (p.v = 2), () => ((p.v = 1), (p.game.key = 'elsewhere:1')), () => ((p.game.key = 'space.example:4201'), delete p.result.report)]) {
      bad();
      panel(hostOver(cache));
      await screen.findByRole('button', { name: 'Check for changes' });
      await tick();
      expect(screen.queryByRole('region', { name: 'Changes' })).toBeNull();
      restart();
    }
  });

  it('is replaced by pressing Check for changes', async () => {
    const cache = new MockCache();
    await checked(cache);
    const host = hostOver(cache);
    const { user } = panel(host);
    await screen.findByText(/Checked just now \(last session\)/);
    await user.click(screen.getByRole('button', { name: 'Check for changes' }));
    await waitFor(() => expect(screen.getByText(/Last checked just now/)).toBeTruthy());
    expect(screen.queryByText(/last session/)).toBeNull();
    expect(host.callsOf('gmpp.standing')).toHaveLength(1);
    await waitFor(() => expect(host.callsOf('gmpp.cache.put')).toHaveLength(1));
  });

  const chipHost = (cache: MockCache) => {
    const { host } = workbenchHost();
    host.sessions([SPACE]);
    host.cache(cache);
    host.reply('gmpp.games.list', { games: [] }).reply('gmpp.baseline.status', { status: { labeled: true, game: 'space', root: 'existing', files: 3 }, store: true, game: { id: 'space', hasBaseline: true, objects: 2, moves: 1 } });
    cache.entries.set(['r', 'proj', CHECK_KIND, 'space.example:4201'].join('|'), {
      at: 1,
      payload: { v: 1, takenAt: Date.now() - 2 * HOUR, game: { key: 'space.example:4201', world: 'Space' }, fingerprint: 'fp-1', result: { status: 'done', report: standingOf([unit('#10/SAME')]), fetch: fetchSummary(['#10']) } },
    });
    return host;
  };

  it('the chip says "In sync, checked 2 h ago" for a check of the last session whose files are unchanged', async () => {
    await openFile(chipHost(new MockCache()));
    expect(await screen.findByRole('button', { name: 'Sync: In sync, checked 2 h ago' })).toBeTruthy();
  });

  it('the chip says Stale check, with the reason in its tip, when the files changed', async () => {
    const cache = new MockCache();
    cache.fingerprint = 'fp-2';
    await openFile(chipHost(cache));
    const chip = await screen.findByRole('button', { name: 'Sync: Stale check (2 h ago)' });
    expect(chip.getAttribute('title')).toMatch(/Stale: your files changed since/);
  });
});

const tick = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe('the words of the chip for a check of an earlier session', () => {
  const bound = { status: 'bound' as const, boundId: 'a' };
  const mk = (restored: { filesChanged: boolean } | undefined, age: number): SyncState => ({
    check: { at: Date.now() - age, session: 'a', outcome: { kind: 'result', r: { status: 'done', report: standingOf([unit('#10/SAME')]) } as never }, restored },
    upload: null,
  });
  it('keeps the states and adds when it was checked', () => {
    expect(summarizeSync(mk({ filesChanged: false }, 2 * HOUR), bound)).toMatchObject({ text: 'In sync, checked 2 h ago', tone: 'ok', checked: true });
    expect(summarizeSync(mk({ filesChanged: false }, 23 * HOUR), bound).text).toBe('In sync, checked 23 h ago');
  });
  it('is Stale (and not counted as checked) when the files changed or it is old', () => {
    expect(summarizeSync(mk({ filesChanged: true }, 2 * HOUR), bound)).toMatchObject({ text: 'Stale check (2 h ago)', stale: 'files', checked: false });
    expect(summarizeSync(mk({ filesChanged: false }, 26 * HOUR), bound)).toMatchObject({ stale: 'old', checked: false });
  });
  it('moves the next step back to Check, with a plain reason', () => {
    const base = { binding: { ...bound, sessions: [] }, hasBaseline: true, definesKept: true, tracked: 2 };
    const s = nextStep({ ...base, sync: mk({ filesChanged: true }, HOUR) });
    expect(s.current).toBe(4);
    expect(s.text).toMatch(/last check is stale \(your files changed since it was made\)\. Check for changes again/);
    expect(nextStep({ ...base, sync: mk({ filesChanged: false }, HOUR) }).current).toBe(5);
  });
  it('never calls a check of this session stale, however old', () => {
    expect(summarizeSync(mk(undefined, 40 * HOUR), bound)).toMatchObject({ text: 'In sync', checked: true });
  });
  it('says days for old ages', () => {
    expect(ago(Date.now() - 3 * 24 * HOUR)).toBe('3 days ago');
    expect(gameKey({ name: 'X', host: 'h', port: 1 })).toBe('h:1');
    expect(gameKey({ name: 'Space' })).toBe('Space');
    expect(clone(F.verify).ok).toBeDefined();
  });
});

describe('Verify against the game', () => {
  const uploaded = (game = 'tg', build = 'b1', session = 'a') => recordUpload('r', 'proj', session, true, 'none', game, build);
  const verifyHost = (cache = new MockCache()) => hostOver(cache).on('gmpp.upload.verify', () => ({ report: F.verify }));

  it('is in the Upload step of the Game tab, off with a reason while there is no upload record', async () => {
    panel(verifyHost());
    const btn = await screen.findByRole('button', { name: 'Verify against the game' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/No upload to this game has been made from this project yet/)).toBeTruthy();
  });

  it('is off with a reason while no game is bound', async () => {
    const host = hostOver(new MockCache(), []);
    panel(host);
    const btn = await screen.findByRole('button', { name: 'Verify against the game' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/No game is bound to this project/)).toBeTruthy();
  });

  it('reads the game with the bound connection and the last upload\'s record, and shows the result', async () => {
    const host = verifyHost();
    const { user } = panel(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    act(() => uploaded());
    const btn = await screen.findByRole('button', { name: 'Verify against the game' });
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    await user.click(btn);
    await screen.findByRole('region', { name: 'Verify result' });
    expect(host.callsOf('gmpp.upload.verify')).toHaveLength(1);
    expect(host.callsOf('gmpp.upload.verify')[0]).toMatchObject({ root: 'r', dir: 'proj', game: 'tg', build: 'b1', session: 'a' });
    expect(screen.getByLabelText('Where you are').textContent).toMatch(/All done|differ/i);
  });

  it('is not offered for an upload that went to another connection', async () => {
    panel(verifyHost());
    await screen.findByRole('button', { name: 'Check for changes' });
    act(() => uploaded('tg', 'b1', 'zzz'));
    const btn = screen.getByRole('button', { name: 'Verify against the game' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it('is in the Workbench "..." menu and the command palette, off with the reason, then runs in the Game tab', async () => {
    const { host } = workbenchHost();
    host.sessions([SPACE]);
    host.cache(new MockCache());
    host.on('gmpp.upload.verify', () => ({ report: F.verify }));
    host.reply('gmpp.games.list', { games: [] }).reply('gmpp.baseline.status', { status: { labeled: true, game: 'space', root: 'existing', files: 3 }, store: true, game: { id: 'space', hasBaseline: true, objects: 2, moves: 1 } });
    await openFile(host);
    await screen.findByRole('button', { name: 'Sync: Not checked' });
    await openMore();
    const item = screen.getByRole('button', { name: 'Verify against the game' });
    expect((item as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/No upload to this game has been made from this project yet/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Verify against the game' }), { key: 'Escape' });
    // the palette says why instead of running
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'k', ctrlKey: true });
    let palette = await screen.findByRole('dialog', { name: 'Command palette' });
    await userEvent.type(within(palette).getByRole('combobox'), 'verify against{Enter}');
    expect(host.callsOf('gmpp.upload.verify')).toHaveLength(0);
    expect(await screen.findByText(/No upload to this game has been made/)).toBeTruthy();
    // after an upload: the menu item runs the verify in the Game tab
    act(() => uploaded());
    await openMore();
    const on = await screen.findByRole('button', { name: 'Verify against the game' });
    await waitFor(() => expect((on as HTMLButtonElement).disabled).toBe(false));
    await act(async () => void fireEvent.click(on));
    await waitFor(() => expect(host.callsOf('gmpp.upload.verify')).toHaveLength(1));
    expect(host.callsOf('gmpp.upload.verify')[0]).toMatchObject({ game: 'tg', build: 'b1', session: 'a' });
    expect(await screen.findByRole('region', { name: 'Verify result' })).toBeTruthy();
    // and from the palette
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'k', ctrlKey: true });
    palette = await screen.findByRole('dialog', { name: 'Command palette' });
    await userEvent.type(within(palette).getByRole('combobox'), 'verify against{Enter}');
    await waitFor(() => expect(host.callsOf('gmpp.upload.verify')).toHaveLength(2));
  });
});

// The sync steps of the Game tab through the scripted host at the wire: "Find the project's objects" (a project that
// tracks nothing), "Track and check for changes" in one go, and "Suggest defines for this game" with what it
// keeps. The Go side of the same calls is tested over a fake game in the client (internal/gmppsvc/sync_calls_test.go).
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryBackend } from '@common/files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePanel } from '../../src/files/gmpp/GamePanel';
import { GmppEnvProvider } from '../../src/files/gmpp/shared';
import { forgetBindings } from '../../src/files/gmpp/binding';
import { MockGmppHost } from '../../src/files/mockGmppHost';
import { F, projectRef } from './gmppFixtures';

afterEach(() => {
  cleanup();
  forgetBindings();
});

const SPACE = { id: 'a', name: 'Space', host: 'space.example', port: 4201, account: 'TASpace' };
const fetchSummary = (fetched: string[]) => ({ requested: fetched, fetched, complete: true, problems: [], captures: 1, commands: 4, waitedMs: 0, dumpBytes: 100 });

const DISCOVERY = {
  discovery: {
    objects: [
      { object: '#10', dbref: 10, names: ['OLDOBJ'], sources: ['existing', 'changes'], files: ['existing/ALL.mush'], tracked: false },
      { object: '#11', dbref: 11, names: ['OTHER'], sources: ['existing'], tracked: false },
      { object: '#20', dbref: 20, names: ['NEWOBJ'], sources: ['created'], files: ['created.minc'], tracked: false },
    ],
    tracked: 0,
    new: 3,
    counts: { created: 1, existing: 2, changes: 1 },
  },
};

const SUGGESTION = {
  defines: ['WITH_EXISTING', 'NO_CHANGES'],
  add: ['NO_CHANGES', 'WITH_EXISTING'],
  remove: [],
  same: false,
  role: 'reference',
  created: { checked: 1, exist: 1 },
  reasons: ['All 1 objects the project creates exist in this game: INSTALL off.', 'The game\'s texts equal existing/ and not changes/: this game holds the original.'],
  candidates: [
    { name: 'WITH_EXISTING+NO_CHANGES', flags: ['WITH_EXISTING', 'NO_CHANGES'], defines: ['WITH_EXISTING', 'NO_CHANGES'], units: 3, equal: 3, differ: 0, absent: 0, score: 0.86, chosen: true },
    { name: '(none)', flags: [], defines: [], units: 2, equal: 0, differ: 1, absent: 1, score: 0 },
  ],
  fetched: ['#10', '#11'],
};

function setup(host: MockGmppHost, objects: string[] = []) {
  const backend = new MemoryBackend({ 'proj/main.mush': 'x' });
  const onFilesChanged = vi.fn();
  const project = projectRef('proj', { config: { objects } });
  render(
    <GmppEnvProvider value={{ bridge: host.bridge(), root: 'r', dir: 'proj' }}>
      <GamePanel backend={backend} project={project} live readOnly={false} onOpen={vi.fn()} onFilesChanged={onFilesChanged} onUpload={vi.fn()} />
    </GmppEnvProvider>,
  );
  return { user: userEvent.setup(), onFilesChanged };
}

describe('Find the project\'s objects', () => {
  it('reads the project\'s files by itself when nothing is tracked and offers each object, none asked of a game', async () => {
    const host = new MockGmppHost().sessions([SPACE]).reply('gmpp.discover', DISCOVERY);
    setup(host);
    const group = await screen.findByRole('group', { name: "Objects the project's files name" });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(3);
    expect(within(group).getByText(/OLDOBJ - in existing\/, rewritten in changes\//)).toBeTruthy();
    expect(within(group).getByText(/NEWOBJ - made by this project/)).toBeTruthy();
    expect(host.callsOf('gmpp.discover')[0]).toMatchObject({ root: 'r', dir: 'proj' });
    expect(host.callsOf('gmpp.standing')).toHaveLength(0);
    expect(host.callsOf('gmpp.fetch')).toHaveLength(0);
  });

  it('tracks what is picked and checks it against the bound game in the same step', async () => {
    const host = new MockGmppHost()
      .sessions([SPACE])
      .reply('gmpp.discover', DISCOVERY)
      .reply('gmpp.add', { added: ['#10', '#11'], alreadyTracked: 0, objects: ['#10', '#11'] })
      .on('gmpp.standing', () => ({ report: F.standing, fetch: fetchSummary(['#10', '#11']) }));
    const { user, onFilesChanged } = setup(host);
    const group = await screen.findByRole('group', { name: "Objects the project's files name" });
    // leave the object this project makes out: it is not in the game yet
    await user.click(within(group).getByRole('checkbox', { name: /#20/ }));
    await user.click(within(group).getByRole('button', { name: 'Track the 2 picked and check for changes' }));
    await screen.findByRole('region', { name: 'Changes' });
    expect(host.callsOf('gmpp.add')[0]).toMatchObject({ objects: ['#10', '#11'] });
    const [sent] = host.callsOf('gmpp.standing');
    expect(sent).toMatchObject({ root: 'r', dir: 'proj', session: 'a', verifyWrites: true });
    expect(onFilesChanged).toHaveBeenCalled();
    // the order: tracked first, then the check
    const order = host.calls.map((c) => c.method).filter((m) => m === 'gmpp.add' || m === 'gmpp.standing');
    expect(order).toEqual(['gmpp.add', 'gmpp.standing']);
  });

  it('with no game bound it tracks only, and says to pick a game for the check', async () => {
    const host = new MockGmppHost().sessions([]).reply('gmpp.discover', DISCOVERY).reply('gmpp.add', { added: ['#10', '#11', '#20'], alreadyTracked: 0, objects: [] });
    const { user } = setup(host);
    const group = await screen.findByRole('group', { name: "Objects the project's files name" });
    expect(within(group).queryByRole('button', { name: /and check for changes/ })).toBeNull();
    expect(within(group).getByText(/Pick an open game below/)).toBeTruthy();
    await user.click(within(group).getByRole('button', { name: 'Track the 3 picked' }));
    await vi.waitFor(() => expect(host.callsOf('gmpp.add')).toHaveLength(1));
    expect(host.callsOf('gmpp.standing')).toHaveLength(0);
  });

  it('says what it found when the files name nothing, and when a host has no such call', async () => {
    const host = new MockGmppHost().sessions([SPACE]).reply('gmpp.discover', { discovery: { objects: [], tracked: 0, new: 0, counts: {} } });
    const { user } = setup(host);
    await user.click(await screen.findByRole('button', { name: "Find the project's objects" }));
    await screen.findByText(/files name no object/);
    const old = new MockGmppHost().sessions([SPACE]);
    cleanup();
    const again = setup(old);
    await again.user.click(await screen.findByRole('button', { name: "Find the project's objects" }));
    await screen.findByRole('status');
  });
});

describe('Suggest defines for this game', () => {
  it('asks the bound connection, shows why, and puts the defines in force and with the game', async () => {
    const host = new MockGmppHost()
      .sessions([SPACE])
      .reply('gmpp.discover', { discovery: { objects: [], tracked: 2, new: 0, counts: {} } })
      .on('gmpp.suggestDefines', async (_p, job) => {
        job.progress('fetch', 2, 2, '#11');
        return { suggestion: SUGGESTION };
      })
      .reply('gmpp.options.set', { generation: 2, changed: true, rebuilt: true, defines: SUGGESTION.defines, include: [], roots: [], dirty: true, units: 3 })
      .reply('gmpp.games.list', { games: [] })
      .on('gmpp.games.save', (p) => ({ game: p.game }));
    const { user } = setup(host, ['#10', '#11']);
    await user.click(await screen.findByRole('button', { name: 'Suggest defines for this game' }));
    const view = await screen.findByRole('region', { name: 'Suggested defines' });
    expect(host.callsOf('gmpp.suggestDefines')[0]).toMatchObject({ root: 'r', dir: 'proj', session: 'a' });
    expect(within(view).getByText(/INSTALL off/)).toBeTruthy();
    expect(within(view).getByText(/reference game/)).toBeTruthy();
    await user.click(within(view).getByText(/2 define sets tried/));
    expect(within(within(view).getByRole('table', { name: 'Define sets tried' })).getByText(/\(chosen\)/)).toBeTruthy();
    await user.click(within(view).getByRole('button', { name: 'Use them and keep them with this game' }));
    await screen.findByText(/Defines now: WITH_EXISTING NO_CHANGES\. Kept with the game Space/);
    expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ patch: { addDefines: ['NO_CHANGES', 'WITH_EXISTING'], removeDefines: [] } });
    expect(host.callsOf('gmpp.games.save')[0]).toMatchObject({ game: { id: 'space', role: 'reference', defines: ['WITH_EXISTING', 'NO_CHANGES'] } });
  });

  it('offers the defines kept with the game and puts them in force', async () => {
    const host = new MockGmppHost()
      .sessions([SPACE])
      .reply('gmpp.discover', { discovery: { objects: [], tracked: 2, new: 0, counts: {} } })
      .reply('gmpp.games.list', { games: [{ v: 1, id: 'space', name: 'Space', role: 'reference', defines: ['WITH_EXISTING', 'NO_CHANGES'] }] })
      .reply('gmpp.options.set', { generation: 2, changed: true, rebuilt: true, defines: [], include: [], roots: [], dirty: true, units: 3 });
    const { user } = setup(host, ['#10', '#11']);
    await screen.findByText(/Defines kept with this game/);
    await user.click(screen.getByRole('button', { name: 'Use them' }));
    await screen.findByText(/those kept with Space/);
    expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ patch: { defines: ['WITH_EXISTING', 'NO_CHANGES'] } });
  });

  it('says so when the defines already match', async () => {
    const host = new MockGmppHost()
      .sessions([SPACE])
      .reply('gmpp.discover', { discovery: { objects: [], tracked: 2, new: 0, counts: {} } })
      .reply('gmpp.suggestDefines', { suggestion: { ...SUGGESTION, add: [], remove: [], same: true } });
    const { user } = setup(host, ['#10']);
    await user.click(await screen.findByRole('button', { name: 'Suggest defines for this game' }));
    const view = await screen.findByRole('region', { name: 'Suggested defines' });
    expect(within(view).getByText(/already match this game/)).toBeTruthy();
    expect(within(view).queryByRole('button', { name: 'Use these defines' })).toBeNull();
  });
});

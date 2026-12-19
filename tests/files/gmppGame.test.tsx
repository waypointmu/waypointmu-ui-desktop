// The Game tab: the game connection, "Check for changes" and what comes of it, with the scripted host
// at the wire. Every state the panel can be in: no session, loading and progress, cancel, partial, errors per
// code, empty, the three-part view, the classes that need a person first, the protected flow.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryBackend } from '@common/files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePanel } from '../../src/files/gmpp/GamePanel';
import { GmppEnvProvider } from '../../src/files/gmpp/shared';
import { MockGmppFailure, MockGmppHost } from '../../src/files/mockGmppHost';
import { F, clone, projectRef, protectedUnit, standingOf, unit } from './gmppFixtures';

afterEach(cleanup);

const SESSION = { session: { id: 's1', name: 'Space', state: 'connected', host: 'space.example', port: 4201 } };
const fetchSummary = (fetched: string[], requested = ['#10', '#11']) => ({ requested, fetched, complete: fetched.length === requested.length, problems: [], captures: 1, commands: 4, waitedMs: 0, dumpBytes: 100 });

function setup(host = new MockGmppHost(), o: { live?: boolean; readOnly?: boolean; config?: Record<string, unknown> } = {}) {
  if (!host['handlers'].has('gmpp.session.current')) host.reply('gmpp.session.current', SESSION);
  const backend = new MemoryBackend({ 'proj/main.mush': 'x', 'proj/existing/10.mush': 'y' });
  const onOpen = vi.fn();
  const onFilesChanged = vi.fn();
  const onUpload = vi.fn();
  const bridge = host.bridge();
  const project = projectRef('proj', { config: { objects: ['#10', '#11'], ...(o.config ?? {}) } });
  const view = render(
    <GmppEnvProvider value={{ bridge, root: 'r', dir: 'proj' }}>
      <GamePanel backend={backend} project={project} live={o.live ?? true} readOnly={o.readOnly ?? false} onOpen={onOpen} onFilesChanged={onFilesChanged} onUpload={onUpload} />
    </GmppEnvProvider>,
  );
  return { host, backend, onOpen, onFilesChanged, onUpload, user: userEvent.setup(), view };
}
const check = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Check for changes' }));
const group = (c: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('summary')].find((x) => x.textContent!.startsWith(c))!;
const text = () => document.body.textContent ?? '';

describe('without a game', () => {
  it('says no game is open and offers no check, only the upload dialog that says the same', async () => {
    const host = new MockGmppHost().reply('gmpp.session.current', { session: null });
    const { user } = setup(host);
    await screen.findByText(/No game is open in your world view/);
    expect(screen.queryByRole('button', { name: 'Check for changes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Game: none' })).toBeTruthy();
    // the game comes up and is the only one open: Look again finds it and the project is bound to it
    host.reply('gmpp.session.current', SESSION);
    await user.click(screen.getByRole('button', { name: 'Look again' }));
    await screen.findByRole('button', { name: 'Check for changes' });
    expect(screen.getByRole('button', { name: 'Game: Space' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Upload to a game/ })).toBeTruthy();
  });

  it('offers nothing of the live kind when the build has no live calls, and does not ask for a session', async () => {
    const host = new MockGmppHost();
    setup(host, { live: false });
    await screen.findByText(/cannot read from a game yet/);
    expect(host.calls.filter((c) => c.method === 'gmpp.session.current')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Check for changes' })).toBeNull();
  });

  it('says why when asking for the session fails', async () => {
    const host = new MockGmppHost().fail('gmpp.session.current', 'permission', 'a package caller may not use the game');
    setup(host);
    await screen.findByText(/Not allowed: a package caller/);
    expect(screen.queryByRole('button', { name: 'Check for changes' })).toBeNull();
  });

  it('refuses a check when the session went away since the panel looked', async () => {
    const host = new MockGmppHost().reply('gmpp.session.current', SESSION);
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    host.reply('gmpp.session.current', { session: null });
    await check(user);
    await screen.findByText(/The game connection this project was bound to has closed/);
    expect(screen.getByRole('button', { name: 'Game: disconnected' })).toBeTruthy();
    expect(host.callsOf('gmpp.standing')).toHaveLength(0);
  });

  it('shows the account facts a host reports and keeps quiet about the ones it does not', async () => {
    const host = new MockGmppHost().reply('gmpp.session.current', { session: { ...SESSION.session, dbref: '#1', canExamine: true, exempt: true } });
    setup(host);
    await screen.findByText(/Account #1, can examine everything, not rate limited/);
  });
});

describe('Check for changes', () => {
  it('is a dry run over the live connection: nothing is applied, writes are verified', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: F.standing, fetch: fetchSummary(['#10']) }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await screen.findByRole('region', { name: 'Changes' });
    const [sent] = host.callsOf('gmpp.standing');
    expect(sent).toMatchObject({ root: 'r', dir: 'proj', verifyWrites: true });
    expect(sent).not.toHaveProperty('apply');
    expect(host.callsOf('gmpp.sync')).toHaveLength(0);
  });

  it('shows the progress in the order the host reports it, and the bar leaves when it is over', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const host = new MockGmppHost().on('gmpp.standing', async (_p, job) => {
      job.progress('connect', 0, 1, 'Space');
      await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
      job.progress('connect', 1, 1, 'Space');
      job.progress('fetch', 1, 2, '#10');
      await gate;
      return { report: F.standing, fetch: fetchSummary(['#10', '#11']) };
    });
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    const bar = await screen.findByRole('status', { name: '' }).catch(() => null);
    void bar;
    await waitFor(() => expect(text()).toContain('#10: fetch 1 of 2'));
    const progress = document.querySelector('progress') as HTMLProgressElement;
    expect(progress.max).toBe(2);
    expect(progress.value).toBe(1);
    // a late event of an earlier phase step does not move the bar back
    await act(async () => host.emit({ id: host.events[0].id, method: 'gmpp.standing', phase: 'fetch', done: 0, total: 2, at: 1 }));
    expect(progress.value).toBe(1);
    await act(async () => host.emit({ id: host.events[0].id, method: 'gmpp.standing', phase: 'fetch', done: 2, total: 2, current: '#11' }));
    await waitFor(() => expect(text()).toContain('#11: fetch 2 of 2'));
    // the check disappears from the page while it runs: no second check can start
    expect((screen.getByRole('button', { name: 'Check for changes' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish());
    await screen.findByRole('region', { name: 'Changes' });
    expect(document.querySelector('progress')).toBeNull();
  });

  it('cancels, and shows the partial result with what was reached', async () => {
    const host = new MockGmppHost().on('gmpp.standing', async (_p, job) => {
      job.progress('fetch', 1, 2, '#10');
      await job.cancelled;
      return { status: 'cancelled', fetch: { ...fetchSummary(['#10']), problems: [{ object: '#11', batch: 1, kind: 'not-fetched', severity: 'error', message: 'never asked: the run was cancelled' }] }, report: standingOf([unit('#10/CONF')], { trackedInNewData: 1 }) };
    });
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await screen.findByText(/#10: fetch 1 of 2/);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText(/Stopped. This is what was reached: 1 of 2 objects./);
    expect(host.callsOf('gmpp.cancel')).toHaveLength(1);
    expect(host.callsOf('gmpp.cancel')[0].id).toBe(host.callsOf('gmpp.standing')[0].id);
    expect(screen.getByText(/could not read #11: never asked/)).toBeTruthy();
    expect(screen.getByRole('article', { name: '#10/CONF, both changed it' })).toBeTruthy();
    expect(document.querySelector('progress')).toBeNull();
  });

  it('says when the connection was lost, and that what was not reached is not shown as deleted', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ status: 'connection-lost', error: 'the connection closed', fetch: fetchSummary(['#10']), report: standingOf([unit('#10/CONF')]) }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    const alert = await screen.findByText(/The connection to the game was lost./);
    expect(alert.textContent).toContain('1 of 2 objects');
    expect(alert.textContent).toContain('not shown as deleted');
  });

  it('says so when the connection was lost before anything was reached', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ status: 'connection-lost', error: 'closed' }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await screen.findByText(/Nothing was reached./);
    expect(screen.queryByRole('article')).toBeNull();
  });

  it.each([
    ['busy', /Another call is using this project/],
    ['no-session', /No game is connected/],
    ['connection-lost', /The connection to the game was lost/],
    ['unsupported', /cannot do that yet/],
    ['read-only', /read only/],
    ['permission', /Not allowed: nope/],
    ['gmpp', /the library said no/],
  ])('shows the error code %s as words', async (code, words) => {
    const host = new MockGmppHost().on('gmpp.standing', () => {
      throw new MockGmppFailure(code, code === 'permission' ? 'nope' : 'the library said no');
    });
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    expect((await screen.findByRole('alert')).textContent).toMatch(words);
    expect(screen.queryByRole('region', { name: 'Changes' })).toBeNull();
    expect(document.querySelector('progress')).toBeNull();
    if (code === 'busy') expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('lists the objects that could not be read, one by one, with the game\'s reason', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({
      report: standingOf([unit('#10/CONF')]),
      fetch: {
        ...fetchSummary(['#10']),
        problems: [
          { object: '#11', batch: 0, kind: 'refused', severity: 'error', message: 'Permission denied.' },
          { object: '#10', batch: 0, kind: 'odd-bytes', severity: 'warning', message: 'a value holds an ESC byte' },
        ],
      },
    }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    const list = await screen.findByRole('alert', { name: 'Objects that could not be read' });
    expect(list.textContent).toBe('could not read #11: Permission denied.');
    expect(text()).toContain('1 notes about what was read');
  });

  it('says nothing changed, honestly, when nothing did', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: standingOf([], { trackedInNewData: 2 }), fetch: fetchSummary(['#10', '#11']) }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await screen.findByText(/Nothing changed: all 0 attributes are as they were./);
  });

  it('says what it got when the game sent nothing for the tracked objects', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ fetch: fetchSummary([]) }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await screen.findByText(/The game sent nothing for the tracked objects./);
  });

  it('has no check to make while no object is tracked', async () => {
    setup(new MockGmppHost(), { config: { objects: [] } });
    await screen.findByText(/No objects are tracked yet/);
    expect((screen.getByRole('button', { name: 'Check for changes' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Track at least one object/)).toBeTruthy();
  });
});

describe('the three-part view', () => {
  const run = async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: F.standing, fetch: fetchSummary(['#10']) }));
    const s = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(s.user);
    await screen.findByRole('region', { name: 'Changes' });
    return s;
  };

  it('puts the counts per class first, then the classes that need a person, then the rest', async () => {
    await run();
    const counts = screen.getByRole('list', { name: 'Counts by kind' });
    expect(within(counts).getByText('both changed it').parentElement?.textContent).toContain('1');
    expect(within(counts).getByText('changed on the game').parentElement?.textContent).toContain('4');
    const body = document.querySelector('.wpg-standing')!;
    const order = [...body.querySelectorAll('ul[aria-label="Counts by kind"], section[aria-label="Needs your attention"], section[aria-label="Safe to take from the game"], section[aria-label="Nothing to decide"]')].map((e) => e.getAttribute('aria-label'));
    expect(order).toEqual(['Counts by kind', 'Needs your attention', 'Safe to take from the game', 'Nothing to decide']);
    const kinds = (label: string) => [...screen.getByRole('region', { name: label }).querySelectorAll('summary')].map((s) => s.getAttribute('title'));
    // grouped by what to do: what needs the person, what is safe to take, what needs nothing
    expect(kinds('Needs your attention')).toEqual(['Both sides changed it differently', 'We changed it and the game deleted it', 'Ours is untouched by the game, but it calls something the game changed', 'The game changed it and we did not']);
    expect(kinds('Safe to take from the game')).toEqual(['The game changed it and we did not']);
    expect(kinds('Nothing to decide')).toEqual(['We changed it and the game did not', 'Both made the same change', 'The game data did not cover this object']);
    // what needs the person and what is safe to take is open, the rest is folded
    expect(screen.getByRole('region', { name: 'Needs your attention' }).querySelectorAll('details[open]')).toHaveLength(4);
    expect(screen.getByRole('region', { name: 'Safe to take from the game' }).querySelectorAll('details[open]')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Nothing to decide' }).querySelectorAll('details[open]')).toHaveLength(0);
    expect(text()).toContain('12 attributes checked: 4 need you, 3 can be taken from the game, 2 of yours are not on the game yet.');
  });

  it('shows per unit what existed, what the game did (changed lines marked) and what we did with its standing', async () => {
    await run();
    const card = screen.getByRole('article', { name: '#10/CONF, both changed it' });
    expect(within(card).getByRole('region', { name: 'As it was' }).textContent).toContain('base conf');
    const diff = within(card).getByRole('region', { name: 'What the game changed' });
    expect(diff.textContent).toContain('What the game changed: changed (+1 -1)');
    expect(diff.querySelector('.wpg-del')!.textContent).toBe('-Removed: base conf'); // the sign is text, and there are words for a reader
    expect(diff.querySelector('.wpg-add')!.textContent).toBe('+Added: remote conf');
    const ours = within(card).getByRole('region', { name: 'Your change' });
    expect(ours.textContent).toContain('Your change: edited');
    expect(ours.textContent).toContain('ours conf');
    expect(ours.textContent).toContain('Where it stands: both changed it');
    expect(ours.textContent).toContain('both sides changed the same place');
    expect(within(card).getByText(/Needs your decision\./)).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'main.mush:3' })).toBeTruthy();
  });

  it('lists the calls "what the remote changed" for a unit whose code calls it', async () => {
    await run();
    const card = screen.getByRole('article', { name: '#10/CALLER, yours calls something the game changed' });
    const ours = within(card).getByRole('region', { name: 'Your change' });
    expect(ours.textContent).toContain('Calls what the remote changed:');
    expect(ours.textContent).toContain('#10/FNX (the game changed it)');
    expect(within(card).getByRole('region', { name: 'What the game changed' }).textContent).toContain('The game did not touch it.');
  });

  it('gives a deletion its own words and the reason the host gives for not writing it', async () => {
    await run();
    const card = screen.getByRole('article', { name: '#10/REMDEL, changed on the game' });
    expect(within(card).getByRole('region', { name: 'What the game changed' }).textContent).toContain('What the game changed: deleted');
    expect(card.textContent).toContain('Needs your decision.');
    expect(card.textContent).toContain('sync does not write a deletion into the recipes');
  });

  it('opens the unit\'s file at its line, in the project folder', async () => {
    const { user, onOpen } = await run();
    await user.click(within(screen.getByRole('article', { name: '#10/CONF, both changed it' })).getByRole('button', { name: 'main.mush:3' }));
    expect(onOpen).toHaveBeenCalledWith('proj/main.mush', 3);
  });

  it('says keep-ours for what only we changed', async () => {
    const { user } = await run();
    await user.click(group('yours, not on the game yet'));
    const card = screen.getByRole('article', { name: '#10/STILL, yours, not on the game yet' });
    expect(within(card).getByText('Keeping ours: the game did not change it.')).toBeTruthy();
  });

  it('shows a clean merge as read-only text, never applied by itself', async () => {
    const merge = { ...unit('#10/CONF'), id: '#10/MERGE', attr: 'MERGE', standing: 'merges-cleanly', merged: 'merged value', reasons: ['a verified merge exists'] };
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: standingOf([merge]), fetch: fetchSummary(['#10']) }));
    const { user } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    const card = await screen.findByRole('article', { name: '#10/MERGE, both changed it, merges cleanly' });
    expect(within(card).getByLabelText('Merged value of #10/MERGE').textContent).toBe('merged value');
    expect(within(card).queryByRole('button', { name: /Apply/ })).toBeNull();
  });
});

describe('applying what the game changed', () => {
  async function runWith(sync: () => unknown) {
    const host = new MockGmppHost()
      .on('gmpp.standing', () => ({ report: F.standing, fetch: fetchSummary(['#10']) }))
      .on('gmpp.sync', sync);
    const s = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(s.user);
    await screen.findByRole('region', { name: 'Changes' });
    return s;
  }

  it('previews first: nothing is written until Apply is clicked, and the box lists every unit it will write', async () => {
    const { user, host } = await runWith(() => ({ applied: true, report: { ...F.sync, apply: { files: ['main.mush'], patched: 3, added: 0, verified: true } } }));
    const card = screen.getByRole('article', { name: '#10/REMOTE, changed on the game' });
    expect(within(card).queryByLabelText("The game's value of #10/REMOTE")).toBeNull();
    await user.click(within(card).getByRole('button', { name: "Preview the game's value" }));
    expect(within(card).getByLabelText("The game's value of #10/REMOTE").textContent).toBe('remote changed\nsecond line');
    await user.click(within(card).getByRole('button', { name: 'Apply... (3 changes together)' }));
    const box = await screen.findByRole('dialog', { name: "Apply the game's changes" });
    expect(within(box).getByRole('list', { name: 'Units to apply' }).querySelectorAll('li')).toHaveLength(3);
    expect(host.callsOf('gmpp.sync')).toHaveLength(0);
    await user.click(within(box).getByRole('button', { name: 'Apply 3 changes' }));
    await within(box).findByText(/Written: 3 changed, 0 added, checked by compiling again./);
    const [sent] = host.callsOf('gmpp.sync');
    expect(sent).toMatchObject({ root: 'r', dir: 'proj', apply: true, adoptAdded: false });
  });

  it('offers to take the attributes the game added, off unless asked', async () => {
    const { user, host } = await runWith(() => ({ applied: true, report: { ...F.sync, apply: { patched: 2, added: 1, verified: true } } }));
    await user.click(within(screen.getByRole('article', { name: '#10/REMOTE, changed on the game' })).getByRole('button', { name: "Preview the game's value" }));
    await user.click(screen.getByRole('button', { name: /^Apply\.\.\./ }));
    const box = await screen.findByRole('dialog');
    const adopt = within(box).getByRole('checkbox', { name: /Also take the 1 attributes the game added/ }) as HTMLInputElement;
    expect(adopt.checked).toBe(false);
    await user.click(adopt);
    await user.click(within(box).getByRole('button', { name: 'Apply 3 changes' }));
    await within(box).findByText(/Written/);
    expect(host.callsOf('gmpp.sync')[0].adoptAdded).toBe(true);
  });

  it('says what was refused and that a failed write put every file back, then checks again', async () => {
    const { user, host } = await runWith(() => ({
      applied: false,
      status: 'done',
      report: { ...F.sync, apply: { patched: 0, added: 0, verified: false, error: 'does not compile', rolledBack: true }, items: [{ id: '#10/FNX', dbref: 10, attr: 'FNX', status: 'game-changed', action: 'refused', refusedCode: 'comments', refusedWhy: 'a comment inside the changed part' }] },
    }));
    await user.click(within(screen.getByRole('article', { name: '#10/REMOTE, changed on the game' })).getByRole('button', { name: "Preview the game's value" }));
    await user.click(screen.getByRole('button', { name: /^Apply\.\.\./ }));
    const box = await screen.findByRole('dialog');
    await user.click(within(box).getByRole('button', { name: 'Apply 3 changes' }));
    await within(box).findByText(/Nothing written/);
    expect(box.textContent).toContain('every file was put back as it was');
    expect(box.textContent).toContain('#10/FNX: a comment inside the changed part');
    await user.click(within(box).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(host.callsOf('gmpp.standing')).toHaveLength(2));
  });

  it('shows a refused write as an error with its words, and keeps the box open', async () => {
    const { user } = await runWith(() => {
      throw new MockGmppFailure('busy', 'the store is in use');
    });
    await user.click(within(screen.getByRole('article', { name: '#10/REMOTE, changed on the game' })).getByRole('button', { name: "Preview the game's value" }));
    await user.click(screen.getByRole('button', { name: /^Apply\.\.\./ }));
    const box = await screen.findByRole('dialog');
    await user.click(within(box).getByRole('button', { name: 'Apply 3 changes' }));
    await within(box).findByText(/Another call is using this project/);
    expect(within(box).getByRole('button', { name: 'Apply 3 changes' })).toBeTruthy();
  });

  it('is closed by Escape when idle', async () => {
    const { user } = await runWith(() => ({}));
    await user.click(within(screen.getByRole('article', { name: '#10/REMOTE, changed on the game' })).getByRole('button', { name: "Preview the game's value" }));
    await user.click(screen.getByRole('button', { name: /^Apply\.\.\./ }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers no Apply when the folder is read only', async () => {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: F.standing, fetch: fetchSummary(['#10']) }));
    const { user } = setup(host, { readOnly: true });
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await waitFor(() => expect(group('changed on the game')).toBeTruthy());
    await user.click(within(screen.getByRole('article', { name: '#10/REMOTE, changed on the game' })).getByRole('button', { name: "Preview the game's value" }));
    expect((screen.getByRole('button', { name: /^Apply\.\.\./ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Upload to a game/ })).toBeNull();
  });
});

describe('a refusal because the file is protected', () => {
  async function runProtected() {
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: standingOf([protectedUnit()]), fetch: fetchSummary(['#10']) }));
    const s = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(s.user);
    await waitFor(() => expect(group('changed on the game')).toBeTruthy());
    return s;
  }

  it('shows the game\'s value and offers to copy it into changes/', async () => {
    await runProtected();
    const card = await screen.findByRole('article', { name: '#10/PROT, changed on the game' });
    expect(card.textContent).toContain('protected');
    expect(within(card).getByRole('button', { name: "Copy the game's value into changes/..." })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: /^Apply/ })).toBeNull();
  });

  it('makes the file under changes/ with the game\'s value, through the backend, and opens it', async () => {
    const { user, backend, onOpen, onFilesChanged } = await runProtected();
    await user.click(await screen.findByRole('button', { name: "Copy the game's value into changes/..." }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('proj/changes/10-PROT.mush'));
    expect(new TextDecoder().decode(await backend.read('proj/changes/10-PROT.mush'))).toBe('&PROT #10=game value\n  second line\n');
    expect(onFilesChanged).toHaveBeenCalled();
    expect(screen.getByText(/Made proj\/changes\/10-PROT.mush with the game's value of #10\/PROT/)).toBeTruthy();
  });

  it('never writes over a file that is there: it opens it', async () => {
    const { user, backend, onOpen } = await runProtected();
    await backend.mkdir('proj/changes');
    await backend.write('proj/changes/10-PROT.mush', new TextEncoder().encode('mine\n'));
    await user.click(await screen.findByRole('button', { name: "Copy the game's value into changes/..." }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('proj/changes/10-PROT.mush'));
    expect(new TextDecoder().decode(await backend.read('proj/changes/10-PROT.mush'))).toBe('mine\n');
    expect(screen.getByText(/is already there. It was opened, not changed./)).toBeTruthy();
  });

  it('has nothing to copy for a deletion', async () => {
    const del = { ...protectedUnit(), remote: undefined, remoteChange: 'deleted' };
    const host = new MockGmppHost().on('gmpp.standing', () => ({ report: standingOf([del]), fetch: fetchSummary(['#10']) }));
    const { user, backend } = setup(host);
    await screen.findByRole('button', { name: 'Check for changes' });
    await check(user);
    await waitFor(() => expect(group('changed on the game')).toBeTruthy());
    await user.click(await screen.findByRole('button', { name: "Copy the game's value into changes/..." }));
    await screen.findByText(/The game has no value for #10\/PROT to copy/);
    expect(await backend.stat('proj/changes')).toBeNull();
  });
});

describe('the tracked objects', () => {
  it('lists them in the game\'s order, adds the objects typed, and asks the host to track them', async () => {
    const host = new MockGmppHost().on('gmpp.add', () => ({}));
    const { user, onFilesChanged } = setup(host, { config: { objects: ['#20', '#3', '#10'] } });
    const list = await screen.findByRole('list', { name: '' }).catch(() => document.querySelector('.wpg-objects')!);
    expect([...list.querySelectorAll('li > span')].map((s) => s.textContent)).toEqual(['#3', '#10', '#20']);
    await user.type(screen.getByLabelText('Objects to track'), '5, #7 #5');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(host.callsOf('gmpp.add')).toEqual([{ root: 'r', dir: 'proj', objects: ['#5', '#7'] }]));
    expect(onFilesChanged).toHaveBeenCalled();
  });

  it('refuses what is not an object number, and says so', async () => {
    const { user, host } = setup();
    await user.type(await screen.findByLabelText('Objects to track'), '#5 north');
    expect(screen.getByRole('alert').textContent).toBe('Not an object number: north');
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true);
    expect(host.callsOf('gmpp.add')).toHaveLength(0);
  });

  it('asks before it stops tracking an object', async () => {
    const host = new MockGmppHost().on('gmpp.remove', () => ({}));
    const { user } = setup(host);
    await user.click(await screen.findByRole('button', { name: 'Stop tracking #11' }));
    expect(host.callsOf('gmpp.remove')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    await user.click(screen.getByRole('button', { name: 'Stop tracking #11' }));
    await user.click(screen.getByRole('button', { name: 'Remove #11' }));
    await waitFor(() => expect(host.callsOf('gmpp.remove')).toEqual([{ root: 'r', dir: 'proj', objects: ['#11'] }]));
  });

  it('says plainly when this build cannot change the list yet', async () => {
    const { user } = setup();
    await user.type(await screen.findByLabelText('Objects to track'), '#5');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText(/This build cannot change the tracked list yet/);
  });

  it('cannot be changed in a read only folder', async () => {
    setup(new MockGmppHost(), { readOnly: true });
    await screen.findByText('Tracked objects (2)');
    expect(screen.queryByLabelText('Objects to track')).toBeNull();
    expect(screen.queryByRole('button', { name: /Stop tracking/ })).toBeNull();
  });
});

void clone;

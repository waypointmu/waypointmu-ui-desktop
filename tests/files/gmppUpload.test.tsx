// The Upload dialog, the Start-a-project dialog and the workspace tab registry, over the scripted host.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryBackend } from '@common/files';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetBindings } from '../../src/files/gmpp/binding';
import { InitDialog } from '../../src/files/gmpp/InitDialog';
import { registerWorkspaceTab, workspaceTabs } from '../../src/files/gmpp/GmppWorkspace';
import { GmppEnvProvider } from '../../src/files/gmpp/shared';
import { UploadDialog, summarize } from '../../src/files/gmpp/UploadDialog';
import { MockGmppFailure, MockGmppHost } from '../../src/files/mockGmppHost';
import { F, clone, projectRef } from './gmppFixtures';

afterEach(cleanup);
beforeEach(() => forgetBindings());
// the world is called "tg", so that its game profile (the id a world's name makes) is the fixture's "tg"
const SESSION = { id: 's1', name: 'Space', state: 'open' };
const OPEN = [{ id: 's1', name: 'tg', host: 'tg.example', port: 4201, account: 'TASpace' }];

function upload(host: MockGmppHost, open: Parameters<MockGmppHost['sessions']>[0] = OPEN) {
  if (!host['handlers'].has('gmpp.games.list')) host.reply('gmpp.games.list', { games: F.games });
  if (!host['handlers'].has('gmpp.session.list')) host.sessions(open);
  const bridge = host.bridge();
  const onClose = vi.fn();
  render(
    <GmppEnvProvider value={{ bridge, root: 'r', dir: 'proj' }}>
      <UploadDialog project={projectRef('proj', { config: { game: 'tg' } })} onClose={onClose} />
    </GmppEnvProvider>,
  );
  return { host, onClose, user: userEvent.setup() };
}
/** The open games are listed and the profiles are loaded: Plan upload can be pressed. */
const planReady = async () => {
  await screen.findByRole('radio', { name: 'tg' });
  await waitFor(() => expect((screen.getByRole('button', { name: /Plan upload/ }) as HTMLButtonElement).disabled).toBe(false));
};
const plan = async (user: ReturnType<typeof userEvent.setup>) => {
  await planReady();
  await user.click(screen.getByRole('button', { name: /Plan upload/ }));
  await screen.findByRole('region', { name: 'The plan' });
};
const sched = (over: Record<string, unknown> = {}) => ({ ...clone(F.uploadPlanCreates), schedule: { ...clone(F.uploadPlanCreates.schedule!), ...over } });

describe('the Upload dialog: the plan', () => {
  it('loads the profiles, shows the connection as the account, and sends nothing to plan', async () => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', F.uploadPlanUpload);
    const { user } = upload(host);
    await plan(user);
    expect(screen.getByRole('radio', { name: 'tg' })).toBeTruthy();
    expect((screen.getByLabelText('Game id') as HTMLInputElement).value).toBe('tg');
    expect(host.callsOf('gmpp.upload.plan')[0]).toMatchObject({ root: 'r', dir: 'proj', mincPath: 'created.minc', game: 'tg' });
    expect(host.callsOf('gmpp.upload.run')).toHaveLength(0);
    expect(host.calls.some((c) => c.method === 'gmpp.fetch')).toBe(false);
  });

  it('shows the creates with their names, the command count and the chunks', async () => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', sched());
    const { user } = upload(host);
    await plan(user);
    const t = screen.getByRole('table', { name: 'Objects to create' });
    expect(within(t).getByText('Great Hall')).toBeTruthy();
    expect(within(t).getByText('room')).toBeTruthy();
    expect(t.textContent).toContain('create');
    expect(screen.getByText(/The source creates objects the minc file does not know yet/)).toBeTruthy();
    const host2 = new MockGmppHost().reply('gmpp.upload.plan', F.uploadPlanUpload);
    cleanup();
    const { user: u2 } = upload(host2);
    await plan(u2);
    expect(screen.getByText(/8 commands in 5 captures \(4 chunks of at most 30 commands, 1 run-once blocks, 1 account switches\)/)).toBeTruthy();
    expect(summarize(F.uploadPlanUpload.schedule!)).toMatchObject({ switches: 1, sends: 2, onces: 1, trailers: 1, chunks: 4 });
  });

  it('shows the refused lines and will not offer Run', async () => {
    const bad = { batch: 0, kind: 'long-line', severity: 'error', message: 'main.mush:9: a line of 5000 bytes is over the 4095 the game takes' };
    const host = new MockGmppHost().reply('gmpp.upload.plan', { ...clone(F.uploadPlanUpload), schedule: { ...clone(F.uploadPlanUpload.schedule!), problems: [bad] } });
    const { user } = upload(host);
    await plan(user);
    expect(screen.getByRole('alert', { name: 'Refused lines' }).textContent).toContain('over the 4095');
    expect((screen.getByRole('button', { name: 'Run upload' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so when the build does not compile, and offers no Run', async () => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', { planId: '', compiled: { commands: 0, creates: 0, fatal: true, diagnostics: 'main.mush:3: ERROR: boom' }, schedule: null });
    const { user } = upload(host);
    await plan(user);
    expect(screen.getByLabelText('Compile messages').textContent).toContain('boom');
    expect(screen.getByText(/did not compile/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run upload' })).toBeNull();
  });

  it('shows an error of the plan call', async () => {
    const host = new MockGmppHost().fail('gmpp.upload.plan', 'no-session', 'x');
    const { user } = upload(host);
    await planReady();
    await user.click(screen.getByRole('button', { name: /Plan upload/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/No game is connected/);
  });

  it('asks for the password of a player to create, as plain text, and sends it with the next plan only', async () => {
    const decl = { Name: 'BOT', Type: 'player', ObjName: 'Botty', Owner: '', Needs: null, After: null, File: 'a', Line: 1 };
    const host = new MockGmppHost().reply('gmpp.upload.plan', sched({ decls: [decl], creates: [{ Decl: decl, Action: 'create' }] }));
    const { user } = upload(host);
    await plan(user);
    expect(host.callsOf('gmpp.upload.plan')[0]).not.toHaveProperty('passwords');
    await user.type(screen.getByLabelText('Botty'), 'hunter2');
    await user.click(screen.getByRole('button', { name: 'Plan again' }));
    await waitFor(() => expect(host.callsOf('gmpp.upload.plan')).toHaveLength(2));
    expect(host.callsOf('gmpp.upload.plan')[1].passwords).toEqual({ Botty: 'hunter2' });
    expect(screen.getByText(/gmpp does not store them/)).toBeTruthy();
  });
});

describe('the Upload dialog: the game profile', () => {
  const fresh = [{ id: 's9', name: 'Fresh Game', host: 'fresh.example', port: 4300, account: 'Wiz' }];
  const readyFresh = async () => {
    await screen.findByRole('radio', { name: 'Fresh Game' });
    await waitFor(() => expect((screen.getByRole('button', { name: /Plan upload/ }) as HTMLButtonElement).disabled).toBe(false));
  };

  it('derives the profile of a new world from its name, as a test game, and makes it when the upload runs', async () => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', F.uploadPlanUpload).on('gmpp.upload.run', () => ({ result: { ...clone(F.uploadResult), profileCreated: true, game: 'fresh-game' } }));
    const { user } = upload(host, fresh);
    await readyFresh();
    expect(screen.getByText(/A game profile "fresh-game" is made for Fresh Game when the upload runs, and a build record is kept/)).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'Test game' }) as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole('radio', { name: 'Reference game' }));
    await user.click(screen.getByRole('button', { name: /Plan upload/ }));
    await user.click(await screen.findByRole('button', { name: 'Run upload' }));
    await screen.findByText(/The game profile of fresh-game was created/);
    expect(host.callsOf('gmpp.upload.plan')[0].game).toBe('fresh-game');
    expect(host.callsOf('gmpp.upload.run')[0]).toMatchObject({ game: 'fresh-game', role: 'reference', record: true, session: 's9' });
  });

  it('uses the project\'s profile for the world silently, with its own role', async () => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', F.uploadPlanUpload);
    upload(host);
    await planReady();
    expect(screen.getByText(/The game profile "tg" of this project is used/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('keeps the id, name and minc file under Advanced, and checks a changed id', async () => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', F.uploadPlanUpload);
    const { user } = upload(host, fresh);
    await readyFresh();
    const adv = document.querySelector('details.wpg-adv') as HTMLDetailsElement;
    expect(adv.open).toBe(false);
    expect(within(adv).getByText('Advanced')).toBeTruthy();
    await user.click(within(adv).getByText('Advanced'));
    const id = screen.getByLabelText('Game id');
    await user.clear(id);
    await user.type(id, 'bad id!');
    expect(screen.getByText(/A game id uses letters, digits/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Plan upload/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(id);
    await user.type(id, 'mine');
    await user.type(screen.getByLabelText('Minc file'), 'made.minc');
    await user.click(screen.getByRole('button', { name: /Plan upload/ }));
    await screen.findByRole('region', { name: 'The plan' });
    expect(host.callsOf('gmpp.upload.plan')[0]).toMatchObject({ game: 'mine', mincPath: 'made.minc' });
  });

  it('shows an error loading profiles and still sends to a new profile', async () => {
    const host = new MockGmppHost().fail('gmpp.games.list', 'gmpp', 'the store is damaged');
    upload(host);
    await screen.findByText('the store is damaged');
    expect(screen.getByRole('radio', { name: 'tg' })).toBeTruthy();
  });
});

describe('the Upload dialog: Run', () => {
  const ready = async (run: MockGmppHost['on'] extends (m: string, h: infer H) => unknown ? H : never, verify?: () => unknown) => {
    const host = new MockGmppHost().reply('gmpp.upload.plan', F.uploadPlanUpload).on('gmpp.upload.run', run);
    if (verify) host.on('gmpp.upload.verify', verify);
    const s = upload(host);
    await plan(s.user);
    return s;
  };

  it('needs an explicit click, shows what will be created, shows progress and then the result with the build record', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const { user, host } = await ready(async (_p, job) => {
      job.progress('connect', 1, 1, 'Space');
      job.progress('upload', 2, 5);
      await gate;
      return { result: F.uploadResult };
    });
    expect(host.callsOf('gmpp.upload.run')).toHaveLength(0);
    expect(screen.getByText(/0 objects will be created and 8 commands sent to tg/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Run upload' }));
    await waitFor(() => expect(document.body.textContent).toContain('upload 2 of 5'));
    expect((screen.getByRole('radio', { name: 'tg' }) as HTMLInputElement).disabled).toBe(true);
    await act(async () => finish());
    await screen.findByText(/The upload is done: \d+ commands in \d+ captures./);
    expect(screen.getByRole('table', { name: 'Steps' })).toBeTruthy();
    expect(screen.getByText(/Build record 1 for tg/)).toBeTruthy();
    expect(host.callsOf('gmpp.upload.run')[0]).toMatchObject({ planId: F.uploadPlanUpload.planId, game: 'tg', session: 's1' });
  });

  it('cancels, and Resume sends the partial result back so finished steps are not sent again', async () => {
    const partial = { ...clone(F.uploadResult), done: false, stopped: 'cancelled', steps: [{ seq: 0, kind: 'switch', status: 'done' }, { seq: 1, kind: 'send', status: 'ambiguous', sent: 3 }] };
    let n = 0;
    const { user, host } = await ready(async (_p, job) => {
      if (n++ === 0) {
        job.progress('upload', 1, 5);
        await job.cancelled;
        return { status: 'cancelled', error: 'context canceled', result: partial };
      }
      return { result: F.uploadResult };
    });
    await user.click(screen.getByRole('button', { name: 'Run upload' }));
    await screen.findByText(/upload 1 of 5/);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByText(/Stopped\./);
    expect(screen.getByText('Steps that finished are not sent again.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    await screen.findByText(/The upload is done/);
    expect(host.callsOf('gmpp.upload.run')[1].resume).toMatchObject({ planId: partial.planId, done: false });
  });

  it('asks what to do about a step that may have run, and only Accept sends it again', async () => {
    const stopped = { ...clone(F.uploadResult), done: false, stopped: 'api: a step that may have run is not idempotent: accept it to send it again', steps: [{ seq: 2, kind: 'once', status: 'ambiguous', message: 'the block began in an earlier run' }] };
    let n = 0;
    const { user, host } = await ready(() => (n++ === 0 ? { status: 'error', error: 'api: a step that may have run is not idempotent: accept it to send it again', result: stopped } : { result: F.uploadResult }));
    await user.click(screen.getByRole('button', { name: 'Run upload' }));
    const ask = await screen.findByRole('alertdialog', { name: 'A step may have run already' });
    expect(ask.textContent).toContain('Step 2');
    expect(host.callsOf('gmpp.upload.run')).toHaveLength(1);
    await user.click(within(ask).getByRole('button', { name: 'Accept this step' }));
    await screen.findByText(/The upload is done/);
    expect(host.callsOf('gmpp.upload.run')[1]).toMatchObject({ accept: { '2': true } });
    expect(host.callsOf('gmpp.upload.run')[1].resume).toBeTruthy();
  });

  it('Stop leaves the step alone: no second run', async () => {
    const stopped = { ...clone(F.uploadResult), done: false, steps: [{ seq: 2, kind: 'once', status: 'ambiguous' }] };
    const { user, host } = await ready(() => ({ status: 'error', error: 'accept it to send it again', result: stopped }));
    await user.click(screen.getByRole('button', { name: 'Run upload' }));
    const ask = await screen.findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'Stop' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(host.callsOf('gmpp.upload.run')).toHaveLength(1);
  });

  it('shows a connection lost mid-run with the steps that failed marked', async () => {
    const lost = { ...clone(F.uploadResult), done: false, stopped: 'connection lost', steps: [{ seq: 1, kind: 'send', status: 'error', errors: ['Huh?'] }] };
    await ready(() => ({ status: 'connection-lost', error: 'lost', result: lost }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Run upload' }));
    await screen.findByText(/The connection to the game was lost./);
    expect(screen.getByRole('table', { name: 'Steps' }).textContent).toContain('Huh?');
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  });

  it('says the plan is gone when the host forgot it', async () => {
    await ready(() => {
      throw new MockGmppFailure('not-found', 'no plan "x" (plans are kept in memory: plan again)');
    });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Run upload' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Plan again.');
  });

  it('verifies, and shows equal, transformed and differences', async () => {
    const report = { ...clone(F.verify), ok: false, counts: { equal: 7, transformed: 1, differs: 1 }, transformed: [{ id: '#2/DESC', verdict: 'transformed', class: 'trailing-space', sent: 'a ' }], differences: [{ id: '#3/ML', verdict: 'differs', sent: 'one', live: 'two' }] };
    const { user, host } = await ready(() => ({ result: F.uploadResult }), () => ({ report }));
    await user.click(screen.getByRole('button', { name: 'Run upload' }));
    await user.click(await screen.findByRole('button', { name: 'Verify what the game holds' }));
    await screen.findByText('The game differs from what was sent.');
    expect(screen.getByRole('list', { name: 'Verify counts' }).textContent).toMatch(/as sent 7.*changed by the game itself 1.*different from what was sent 1/);
    expect(screen.getByText(/Changed in a way the game is known to change \(1\)/)).toBeTruthy();
    expect(screen.getByText('The game has').nextElementSibling!.textContent).toBe('two');
    expect(host.callsOf('gmpp.upload.verify')[0]).toMatchObject({ game: 'tg', session: 's1', build: F.uploadResult.build!.id });
  });

  it('says the game holds what was sent when it does', async () => {
    const { user } = await ready(() => ({ result: F.uploadResult }), () => ({ report: F.verify }));
    await user.click(screen.getByRole('button', { name: 'Run upload' }));
    await user.click(await screen.findByRole('button', { name: 'Verify what the game holds' }));
    await screen.findByText('The game holds what was sent.');
  });
});

describe('Start a project from a game', () => {
  function init(host: MockGmppHost, o: { session?: typeof SESSION | null; live?: boolean } = {}) {
    const backend = new MemoryBackend({ 'dumps/g.db': 'x', 'notes.txt': 'n' });
    const onOpenProject = vi.fn();
    const onClose = vi.fn();
    render(<InitDialog bridge={host.bridge()} root="r" dir="" backend={backend} session={o.session === undefined ? SESSION : o.session} live={o.live ?? true} onClose={onClose} onOpenProject={onOpenProject} />);
    return { onOpenProject, onClose, user: userEvent.setup() };
  }
  const objects = (user: ReturnType<typeof userEvent.setup>, t: string) => user.type(screen.getByRole('textbox', { name: /^Objects/ }), t);

  it('reads the named objects from the connection and shows what it made, then opens the project', async () => {
    const host = new MockGmppHost().on('gmpp.init', (_p, job) => {
      job.progress('fetch', 1, 2, '#10');
      return { result: F.init, fetch: { requested: ['#10', '#12'], fetched: ['#10', '#12'], complete: true, problems: [], captures: 1, commands: 2, waitedMs: 0, dumpBytes: 1 } };
    });
    const { user, onOpenProject } = init(host);
    await objects(user, '#10, 12\n#10');
    expect(screen.getByText('2 objects.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await screen.findByRole('region', { name: 'What was made' });
    expect(host.callsOf('gmpp.init')[0]).toMatchObject({ root: 'r', dir: '', fetch: true, objects: ['#10', '#12'] });
    expect(screen.getByRole('status').textContent).toContain(`${F.init.objects.length} objects, ${F.init.attributes} attributes, ${F.init.files.length} files.`);
    expect(screen.getByText('Round trip: PASS')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open the project' }));
    expect(onOpenProject).toHaveBeenCalledWith('');
  });

  it('says FAILED when the round trip did not pass', async () => {
    const host = new MockGmppHost().on('gmpp.init', () => ({ result: { ...clone(F.init), verified: false } }));
    const { user } = init(host);
    await objects(user, '#10');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await screen.findByText('Round trip: FAILED');
  });

  it('reads a dump file of the folder, every object in it when none are named', async () => {
    const host = new MockGmppHost().on('gmpp.init', () => ({ result: F.init }));
    const { user } = init(host);
    await user.click(screen.getByRole('radio', { name: 'A dump file' }));
    expect((screen.getByRole('button', { name: 'Start the project' }) as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Dump file' }), 'dumps/g.db'.includes('/') ? 'notes.txt' : '');
    await user.clear(screen.getByRole('textbox', { name: 'or its path' }));
    await user.type(screen.getByRole('textbox', { name: 'or its path' }), 'dumps/g.db');
    expect(screen.getByText(/every object in the dump is used/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await screen.findByRole('region', { name: 'What was made' });
    const sent = host.callsOf('gmpp.init')[0];
    expect(sent).toMatchObject({ dumpPath: 'dumps/g.db', allInDump: true });
    expect(sent).not.toHaveProperty('fetch');
  });

  it('can only use a dump file without a connection, and says so', async () => {
    init(new MockGmppHost(), { session: null });
    expect((screen.getByRole('radio', { name: /The game I am connected to/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/No game is connected, so the code can only be read from a dump file/)).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'A dump file' }) as HTMLInputElement).checked).toBe(true);
  });

  it('refuses objects that are not numbers', async () => {
    const { user } = init(new MockGmppHost());
    await objects(user, '#10 gate');
    expect(screen.getByRole('alert').textContent).toBe('Not an object number: gate');
    expect((screen.getByRole('button', { name: 'Start the project' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers to replace the files in the way when the folder is not empty, and nothing else', async () => {
    let n = 0;
    const host = new MockGmppHost().on('gmpp.init', () => {
      if (n++ === 0) throw new MockGmppFailure('gmpp', 'init not-empty: the folder is not empty [present: a.mush]');
      return { result: F.init };
    });
    const { user } = init(host);
    await objects(user, '#10');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await screen.findByText(/That folder already has files/);
    await user.click(screen.getByRole('checkbox', { name: /Replace the files that are already there/ }));
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await screen.findByRole('region', { name: 'What was made' });
    expect(host.callsOf('gmpp.init')[1].force).toBe(true);
  });

  it('shows a cancel and the objects that could not be read', async () => {
    const host = new MockGmppHost().on('gmpp.init', async (_p, job) => {
      job.progress('fetch', 1, 2, '#10');
      await job.cancelled;
      return { status: 'cancelled', fetch: { requested: ['#10', '#11'], fetched: [], complete: false, problems: [{ object: '#11', batch: 0, kind: 'refused', severity: 'error', message: 'Permission denied.' }], captures: 0, commands: 0, waitedMs: 0, dumpBytes: 0 } };
    });
    const { user } = init(host);
    await objects(user, '#10 #11');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await screen.findByText(/#10: fetch 1 of 2/);
    await user.click(screen.getAllByRole('button', { name: 'Cancel' }).find((b) => !(b as HTMLButtonElement).disabled)!);
    await screen.findByText(/Stopped. Nothing was written./);
    expect(screen.getByRole('alert', { name: 'Objects that could not be read' }).textContent).toBe('could not read #11: Permission denied.');
  });
});

describe('the tab registry of the project pane', () => {
  it('lists Game and Project files, and takes another tab without any change to them', () => {
    expect(workspaceTabs().map((t) => t.id)).toEqual(['game', 'files']);
    const off = registerWorkspaceTab({ id: 'output', label: 'Output', order: 20, render: () => <p>output</p> });
    expect(workspaceTabs().map((t) => t.label)).toEqual(['Game', 'Output', 'Project files']);
    off();
    expect(workspaceTabs().map((t) => t.id)).toEqual(['game', 'files']);
  });
});

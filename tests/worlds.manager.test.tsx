import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  WorldManager,
  detectedLabel,
  gameTypeName,
  loginWarning,
  validateWorld,
} from '@common/components/dialogs/WorldManager';
import { MockEngine } from '@common/api/mock';
import type { SessionInfo, WorldConfig } from '@common/api/types';
import { useSessions, useUi } from '@common/state/stores';

const w = (id: string, name: string, extra: Partial<WorldConfig> = {}): WorldConfig => ({
  id,
  name,
  host: `${id}.example`,
  port: 4201,
  tls: false,
  tlsVerify: 'strict',
  encoding: 'utf-8',
  via: 'direct',
  login: { template: 'connect {name} {password}', charName: 'Bob', hasPassword: true },
  ...extra,
});

function setup(worlds: WorldConfig[]): { engine: MockEngine; saved: WorldConfig[] } {
  const engine = new MockEngine();
  const store = [...worlds];
  const saved: WorldConfig[] = [];
  engine.saveWorld = async (x: WorldConfig) => {
    const s = { ...x, id: x.id || `new-${store.length}` };
    saved.push(s);
    const i = store.findIndex((y) => y.id === s.id);
    if (i >= 0) store[i] = s;
    else store.push(s);
    return s;
  };
  engine.listWorlds = async () => [...store];
  engine.deleteWorld = async (id: string) => {
    const i = store.findIndex((y) => y.id === id);
    if (i >= 0) store.splice(i, 1);
  };
  useUi.setState({ engine, worlds, squatters: [] });
  useSessions.setState({ sessions: {}, fg: null });
  return { engine, saved };
}

const form = (): ReturnType<typeof within> => within(screen.getByRole('form', { name: 'Edit world' }));

describe('world manager: validation helpers', () => {
  const others = [w('a', 'Typhon Accords')];
  it('checks names, hosts and ports before saving', () => {
    expect(validateWorld(w('', ''), others)).toMatch(/name/);
    expect(validateWorld(w('', 'default'), others)).toMatch(/defaults of every world/);
    expect(validateWorld(w('', 'typhon_accords'), others)).toMatch(/exists already/);
    expect(validateWorld(w('a', 'Typhon Accords'), others)).toBe(''); // itself
    expect(validateWorld(w('', 'X', { host: 'telnet://x.example' }), others)).toBe(''); // an address names its connection
    expect(validateWorld(w('', 'X', { host: 'ftp://x.example' }), others)).toMatch(/starts with telnet:/);
    expect(validateWorld(w('', 'X', { host: 'a b' }), others)).toMatch(/spaces/);
    expect(validateWorld(w('', 'X', { port: 70000 }), others)).toMatch(/1 to 65535/);
    expect(
      validateWorld(w('', 'X', { login: { template: 'x', hasPassword: false, delayMs: -1 } }), others),
    ).toMatch(/login delay/);
  });
  it('warns when the login template needs what the world lacks', () => {
    const nop = w('', 'X', { login: { template: 'connect {name} {password}', hasPassword: false } });
    expect(loginWarning(nop, false)).toMatch(/a character name and a password/);
    expect(loginWarning({ ...nop, login: { ...nop.login!, charName: 'Bob' } }, true)).toBe('');
  });
  it('names game types and what was detected', () => {
    expect(gameTypeName('cobramush')).toBe('CobraMUSH');
    expect(gameTypeName('other')).toBe('Something else');
    const s = { gameType: 'evennia', gameTypeSource: 'mssp', gameTypeConfidence: 0.95 } as SessionInfo;
    expect(detectedLabel(s)).toBe('Detect automatically: Evennia (MSSP, 95%)');
    const chosen = {
      gameType: 'cobramush',
      gameTypeSource: 'world',
      gameTypeDetected: 'pennmush',
    } as SessionInfo;
    expect(detectedLabel(chosen)).toBe('Detect automatically: PennMUSH');
    expect(detectedLabel(undefined)).toBe('Detect automatically');
  });
});

describe('world manager dialog', () => {
  beforeEach(() => useUi.setState({ editWorldId: null }));

  it('saves every per-world setting: game type, protocols, sound, script limits', async () => {
    const { saved } = setup([w('a', 'Typhon')]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    const f = form();
    await userEvent.selectOptions(f.getByLabelText('Game type'), 'cobramush');
    await userEvent.selectOptions(f.getByLabelText('MXP'), 'on');
    await userEvent.selectOptions(f.getByLabelText('Pueblo'), 'off');
    await userEvent.click(f.getByLabelText('Sounds off in this world'));
    await userEvent.clear(f.getByLabelText(/^Login delay/));
    await userEvent.type(f.getByLabelText(/^Login delay/), '500');
    await userEvent.type(f.getByLabelText(/^Notes/), 'the ship game');
    const mem = f.getByLabelText('Memory for world packages');
    await userEvent.type(mem, '128M');
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      gameType: 'cobramush',
      mxp: 'on',
      pueblo: 'off',
      soundMuted: true,
      notes: 'the ship game',
      login: { delayMs: 500 },
      scriptLimits: { script_memory: '128M' },
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Saved Typhon.');
  });

  it('refuses a bad script limit and a duplicate name, with the reason', async () => {
    const { saved } = setup([w('a', 'Typhon'), w('b', 'Nexus')]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Nexus/ }));
    const f = form();
    await userEvent.type(f.getByLabelText('Memory for world packages'), 'lots');
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/is not a size/);
    await userEvent.clear(f.getByLabelText('Memory for world packages'));
    await userEvent.clear(f.getByLabelText('Name'));
    await userEvent.type(f.getByLabelText('Name'), 'typhon');
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('A world named "Typhon" exists already.');
    expect(saved).toHaveLength(0);
  });

  it('shows what was detected for a connected world, and its game type in the list', async () => {
    setup([w('a', 'Typhon')]);
    useSessions.setState({
      sessions: {
        Typhon: {
          id: 'Typhon',
          name: 'Typhon',
          host: 'a.example',
          port: 4201,
          tls: false,
          state: 'connected',
          worldId: 'a',
          gameType: 'cobramush',
          gameTypeName: 'CobraMUSH',
          gameFamily: 'mush',
          gameTypeSource: 'gmcp',
          gameTypeConfidence: 0.9,
        } as SessionInfo,
      },
    });
    render(<WorldManager />);
    const row = screen.getByRole('button', { name: /^connected Typhon/ });
    expect(row).toHaveTextContent('CobraMUSH');
    await userEvent.click(row);
    const sel = form().getByLabelText('Game type') as HTMLSelectElement;
    expect(sel.options[0].textContent).toBe('Detect automatically: CobraMUSH (GMCP, 90%)');
    expect(form().getByRole('button', { name: 'Show' })).toBeInTheDocument();
  });

  it('asks before deleting and before dropping unsaved changes; duplicates without the password', async () => {
    const { saved } = setup([w('a', 'Typhon'), w('b', 'Nexus')]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    await userEvent.type(form().getByLabelText(/^Notes/), 'x');
    await userEvent.click(screen.getByRole('button', { name: /^Nexus/ }));
    const ask = screen.getByRole('alertdialog', { name: 'Discard' });
    expect(ask).toHaveTextContent('Discard your changes to Typhon and open Nexus?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(form().getByLabelText('Name')).toHaveValue('Typhon');
    await userEvent.click(screen.getByRole('button', { name: /^Nexus/ }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }));
    expect(form().getByLabelText('Name')).toHaveValue('Nexus');

    await userEvent.click(form().getByRole('button', { name: 'Duplicate' }));
    expect(form().getByLabelText('Name')).toHaveValue('Copy of Nexus');
    await userEvent.click(form().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ name: 'Copy of Nexus', login: { hasPassword: false } });
    expect(saved[0].id).not.toBe('b');

    await userEvent.click(form().getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Delete Copy of Nexus from your worlds?');
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(form().getByLabelText('Name')).toHaveValue('Copy of Nexus');
  });

  it('shows a pinned certificate and forgets it; the Packages section lists the world’s packages and client-wide extensions', async () => {
    const { engine } = setup([w('a', 'Secure', { tls: true, tlsVerify: 'pin' })]);
    engine.pins.set('a', { fingerprint: 'AB:CD:EF', added: Date.UTC(2026, 11, 1) });
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Secure/ }));
    const p = await screen.findByLabelText('Pinned certificate');
    await waitFor(() => expect(p).toHaveTextContent('AB:CD:EF'));
    await userEvent.click(within(p).getByRole('button', { name: 'Forget pin' }));
    await waitFor(() => expect(engine.pins.has('a')).toBe(false));
    expect(screen.getByLabelText('Pinned certificate')).toHaveTextContent('No certificate accepted yet');
    expect(screen.getByRole('group', { name: 'Packages' })).toBeInTheDocument();
    const pk = await screen.findByTestId('wm-packages');
    await waitFor(() => expect(pk).toHaveTextContent('No packages in this world.'));
    expect(pk).toHaveTextContent('demo-ext');
    expect(within(pk).getByRole('button', { name: 'Add a package…' })).toBeInTheDocument();
  });
});

describe('world manager: /addworld and the world file', () => {
  beforeEach(() => useUi.setState({ editWorldId: null, worldsAdd: false, dialog: null }));

  it('/addworld with no arguments opens the manager on a new world (asking first about unsaved changes)', async () => {
    setup([w('a', 'Typhon')]);
    useUi.getState().openAddWorld();
    expect(useUi.getState().dialog).toBe('worlds');
    render(<WorldManager />);
    expect(form().getByLabelText('Name')).toHaveValue('');
    expect(form().queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(useUi.getState().worldsAdd).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    await userEvent.type(form().getByLabelText(/^Notes/), 'x');
    act(() => useUi.getState().openAddWorld());
    const ask = await screen.findByRole('alertdialog', { name: 'Discard' });
    expect(ask).toHaveTextContent('Discard your changes to Typhon and add a new world?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Discard' }));
    expect(form().getByLabelText('Name')).toHaveValue('');
  });

  it('offers no "Save to" when the world file is the world list itself', async () => {
    const { engine } = setup([w('a', 'Typhon')]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    await userEvent.click(form().getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved Typhon.');
    expect(form().queryByLabelText(/^Save to/)).toBeNull();
    expect(engine.worldFileSaves).toHaveLength(0);
  });

  it('"Save to <world file>" writes the world there too, naming its old name after a rename', async () => {
    const { engine } = setup([w('a', 'Typhon')]);
    engine.worldFileInfo = { path: '/home/me/tiny.world', name: 'tiny.world', shared: false };
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    const box = await form().findByLabelText('Save to tiny.world');
    expect(box).toBeChecked();
    await userEvent.clear(form().getByLabelText('Name'));
    await userEvent.type(form().getByLabelText('Name'), 'Typhon II');
    await userEvent.click(form().getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Saved Typhon II and saved it to /home/me/tiny.world.',
    );
    expect(engine.worldFileSaves).toEqual([{ worldId: 'a', oldName: 'Typhon' }]);

    // unticked: only the world list
    await userEvent.click(form().getByLabelText('Save to tiny.world'));
    await userEvent.type(form().getByLabelText(/^Notes/), 'x');
    await userEvent.click(form().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved Typhon II.'));
    expect(engine.worldFileSaves).toHaveLength(1);
  });

  it('says when the world file could not be written', async () => {
    const { engine } = setup([w('a', 'Typhon')]);
    engine.worldFileInfo = { path: '/home/me/tiny.world', name: 'tiny.world', shared: false };
    engine.saveWorldToWorldFile = async () => {
      throw new Error('permission denied');
    };
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    await form().findByLabelText('Save to tiny.world');
    await userEvent.click(form().getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Saved Typhon, but not to tiny.world: permission denied',
    );
  });
});

describe('world manager: the TinyFugue world type', () => {
  beforeEach(() => useUi.setState({ editWorldId: null }));

  it('is a choice of the types tf-lib knows, with what the chosen one does; Other… takes one of your own', async () => {
    const { saved } = setup([w('a', 'Typhon', { type: 'tiny' })]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    const f = form();
    const type = await f.findByLabelText('Type');
    expect((type as HTMLSelectElement).value).toBe('tiny');
    expect(f.getByText(/connect <name> <password>/)).toBeInTheDocument();
    await userEvent.selectOptions(type, 'lp');
    expect(f.getByText(/separate lines/)).toBeInTheDocument();
    await userEvent.selectOptions(type, 'Other…');
    await userEvent.type(f.getByLabelText('Other type'), 'tiny.mine');
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].type).toBe('tiny.mine');
  });

  it("a new world's type follows its game type until one is chosen", async () => {
    setup([]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /Add world/ }));
    const f = form();
    const type = (await f.findByLabelText('Type')) as HTMLSelectElement;
    await userEvent.selectOptions(f.getByLabelText('Game type'), 'pennmush');
    expect(type.value).toBe('tiny.mush');
    await userEvent.selectOptions(f.getByLabelText('Game type'), 'circlemud');
    expect(type.value).toBe('diku');
    await userEvent.selectOptions(type, 'telnet');
    await userEvent.selectOptions(f.getByLabelText('Game type'), 'pennmush');
    expect(type.value).toBe('telnet');
  });
});

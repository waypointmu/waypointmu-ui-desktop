import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { groupRelayWorlds, validateRelayWorld } from '@common/components/dialogs/RelayGroups';
import { stubLayout } from './helpers';

// The World manager's relay groups (waypointmu docs/design/27): one tree of Local groups and one group per
// paired relay, showing that relay's worlds and groups live; the relay group's editor holds its settings and
// pairing; an admin device edits the relay's worlds, others only connect; local groups may hold shortcuts.
let engine: MockEngine;
beforeEach(() => {
  stubLayout();
  resetStores();
  clearHistories();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
});

async function worlds(): Promise<HTMLElement> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(useUi.getState().squatters.length).toBeGreaterThan(0));
  act(() => useUi.getState().openDialog('worlds'));
  const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
  await within(dlg).findByRole('button', { name: /Typhon/ });
  return dlg;
}

const tree = (dlg: HTMLElement): HTMLElement => within(dlg).getByRole('navigation', { name: 'World list' });

describe('one tree: Local groups and relay groups', () => {
  it("shows this computer's groups under Local and each relay's worlds in its own groups", async () => {
    const dlg = await worlds();
    const nav = tree(dlg);
    expect(within(nav).getByRole('heading', { name: 'Local' })).toBeInTheDocument();
    const relay = within(nav).getByRole('group', { name: 'Relay Home server' });
    const trek = within(relay).getByRole('region', { name: 'Star Trek on Home server' });
    expect(within(trek).getByRole('button', { name: /Typhon/ })).toHaveTextContent(
      'startrekkin.net:1701',
    );
    const rest = within(relay).getByRole('region', { name: 'Ungrouped on Home server' });
    expect(within(rest).getByRole('button', { name: /dune/ })).toBeInTheDocument();
    // the local worlds are not in the relay's group, nor the relay's in a local one
    expect(within(relay).queryByRole('button', { name: /Hogwarts/ })).toBeNull();
    expect(within(nav).getByRole('region', { name: 'Fantasy' })).not.toHaveTextContent('Typhon Accords');
  });

  it("follows the relay's changes live: a world renamed there is renamed here", async () => {
    const dlg = await worlds();
    const b = engine.relayBooks.get('sq-home')!;
    act(() => {
      b.worlds.find((w) => w.name === 'dune')!.name = 'arrakis';
      b.rev++;
      engine.relayChanged('sq-home');
    });
    const relay = within(tree(dlg)).getByRole('group', { name: 'Relay Home server' });
    await within(relay).findByRole('button', { name: /arrakis/ });
    expect(within(relay).queryByRole('button', { name: /^dune/ })).toBeNull();
  });

  it('"New group..." asks Local or Relay', async () => {
    const dlg = await worlds();
    await userEvent.click(within(dlg).getByRole('button', { name: '+ New group...' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Local' }));
    await userEvent.type(within(dlg).getByLabelText('New group name'), 'Testing{Enter}');
    expect(within(tree(dlg)).getByRole('region', { name: 'Testing' })).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole('button', { name: '+ New group...' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Relay' }));
    expect(within(dlg).getByRole('group', { name: 'Pair a relay' })).toBeInTheDocument();
  });
});

describe("a relay group's editor", () => {
  it('opens from the Relays menu item, with the role, the default and the pairing', async () => {
    await worlds();
    act(() => useUi.getState().openDialog(null));
    act(() => useUi.getState().openRelays());
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    const ed = await within(dlg).findByRole('group', { name: 'Home server settings' });
    expect(ed).toHaveTextContent("paired as the relay's admin");
    const def = within(ed).getByLabelText('Open new worlds on Home server');
    expect(def).not.toBeChecked();
    await userEvent.click(def);
    await userEvent.click(within(ed).getByRole('button', { name: 'Apply settings' }));
    await waitFor(async () => expect((await engine.connectSettings()).via).toBe('sq-home'));
    await userEvent.click(within(ed).getByRole('button', { name: 'Pair again...' }));
    const again = within(dlg).getByRole('group', { name: 'Pair Home server again' });
    expect(within(again).getByLabelText('Host')).toHaveValue('squat.example.com');
    expect(within(again).queryByLabelText('Type')).toBeNull();
    await userEvent.type(within(again).getByLabelText(/^Pair code/), 'BBBB-2222');
    await userEvent.clear(within(again).getByLabelText('Name'));
    await userEvent.type(within(again).getByLabelText('Name'), 'Nexus');
    await userEvent.click(within(again).getByRole('button', { name: 'Pair' }));
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Trust and pair' }));
    await waitFor(async () => {
      const qs = await engine.listSquatters();
      expect(qs.map((q) => `${q.id}=${q.name}`)).toEqual(['sq-home=Nexus']); // the same relay, renamed
    });
  });

  it("keeps the shared relay settings that were Preferences' Relays page", async () => {
    await worlds();
    act(() => useUi.getState().openRelays('sq-home'));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    const box = await within(dlg).findByRole('checkbox', { name: 'Reconnect to relays automatically' });
    expect(box).toBeChecked();
    await userEvent.click(box);
    // a change waits for Apply settings; it is saved only then
    expect(useSettings.getState().settings.autoReconnectSquatters).toBe(true);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Apply settings' }));
    expect(useSettings.getState().settings.autoReconnectSquatters).toBe(false);
  });
});

describe("a relay's world", () => {
  it('an admin edits it on the relay: a rename there first, then the rest', async () => {
    const dlg = await worlds();
    await userEvent.click(within(tree(dlg)).getByRole('button', { name: /Typhon/ }));
    const ed = within(dlg).getByRole('form', { name: 'Edit relay world' });
    expect(within(ed).getByLabelText('Host')).toHaveValue('startrekkin.net');
    expect(
      within(ed)
        .getByLabelText(/^Password/)
        .closest('label'),
    ).toHaveTextContent('A password is stored on the relay');
    await userEvent.clear(within(ed).getByLabelText('Name'));
    await userEvent.type(within(ed).getByLabelText('Name'), 'trek');
    await userEvent.clear(within(ed).getByLabelText('Group'));
    await userEvent.type(within(ed).getByLabelText('Group'), 'Trek');
    await userEvent.click(within(ed).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(within(dlg).getByRole('status')).toHaveTextContent('Saved trek on Home server.'),
    );
    const b = engine.relayBooks.get('sq-home')!;
    expect(b.worlds.map((w) => `${w.name}/${w.group ?? ''}`)).toEqual(['dune/', 'trek/Trek']);
    const relay = within(tree(dlg)).getByRole('group', { name: 'Relay Home server' });
    await within(relay).findByRole('region', { name: 'Trek on Home server' });
  });

  it("is read-only (connect only) when this device is not the relay's admin", async () => {
    const dlg = await worlds();
    act(() => {
      engine.relayBooks.get('sq-home')!.role = 'operator';
      engine.relayChanged('sq-home');
    });
    await userEvent.click(within(tree(dlg)).getByRole('button', { name: /dune/ }));
    const ed = within(dlg).getByRole('form', { name: 'Edit relay world' });
    await waitFor(() => expect(within(ed).getByTestId('relay-readonly')).toBeInTheDocument());
    expect(within(ed).getByLabelText('Host')).toBeDisabled();
    expect(within(ed).queryByRole('button', { name: 'Save' })).toBeNull();
    expect(within(ed).queryByRole('button', { name: 'Delete' })).toBeNull();
    await userEvent.click(within(ed).getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Worlds' })).toBeNull());
    const s = useSessions.getState().sessions[useSessions.getState().fg ?? ''];
    expect(s?.name).toBe('dune');
    expect(s?.via).toBe('sq-home');
  });

  it('opening a world the relay holds connected shows its tab instead of connecting again', async () => {
    await worlds();
    const first = await engine.openRelayWorld('sq-home', 'dune');
    const again = await engine.openRelayWorld('sq-home', 'dune');
    expect(again.id).toBe(first.id);
  });

  it('a local group can hold a shortcut to it, which follows its rename', async () => {
    const dlg = await worlds();
    await userEvent.click(within(tree(dlg)).getByRole('button', { name: /Typhon/ }));
    const ed = within(dlg).getByRole('form', { name: 'Edit relay world' });
    await userEvent.selectOptions(within(ed).getByLabelText('Shortcut group'), 'Sci-Fi');
    await userEvent.click(within(ed).getByRole('button', { name: 'Add a shortcut' }));
    const scifi = within(tree(dlg)).getByRole('region', { name: 'Sci-Fi' });
    await within(scifi).findByText(/Typhon Accords @Home server/);
    const sc = (await engine.listWorlds()).find((w) => w.relayWorld === 'Typhon Accords');
    expect(sc?.via).toBe('sq-home');
    // connecting the shortcut opens the relay's world
    const info = await engine.connect({ worldId: sc!.id });
    expect(info.via).toBe('sq-home');
    expect(info.name).toBe('Typhon Accords');
  });
});

describe('helpers', () => {
  it('groups a relay book and checks a relay world', () => {
    const b = {
      relay: 'r',
      worlds: [
        { name: 'a', host: 'h', port: '1', passSet: false, group: 'G' },
        { name: 'b', host: 'h', port: '1', passSet: false },
        { name: '(unnamed1)', host: 'h', port: '1', passSet: false, temp: true },
      ],
      groups: ['G', 'Empty'],
      rev: 1,
    };
    expect(groupRelayWorlds(b, '').map(([g, ws]) => `${g}:${ws.map((w) => w.name).join(',')}`)).toEqual([
      'Empty:',
      'G:a',
      'Ungrouped:b',
    ]);
    expect(groupRelayWorlds(b, 'b').map(([g]) => g)).toEqual(['Ungrouped']);
    const w = { name: 'x', host: 'h', port: '23', passSet: false };
    expect(validateRelayWorld(w, b.worlds, '')).toBe('');
    expect(validateRelayWorld({ ...w, name: 'a' }, b.worlds, '')).toMatch(/exists/);
    expect(validateRelayWorld({ ...w, name: 'a' }, b.worlds, 'a')).toBe('');
    expect(validateRelayWorld({ ...w, name: 'two words' }, b.worlds, '')).toMatch(/no spaces/);
    expect(validateRelayWorld({ ...w, port: '70000' }, b.worlds, '')).toMatch(/port/);
    expect(validateRelayWorld({ ...w, port: 'telnet' }, b.worlds, '')).toBe('');
  });
});

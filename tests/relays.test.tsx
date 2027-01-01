import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import type { ConnectTarget, SessionInfo } from '@common/api/types';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { EndedBanner } from '@common/components/tabs/EndedBanner';
import { EndedNote } from '@common/components/tabs/EndedNote';
import { tabTitle } from '@common/components/tabs/TabBar';
import { devtoolsCommand } from '@common/devtools/winnav';
import { useDevTools } from '@common/devtools/store';
import { stubLayout } from './helpers';

// Relays (waypointmu docs/design/05-forwarding.md, "Relays"): Quick connect opens a world where the relay groups
// say new worlds open, a relay's ended world reconnects there (or the strip says the relay is too old), the tab says where
// a world lives, and /devtools typed in a world opens and closes the docked panel.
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

async function boot(): Promise<MockEngine> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(useUi.getState().squatters.length).toBeGreaterThan(0));
  return engine;
}

describe('Quick connect on a relay', () => {
  it('opens on this computer unless a relay group says new worlds open there', async () => {
    const e = await boot();
    const asked: ConnectTarget[] = [];
    const real = e.connect.bind(e);
    e.connect = async (t: ConnectTarget) => {
      asked.push(t);
      return real(t);
    };
    act(() => useUi.getState().openDialog('quick'));
    let dlg = await screen.findByRole('dialog', { name: 'Quick connect' });
    expect(within(dlg).queryByLabelText('Connect on')).toBeNull(); // relays are not configured here any more
    expect(within(dlg).getByTestId('quick-where')).toHaveTextContent('Opens on this computer.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));

    await e.setConnectVia('sq-home'); // the Home server group's "Open new worlds on Home server"
    act(() => useUi.getState().openDialog('quick'));
    dlg = await screen.findByRole('dialog', { name: 'Quick connect' });
    await waitFor(() => expect(within(dlg).getByTestId('quick-where')).toHaveTextContent('Opens on Home server.'));
    expect(within(dlg).queryByLabelText('Character (optional)')).toBeNull(); // the relay logs in, if at all
    await userEvent.type(within(dlg).getByLabelText('Host'), 'mud.example');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(asked).toEqual([{ host: 'mud.example', port: 4201, tls: false, via: 'sq-home' }]);
    const id = useSessions.getState().fg ?? '';
    const s = useSessions.getState().sessions[id];
    expect(s?.name).toBe('mud.example:4201 @Home server');
    expect(s?.via).toBe('sq-home');
  });

  it('sends you to the relay group to change where it opens', async () => {
    const e = await boot();
    await e.setConnectVia('sq-home');
    act(() => useUi.getState().openDialog('quick'));
    const dlg = await screen.findByRole('dialog', { name: 'Quick connect' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Change in the World manager' }));
    const wm = await screen.findByRole('dialog', { name: 'Worlds' });
    const box = await within(wm).findByLabelText('Open new worlds on Home server');
    await waitFor(() => expect(box).toBeChecked());
    await userEvent.click(box);
    await userEvent.click(within(wm).getByRole('button', { name: 'Apply settings' }));
    await waitFor(async () => expect((await e.connectSettings()).via).toBe(''));
  });

  it('says nothing about relays when none is paired', async () => {
    const e = await boot();
    await e.removeSquatter('sq-home');
    act(() => useUi.getState().setSquatters([]));
    act(() => useUi.getState().openDialog('quick'));
    const dlg = await screen.findByRole('dialog', { name: 'Quick connect' });
    expect(within(dlg).queryByTestId('quick-where')).toBeNull();
  });
});

const relayWorld: SessionInfo = {
  id: '@sq-home/g1',
  name: 'localhost:4101 @Home server',
  host: 'localhost',
  port: 4101,
  tls: false,
  state: 'ended',
  startedAt: 0,
  firstSeq: 0,
  lastSeq: 0,
  unread: 0,
  attached: 1,
  remoteEcho: false,
  via: 'sq-home',
  viaName: 'Home server',
  link: 'attached',
  endedAt: 1,
  endReason: 'connect_failed',
} as SessionInfo;

describe('a relay world that ended', () => {
  it('says in the strip when the relay is too old to reconnect it', async () => {
    const e = await boot();
    e.reconnect = async () => {
      throw new Error(
        'Home server runs a wpmu too old to reconnect a world from this window: update wpmu there',
      );
    };
    render(<EndedBanner session={relayWorld} />);
    await userEvent.click(screen.getAllByRole('button', { name: 'Reconnect' }).at(-1)!);
    expect((await screen.findByTestId('reconnect-error')).textContent).toContain('too old to reconnect');
  });

  it('asks the engine to reconnect it and closes the old tab', async () => {
    const e = await boot();
    const asked: string[] = [];
    e.reconnect = async (id: string) => {
      asked.push(id);
      return { ...relayWorld, id: '@sq-home/g2', state: 'connecting' } as SessionInfo;
    };
    render(<EndedBanner session={relayWorld} />);
    await userEvent.click(screen.getAllByRole('button', { name: 'Reconnect' }).at(-1)!);
    await waitFor(() => expect(asked).toEqual(['@sq-home/g1']));
    expect(screen.queryByTestId('reconnect-error')).toBeNull();
  });
});

describe('closing and reconnecting ended relay worlds', () => {
  it('offers this computer for a loopback address, and connects directly', async () => {
    const e = await boot();
    const asked: unknown[] = [];
    e.connect = async (t) => {
      asked.push(t);
      return { ...relayWorld, id: 'local-1', via: '', state: 'connecting' } as SessionInfo;
    };
    render(<EndedBanner session={relayWorld} />);
    await userEvent.click(screen.getByRole('button', { name: 'Connect from this computer' }));
    await waitFor(() => expect(asked).toEqual([{ host: 'localhost', port: 4101, tls: false, via: 'direct' }]));
  });

  it('offers it for no other address', async () => {
    await boot();
    render(<EndedBanner session={{ ...relayWorld, host: 'game.example.org' }} />);
    expect(screen.queryByRole('button', { name: 'Connect from this computer' })).toBeNull();
  });

  it('says why an empty pane is empty', async () => {
    await boot();
    render(<EndedNote session={{ ...relayWorld, endDetail: 'Connection refused' }} />);
    const note = screen.getByTestId('ended-note').textContent;
    expect(note).toContain('was never made');
    expect(note).toContain('Connection refused');
    expect(note).toContain("Home server's own computer");
  });

  it('Close all ended leaves live worlds alone', async () => {
    const e = await boot();
    const closed: string[] = [];
    const real = e.dismiss.bind(e);
    e.dismiss = async (id: string) => {
      closed.push(id);
      await real(id).catch(() => undefined);
    };
    act(() => {
      useSessions.getState().upsert(relayWorld);
      useSessions.getState().upsert({ ...relayWorld, id: '@sq-home/g2' });
      useSessions.getState().upsert({ ...relayWorld, id: '@sq-home/g3', state: 'connected' });
    });
    const live = Object.values(useSessions.getState().sessions).filter((s) => s.state !== 'ended').length;
    act(() => {
      useUi.getState().openDialog(null);
      useUi.getState().showConsole(false);
      useSessions.getState().setFg('@sq-home/g1');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Close all ended \(\d+\)$/ }));
    await waitFor(() => expect(closed).toEqual(expect.arrayContaining(['@sq-home/g1', '@sq-home/g2'])));
    expect(closed).not.toContain('@sq-home/g3');
    expect(Object.values(useSessions.getState().sessions)).toHaveLength(live);
  });
});

describe('where a world lives', () => {
  it('the tab says which relay holds it', () => {
    const q = [{ id: 'sq-home', name: 'Home server', host: 'squat.example.com', port: 7443, paired: true }];
    expect(tabTitle(relayWorld, 0, q)).toBe(
      'localhost:4101 @Home server • runs on the relay Home server (squat.example.com:7443), connected from there to localhost:4101 - Alt-1',
    );
    const here = {
      ...relayWorld,
      name: 'Cave',
      via: 'direct',
      host: 'cave.example',
      port: 23,
    } as SessionInfo;
    expect(tabTitle(here, 1, q)).toBe('Cave (cave.example:23) • on this computer - Alt-2');
  });
});

describe('/devtools typed in a world', () => {
  it('opens on a tab, focuses with -f and closes', () => {
    act(() => devtoolsCommand({ op: 'open', panel: 'net' }));
    expect(useDevTools.getState().open).toBe(true);
    expect(useDevTools.getState().tab).toBe('net');
    expect(useDevTools.getState().focus).toBe('world');
    act(() => devtoolsCommand({ op: 'open', panel: '', focus: true }));
    expect(useDevTools.getState().tab).toBe('net');
    expect(useDevTools.getState().focus).toBe('devtools');
    act(() => devtoolsCommand({ op: 'close' }));
    expect(useDevTools.getState().open).toBe(false);
    act(() => devtoolsCommand({ op: 'toggle' }));
    expect(useDevTools.getState().open).toBe(true);
    act(() => devtoolsCommand({ op: 'toggle' }));
    expect(useDevTools.getState().open).toBe(false);
  });
});

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import type { SessionInfo } from '@common/api/types';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { stubLayout } from './helpers';

// The ended strip belongs to its own world's pane: one at most, gone with the tab or the reconnect, and its
// buttons never touch a world that is live. (A repeated React key once left a copy behind at every redraw.)
let engine: MockEngine;
let dismissed: string[];
beforeEach(() => {
  stubLayout();
  resetStores();
  clearHistories();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
});

const world = (n: number, state: 'ended' | 'connected'): SessionInfo =>
  ({
    id: `@sq-home/g${n}`,
    name: `w${n}`,
    title: `w${n}`,
    worldId: '',
    host: 'localhost',
    port: 4211,
    tls: false,
    state,
    activity: 0,
    unread: 0,
    remoteEcho: false,
    via: 'sq-home',
    viaName: 'Home server',
    ...(state === 'ended' ? { endReason: 'server_closed', endedAt: 1000 } : {}),
  }) as unknown as SessionInfo;

const upsert = (s: SessionInfo): void => act(() => useSessions.getState().upsert(s));
const front = (n: number): void => act(() => useSessions.getState().setFg(`@sq-home/g${n}`));
const strips = (): number => screen.queryAllByTestId('ended-banner').length;

/** 50 ended worlds and one live one (g0). */
async function boot(): Promise<void> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  dismissed = [];
  engine.dismiss = async (id: string) => void dismissed.push(id);
  act(() => {
    useSessions.getState().upsert(world(0, 'connected'));
    for (let n = 1; n <= 50; n++) useSessions.getState().upsert(world(n, 'ended'));
    useUi.getState().openDialog(null);
    useUi.getState().showConsole(false);
  });
}

describe('ended strips with 50 ended worlds', () => {
  it('shows one strip on an ended world and none on the live one, however often it redraws', async () => {
    await boot();
    for (let n = 1; n <= 50; n++) {
      front(n);
      upsert({ ...world(n, 'ended'), unread: 1 });
      upsert({ ...world(n, 'ended'), unread: 2 });
      expect(strips()).toBe(1);
    }
    front(0);
    upsert({ ...world(0, 'connected'), unread: 3 });
    expect(strips()).toBe(0);
    expect(screen.queryByTestId('ended-note')).toBeNull();
  });

  it('takes the strip away when its world is live again', async () => {
    await boot();
    front(7);
    upsert({ ...world(7, 'ended'), unread: 1 });
    upsert(world(7, 'connected'));
    expect(strips()).toBe(0);
  });

  it('Close tab closes only the world whose strip it is', async () => {
    await boot();
    front(3);
    front(9);
    await userEvent.click(screen.getByRole('button', { name: 'Close tab' }));
    expect(dismissed).toEqual(['@sq-home/g9']);
    expect(useSessions.getState().sessions['@sq-home/g0']).toBeDefined();
  });

  it('Close all ended never closes a live world, one that came back meanwhile included', async () => {
    await boot();
    front(1);
    engine.dismiss = async (id: string) => {
      dismissed.push(id);
      if (id === '@sq-home/g1') useSessions.getState().upsert(world(50, 'connected'));
    };
    await userEvent.click(screen.getByRole('button', { name: /^Close all ended \(\d+\)$/ }));
    await waitFor(() => expect(dismissed.filter((id) => id.startsWith('@sq-home/'))).toHaveLength(49));
    expect(dismissed).not.toContain('@sq-home/g0');
    expect(dismissed).not.toContain('@sq-home/g50');
  });
});

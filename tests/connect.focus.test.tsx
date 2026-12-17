import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import type { ConnectTarget, EngineEventName, EngineEvents, SessionInfo } from '@common/api/types';
import { autoConnect } from '@common/state/controller';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { stubLayout } from './helpers';

// Which world is in front after a connection: one the user starts comes to the front (as TinyFugue's
// /connect does), one started in the background (the worlds connected at start, /connect -b) never does.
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

async function boot(scenario: 'demo' | 'empty'): Promise<MockEngine> {
  engine = new MockEngine({ scenario });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  return engine;
}

function push<E extends EngineEventName>(e: MockEngine, name: E, payload: EngineEvents[E]): void {
  act(() => (e as unknown as { emit: (n: E, p: EngineEvents[E]) => void }).emit(name, payload));
}

describe('the engine brings a world forward', () => {
  it('before the window has heard of it: the world is shown when its session arrives', async () => {
    const e = await boot('demo');
    await waitFor(() => expect(useSessions.getState().order.length).toBeGreaterThan(1));
    const first = useSessions.getState().order[0];
    act(() => useSessions.getState().setFg(first));
    const info = { ...useSessions.getState().sessions[first], id: 'typed', name: 'typed' } as SessionInfo;
    // the order the engine's coalescing outbox can deliver them in: foreground first, then the session
    push(e, 'foreground', { session: 'typed' });
    expect(useSessions.getState().fg).toBe(first);
    push(e, 'session', info);
    expect(useSessions.getState().fg).toBe('typed');
    expect(useUi.getState().consoleOpen).toBe(false);
  });

  it('a later choice wins over a world still waiting for its session', async () => {
    const e = await boot('demo');
    await waitFor(() => expect(useSessions.getState().order.length).toBeGreaterThan(1));
    const [a, b] = useSessions.getState().order;
    push(e, 'foreground', { session: 'late' });
    push(e, 'foreground', { session: b });
    expect(useSessions.getState().fg).toBe(b);
    const info = { ...useSessions.getState().sessions[a], id: 'late', name: 'late' } as SessionInfo;
    push(e, 'session', info);
    expect(useSessions.getState().fg).toBe(b);
  });
});

describe('connections the user starts come to the front', () => {
  it('Quick connect shows the new world even when the engine does not announce it (a world through a squatter)', async () => {
    const e = await boot('demo');
    await waitFor(() => expect(useSessions.getState().order.length).toBeGreaterThan(1));
    const first = useSessions.getState().order[0];
    act(() => useSessions.getState().setFg(first));
    const real = e.connect.bind(e);
    e.connect = async (t: ConnectTarget) => real({ ...t, background: true }); // no "foreground" from the engine
    act(() => useUi.getState().openDialog('quick'));
    const dlg = await screen.findByRole('dialog', { name: 'Quick connect' });
    await userEvent.type(within(dlg).getByLabelText('Host'), 'quick.example');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const id = useSessions.getState().order.find((x) => useSessions.getState().sessions[x]?.host === 'quick.example');
    expect(id).toBeTruthy();
    expect(useSessions.getState().fg).toBe(id);
    expect(useUi.getState().consoleOpen).toBe(false);
  });

  it('Worlds > Connect shows the world it connected', async () => {
    const e = await boot('demo');
    await waitFor(() => expect(useSessions.getState().order.length).toBeGreaterThan(1));
    const before = new Set(useSessions.getState().order);
    act(() => useSessions.getState().setFg(useSessions.getState().order[0]));
    const asked: ConnectTarget[] = [];
    const real = e.connect.bind(e);
    e.connect = async (t: ConnectTarget) => {
      asked.push(t);
      return real({ ...t, background: true }); // no "foreground" from the engine: the dialog shows it
    };
    act(() => useUi.getState().openDialog('worlds'));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    await userEvent.click(within(dlg).getByText('Old Realm'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(asked.length).toBe(1));
    expect(asked[0]).not.toHaveProperty('background'); // the user's own connect is a foreground one
    const fresh = await waitFor(() => {
      const id = useSessions.getState().order.find((x) => !before.has(x));
      expect(id).toBeTruthy();
      return id;
    });
    expect(useSessions.getState().fg).toBe(fresh);
    expect(useUi.getState().consoleOpen).toBe(false);
  });
});

describe('background connections keep the front', () => {
  it('the worlds connected at start connect in the background', async () => {
    const e = await boot('demo');
    await waitFor(() => expect(useSessions.getState().order.length).toBeGreaterThan(1));
    const first = useSessions.getState().order[0];
    act(() => useSessions.getState().setFg(first));
    const w = (await e.listWorlds())[0];
    await e.saveWorld({ ...w, autoConnect: true });
    const asked: ConnectTarget[] = [];
    const real = e.connect.bind(e);
    e.connect = async (t: ConnectTarget) => {
      asked.push(t);
      return real(t);
    };
    e.claimAutoConnect = async () => true; // this start's one claim
    await act(async () => autoConnect(e));
    await new Promise((r) => setTimeout(r, 30));
    expect(asked.length).toBeGreaterThan(0);
    for (const t of asked) expect(t).toMatchObject({ background: true });
    expect(useSessions.getState().fg).toBe(first);
  });
});

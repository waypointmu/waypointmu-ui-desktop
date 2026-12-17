import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import type { EngineEventName, EngineEvents } from '@common/api/types';
import { getBuffer, resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { stubLayout } from './helpers';

let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  clearHistories();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
});

async function boot(): Promise<MockEngine> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(Object.keys(useSessions.getState().sessions).length).toBeGreaterThan(1));
  return engine;
}

/** Simulate an event pushed by the Go side. */
function push<E extends EngineEventName>(e: MockEngine, name: E, payload: EngineEvents[E]): void {
  act(() => (e as unknown as { emit: (n: E, p: EngineEvents[E]) => void }).emit(name, payload));
}

describe('events added by the Go app (UI-CONTRACT-NOTES 1, 3)', () => {
  it('session-removed drops the session', async () => {
    const e = await boot();
    const id = useSessions.getState().order[0];
    push(e, 'session-removed', { id });
    expect(useSessions.getState().sessions[id]).toBeUndefined();
  });

  it('session-renamed moves the tab, its lines and its place, and keeps it in front', async () => {
    const e = await boot();
    const [a, b] = useSessions.getState().order;
    act(() => useSessions.getState().setFg(a));
    const lines = getBuffer(a).lines.length;
    push(e, 'session-renamed', { from: a, to: 'renamed' });
    const st = useSessions.getState();
    expect(st.sessions[a]).toBeUndefined();
    expect(st.sessions.renamed?.id).toBe('renamed');
    expect(st.order.slice(0, 2)).toEqual(['renamed', b]);
    expect(st.fg).toBe('renamed');
    expect(getBuffer('renamed').lines.length).toBe(lines);
    // the session published under its new id afterwards is the same tab, not a new one
    push(e, 'session', { ...st.sessions.renamed, name: 'renamed' });
    expect(useSessions.getState().order.filter((x) => x === 'renamed')).toHaveLength(1);
  });

  it('foreground switches the visible session only for known ids', async () => {
    const e = await boot();
    const [a, b] = useSessions.getState().order;
    act(() => useSessions.getState().setFg(a));
    push(e, 'foreground', { session: b });
    expect(useSessions.getState().fg).toBe(b);
    push(e, 'foreground', { session: 'ghost' });
    expect(useSessions.getState().fg).toBe(b);
  });

  it('menu actions open dialogs', async () => {
    const e = await boot();
    push(e, 'menu', { action: 'quick-connect' });
    expect(useUi.getState().dialog).toBe('quick');
    act(() => useUi.getState().openDialog(null));
    push(e, 'menu', { action: 'settings' });
    expect(useUi.getState().dialog).toBe('settings');
    act(() => useUi.getState().openDialog(null));
    push(e, 'menu', { action: 'unknown-action' });
    expect(useUi.getState().dialog).toBeNull();
  });

  it('squatter state, suspend/resume and the away summary (squatter events)', async () => {
    const e = await boot();
    const [id] = useSessions.getState().order;
    act(() => useUi.getState().openDialog(null));
    push(e, 'squatter', {
      id: 'sq-demo',
      name: 'Home',
      host: 'h',
      port: 1,
      state: 'unreachable',
      message: 'lost',
      sessions: 1,
    });
    expect(useUi.getState().squatters.some((q) => q.id === 'sq-demo')).toBe(false); // only known squatters are patched
    const known = useUi.getState().squatters[0];
    push(e, 'squatter', {
      id: known.id,
      name: known.name,
      host: 'h',
      port: 1,
      state: 'unreachable',
      message: 'lost',
      sessions: 2,
    });
    expect(useUi.getState().squatters[0]).toMatchObject({
      state: 'unreachable',
      message: 'lost',
      sessions: 2,
    });
    push(e, 'suspend', { suspended: true });
    expect(useUi.getState().suspended).toBe(true);
    push(e, 'suspend', { suspended: false });
    expect(useUi.getState().suspended).toBe(false);
    push(e, 'away', { sessions: [{ session: 'ghost', name: 'x', squatter: 's', unread: 3, ended: false }] });
    expect(useUi.getState().dialog).toBeNull(); // unknown sessions are ignored
    push(e, 'away', { sessions: [{ session: id, name: 'x', squatter: 's', unread: 3, ended: false }] });
    expect(useUi.getState().dialog).toBe('away');
    expect(useUi.getState().awayIds).toEqual([id]);
  });

  it('shows the squatter link state and a Resume action while suspended', async () => {
    const e = await boot();
    const id = useSessions.getState().fg as string;
    const cur = useSessions.getState().sessions[id];
    act(() => useUi.getState().openDialog(null));
    push(e, 'session', { ...cur, via: 'sq1', link: 'unreachable' });
    expect(document.querySelector('.seg.link.unreachable')?.textContent).toMatch(/unreachable/i);
    expect(document.querySelector('.tab .badge.link')?.textContent).toBe('unreachable');
    push(e, 'suspend', { suspended: true });
    const btn = document.querySelector('.seg.suspended button') as HTMLButtonElement;
    expect(btn.textContent).toBe('Resume');
    act(() => btn.click());
    await waitFor(() => expect(useUi.getState().suspended).toBe(false)); // mock resume() emits suspend:false
  });

  it('reset refetches scrollback for the session', async () => {
    const e = await boot();
    const id = useSessions.getState().order[0];
    const before = [] as string[];
    const orig = e.scrollback.bind(e);
    e.scrollback = async (...args: Parameters<typeof orig>) => {
      before.push(args[0]);
      return orig(...args);
    };
    push(e, 'reset', { session: id });
    await waitFor(() => expect(before).toContain(id));
  });

  it('prompt shows the game prompt before the input line, and clearing it brings the mark back', async () => {
    const e = await boot();
    const id = useSessions.getState().fg as string;
    act(() => useUi.getState().showConsole(false));
    push(e, 'prompt', { session: id, text: 'HP 10> ' });
    await waitFor(() => expect(document.querySelector('[data-testid="game-prompt"]')?.textContent).toBe('HP 10> '));
    push(e, 'prompt', { session: id, text: '' });
    await waitFor(() => expect(document.querySelector('[data-testid="game-prompt"]')).toBeNull());
  });

  it('status shows the TF status fields in the status bar', async () => {
    const e = await boot();
    const id = useSessions.getState().fg as string;
    act(() => useUi.getState().showConsole(false));
    push(e, 'status', { session: id, fields: [{ name: 'hp', text: '42' }, { name: 'HP:', text: 'HP:' }] });
    await waitFor(() => expect(document.querySelector('.statusbar [data-field="hp"]')?.textContent).toBe('42'));
  });
});

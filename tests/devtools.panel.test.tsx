// The Developer Tools panel against the bound methods the way the real window calls them
// (window.go.main.App and window.runtime.EventsOn): an attach that fails is shown in the panel,
// not an empty shell; an evaluation's result shows from the eval call even when the hub's stream
// is late, and once only when it comes; batches that arrive before the snapshot are kept; and a
// world attached from another engine is said to be elsewhere.
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DevToolsPanel } from '../src/devtools/DevTools';
import { useDevTools } from '@common/devtools/store';
import type { Msg, Result, Snapshot } from '@common/devtools/types';
import { useSessions, useUi } from '@common/state/stores';
import type { SessionInfo } from '@common/api/types';

const empty = (): Snapshot => ({
  net: null as unknown as [], // Go sends null for an empty slice
  events: null as unknown as [],
  logs: null as unknown as [],
  sessions: null as unknown as [],
  langs: ['tf', 'lua', 'js'],
  recording: false,
  dropped: 0,
});

type Fn = (...a: unknown[]) => unknown;
let listeners: Record<string, ((...d: unknown[]) => void)[]>;
let app: Record<string, Fn>;

/** What Wails does with EventsEmit(ctx, "devtools", batch): the listener gets the batch as d[0]. */
const emit = (batch: Msg[]): void => act(() => (listeners.devtools ?? []).forEach((cb) => cb(batch)));

beforeEach(() => {
  Element.prototype.scrollIntoView ??= function () {}; // jsdom has none
  listeners = {};
  app = {
    DevToolsAttach: vi.fn(() => Promise.resolve(empty())),
    DevToolsDetach: vi.fn(() => Promise.resolve()),
    DevToolsEval: vi.fn(),
    DevToolsClear: vi.fn(() => Promise.resolve()),
    DevToolsSetRecording: vi.fn(() => Promise.resolve()),
    DevToolsWorlds: vi.fn(() => Promise.resolve(['mygame'])),
    DevToolsExport: vi.fn(() => Promise.resolve('')),
    DevToolsPopOut: vi.fn(() => Promise.resolve()),
  };
  const w = window as unknown as Record<string, unknown>;
  w.go = { main: { App: app } };
  w.runtime = {
    EventsOn: (name: string, cb: (...d: unknown[]) => void) => {
      (listeners[name] ??= []).push(cb);
      return () => (listeners[name] = listeners[name].filter((x) => x !== cb));
    },
  };
  useDevTools.setState({
    open: true,
    popped: false,
    tab: 'console',
    lang: 'lua',
    world: '',
    net: [],
    events: [],
    logs: [],
    held: [],
    paused: false,
    filters: {},
    baseSeq: 0,
    attached: false,
    error: null,
  });
  useSessions.setState({ sessions: {}, order: [], fg: null });
  useUi.setState({ squatters: [] });
});

afterEach(() => {
  const w = window as unknown as Record<string, unknown>;
  delete w.go;
  delete w.runtime;
});

describe('DevTools panel on the bound methods', () => {
  it('shows a failed attach instead of an empty shell, and Retry attaches', async () => {
    app.DevToolsAttach = vi.fn(() => Promise.reject('the WaypointMU engine is not running'));
    render(<DevToolsPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('could not attach to the engine');
    expect(alert.textContent).toContain('the WaypointMU engine is not running');

    app.DevToolsAttach = vi.fn(() => Promise.resolve(empty()));
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(useDevTools.getState().attached).toBe(true);
    expect(screen.getByText(/Nothing logged yet/)).toBeTruthy();
  });

  it('shows an evaluation from its result when the hub stream is late, and once when it comes', async () => {
    const r: Result = { lang: 'lua', session: 'mygame', code: 'return 1+1', values: [{ type: 'number', text: '2' }], micros: 812 };
    app.DevToolsEval = vi.fn(() => Promise.resolve(r));
    render(<DevToolsPanel />);
    await waitFor(() => expect(useDevTools.getState().world).toBe('mygame'));
    const input = screen.getByPlaceholderText(/Evaluate LUA in mygame/);
    await userEvent.type(input, 'return 1+1{Enter}');
    expect(app.DevToolsEval).toHaveBeenCalledWith('lua', 'mygame', 'return 1+1');
    await screen.findByText('2');
    expect(screen.getByText(/return 1\+1/)).toBeTruthy();

    // the hub's own Console entry for the same evaluation arrives: still one entry
    emit([{ t: 'log', log: { seq: 9, t: 1, session: 'mygame', level: 'info', source: 'lua', text: 'return 1+1', result: r } }]);
    expect(useDevTools.getState().logs.filter((l) => l.result)).toHaveLength(1);
  });

  it('shows an eval call that fails as an error in the Console', async () => {
    app.DevToolsEval = vi.fn(() => Promise.reject('the WaypointMU engine is not running'));
    render(<DevToolsPanel />);
    const input = await screen.findByPlaceholderText(/Evaluate LUA/);
    await userEvent.type(input, '1+{Enter}');
    expect(await screen.findByText(/did not reach the engine: the WaypointMU engine is not running/)).toBeTruthy();
  });

  it('keeps batches that arrive before the snapshot, and skips what the snapshot repeats', async () => {
    let resolve!: (s: Snapshot) => void;
    app.DevToolsAttach = vi.fn(() => new Promise<Snapshot>((r) => (resolve = r)));
    render(<DevToolsPanel />);
    const frame = (seq: number, text: string): Msg => ({
      t: 'net',
      net: { seq, t: seq, session: 'mygame', dir: 'in', kind: 'text', text },
    });
    await waitFor(() => expect(app.DevToolsAttach).toHaveBeenCalled());
    emit([frame(1, 'one'), frame(2, 'two')]); // before the snapshot answer
    await act(async () => resolve({ ...empty(), net: [{ ...frame(1, 'one').net! }] }));
    expect(useDevTools.getState().net.map((f) => f.seq)).toEqual([1, 2]);
    emit([frame(1, 'one'), frame(3, 'three')]);
    expect(useDevTools.getState().net.map((f) => f.seq)).toEqual([1, 2, 3]);
  });

  it('stays attached when the panel mounts twice (StrictMode) and the Go side runs calls out of order', async () => {
    // Wails runs each bound call on its own goroutine: here an attach takes effect after 10 ms and
    // a detach after 30 ms, so unordered calls attach, detach, attach end detached (the hub then
    // records no traffic and no events: the empty Network and Events panes)
    let attached = false;
    const later = (ms: number, f: () => void) => new Promise<void>((r) => setTimeout(() => (f(), r()), ms));
    app.DevToolsAttach = vi.fn(() => later(10, () => (attached = true)).then(empty));
    app.DevToolsDetach = vi.fn(() => later(30, () => (attached = false)));
    render(
      <StrictMode>
        <DevToolsPanel />
      </StrictMode>,
    );
    await waitFor(() => expect(app.DevToolsAttach).toHaveBeenCalledTimes(2), { timeout: 2000 });
    await act(() => new Promise((r) => setTimeout(r, 120)));
    expect(app.DevToolsDetach).toHaveBeenCalledTimes(1);
    expect(attached).toBe(true);
  });

  it('says a world attached from another engine is not shown here', async () => {
    const s = {
      id: '@sq1/mush',
      name: 'mush-2',
      host: 'game.example',
      port: 4201,
      via: 'sq1',
      link: 'attached',
    } as unknown as SessionInfo;
    useSessions.setState({ sessions: { [s.id]: s }, order: [s.id], fg: s.id });
    useUi.setState({ squatters: [{ id: 'sq1', name: 'Nexus', host: 'h', port: 1, paired: true }] });
    useDevTools.setState({ tab: 'net' });
    render(<DevToolsPanel />);
    const note = await screen.findByRole('note');
    expect(note.textContent).toContain('mush-2 is attached from Nexus');
    expect(note.textContent).toContain('not shown here');
  });

  it('looks at this window\'s own engine by default, never at a relay world the local engine lists', async () => {
    app.DevToolsWorlds = vi.fn(() => Promise.resolve(['@sq1/mush', 'mygame']));
    render(<DevToolsPanel />);
    await waitFor(() => expect(useDevTools.getState().world).toBe('mygame'));
    expect(useDevTools.getState().error).toBeNull();
  });

  it('with only relay worlds listed, stays on this window\'s engine (no "could not reach" error)', async () => {
    app.DevToolsWorlds = vi.fn(() => Promise.resolve(['@sq1/mush']));
    render(<DevToolsPanel />);
    await waitFor(() => expect(app.DevToolsAttach).toHaveBeenCalled());
    expect(useDevTools.getState().world).toBe('');
    expect(useDevTools.getState().error).toBeNull();
  });
});

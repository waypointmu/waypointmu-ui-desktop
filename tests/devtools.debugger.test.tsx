// DevTools as a client of the debug protocol (waypointmu docs/design/24-execution-contexts.md,
// section 5): the Sources panel's contexts with "Stop this script", a TF macro's rows with the
// breakpoint gutter, a "would pause" marker, the paused view and its keys, the trace; and a world
// attached from another engine shown from that engine over its link (DebugSend to its squatter),
// with a host that refuses debugging said so.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DevToolsPanel } from '../src/devtools/DevTools';
import { useDevTools } from '@common/devtools/store';
import { useDebug, traceRows } from '../src/devtools/debugStore';
import { proto, targetOf, type TraceEvent } from '../src/devtools/proto';
import type { Snapshot } from '@common/devtools/types';
import { useSessions, useUi } from '@common/state/stores';
import type { SessionInfo } from '@common/api/types';

const empty = (): Snapshot => ({
  net: [],
  events: [],
  logs: [],
  sessions: [],
  langs: ['tf', 'lua', 'js'],
  recording: false,
  dropped: 0,
});

type Fn = (...a: unknown[]) => unknown;
type Cmd = { id: number; method: string; params?: Record<string, unknown> };
let listeners: Record<string, ((...d: unknown[]) => void)[]>;
let app: Record<string, Fn>;
let sent: { target: string; cmd: Cmd }[];
let answer: (target: string, c: Cmd) => { result?: unknown; error?: { code: string; message: string } };

const debugOut = (target: string, msg: unknown): void =>
  (listeners.debug ?? []).forEach((cb) => cb({ target, msg }));
const event = (target: string, method: string, params: unknown): void =>
  act(() => debugOut(target, { method, params }));

const initialDebug = useDebug.getState();

function host(c: Cmd): unknown {
  switch (c.method) {
    case 'Context.list':
      return [
        { id: 'tf', kind: 'tf', name: 'TF', langs: ['tf'], state: 'idle' },
        { id: 'world:mygame', kind: 'world', name: 'mygame', world: 'mygame', langs: ['lua'], state: 'running' },
      ];
    case 'Debugger.listBreakpoints':
      return [];
    case 'Debugger.listScripts':
      return c.params?.ctx === 'tf'
        ? [{ id: 'tf:macro/heal', ctx: 'tf', lang: 'tf', name: 'heal' }]
        : [{ id: 'lua:init.lua', ctx: 'world:mygame', lang: 'lua', name: 'init.lua', lines: 3 }];
    case 'Debugger.getSource':
      return c.params?.script === 'tf:macro/heal'
        ? { script: 'tf:macro/heal', rows: ['/let x=1', '/echo %x'] }
        : { script: 'lua:init.lua', text: 'local a = 1\nlocal b = a + 1\nreturn b\n' };
    case 'Debugger.setBreakpoint':
      return { breakpoint: { id: 'bp1', enabled: true, ...c.params } };
    case 'Debugger.stopScript':
      return { stopped: 1 };
    case 'Debugger.getScopes':
      return [{ kind: 'local', value: { type: 'table', text: 'locals', children: [{ key: 'a', value: { type: 'number', text: '1' } }] } }];
    case 'Stream.subscribe':
      return {
        ...empty(),
        logs: [{ seq: 1, t: 1, session: c.params?.session, level: 'info', source: 'lua', text: 'a host log line' }],
      };
    case 'Runtime.evaluate':
      return { lang: 'tf', session: c.params?.session, code: c.params?.code, values: [{ type: 'tf', text: 'from the host' }], micros: 5 };
  }
  return {};
}

beforeEach(() => {
  Element.prototype.scrollIntoView ??= function () {};
  proto.reset(); // before the listeners go: its unsubscribe is the old runtime's
  listeners = {};
  sent = [];
  answer = (_t, c) => ({ result: host(c) });
  app = {
    DevToolsAttach: vi.fn(() => Promise.resolve(empty())),
    DevToolsDetach: vi.fn(() => Promise.resolve()),
    DevToolsEval: vi.fn(),
    DevToolsClear: vi.fn(() => Promise.resolve()),
    DevToolsSetRecording: vi.fn(() => Promise.resolve()),
    DevToolsWorlds: vi.fn(() => Promise.resolve(['mygame'])),
    DevToolsExport: vi.fn(() => Promise.resolve('')),
    DevToolsPopOut: vi.fn(() => Promise.resolve()),
    DebugSend: vi.fn((target: unknown, raw: unknown) => {
      const cmd = JSON.parse(raw as string) as Cmd;
      sent.push({ target: target as string, cmd });
      const a = answer(target as string, cmd);
      setTimeout(() => act(() => debugOut(target as string, { id: cmd.id, ...a })), 0);
      return Promise.resolve();
    }),
  };
  const w = window as unknown as Record<string, unknown>;
  w.go = { main: { App: app } };
  w.runtime = {
    EventsOn: (name: string, cb: (...d: unknown[]) => void) => {
      (listeners[name] ??= []).push(cb);
      return () => (listeners[name] = listeners[name].filter((x) => x !== cb));
    },
  };
  useDebug.setState({ ...initialDebug }, true);
  useDevTools.setState({
    open: true,
    popped: false,
    tab: 'sources',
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

const sentOf = (method: string) => sent.filter((s) => s.cmd.method === method);

describe('the Sources panel on the debug protocol', () => {
  it('lists the contexts, stops a script, and sets a breakpoint on a TF macro row', async () => {
    render(<DevToolsPanel />);
    await screen.findByRole('button', { name: 'Stop this script in mygame' });
    expect(screen.getByText('running')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Stop this script in mygame' }));
    await screen.findByText(/Stopped 1 call in world:mygame/);
    expect(sentOf('Debugger.stopScript')[0].cmd.params).toEqual({ ctx: 'world:mygame' });

    await userEvent.click(screen.getByTitle('tf'));
    await userEvent.click(await screen.findByRole('button', { name: /heal/ }));
    await screen.findByText('/echo %x');
    await userEvent.click(screen.getByRole('button', { name: 'Row 2' }));
    await waitFor(() => expect(sentOf('Debugger.setBreakpoint')).toHaveLength(1));
    expect(sentOf('Debugger.setBreakpoint')[0].cmd.params).toMatchObject({
      ctx: 'tf',
      location: { script: 'tf:macro/heal', row: 1 },
    });
    await screen.findByRole('button', { name: 'Row 2, breakpoint' });
    expect(screen.getByText(/heal row 2/)).toBeTruthy();

    // TF cannot pause in P1: the hit is a grey "would pause" marker with what it saw
    event('', 'Debugger.logpoint', {
      bp: 'bp1',
      ctx: 'tf',
      lang: 'tf',
      text: 'x=1',
      wouldPause: true,
      why: 'TF cannot pause yet',
      frame: { index: 0, lang: 'tf', script: 'tf:macro/heal', row: 1, stmt: '/echo %x' },
      scopes: [{ kind: 'tf-locals', value: { type: 'tf', text: 'locals', children: [{ key: 'x', value: { type: 'tf', text: '1' } }] } }],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Would pause here' }));
    expect(screen.getByText(/It could not pause: TF cannot pause yet/)).toBeTruthy();
    expect(screen.getByText('tf-locals:')).toBeTruthy();
  });

  it('shows a pause: the line, the stack and scopes, and F10 steps over', async () => {
    render(<DevToolsPanel />);
    await screen.findByRole('button', { name: 'Stop this script in mygame' });
    await waitFor(() => expect(useDebug.getState().ctx).toBe('world:mygame'));
    event('', 'Debugger.paused', {
      ctx: 'world:mygame',
      lang: 'lua',
      reason: 'breakpoint',
      frames: [{ index: 0, lang: 'lua', name: 'onPrompt', script: 'lua:init.lua', line: 2 }],
    });
    await screen.findByText(/Paused \(breakpoint\)/);
    await screen.findByText('local b = a + 1');
    await waitFor(() => expect(document.querySelector('.dt-paused-line')?.textContent).toContain('local b = a + 1'));
    expect(screen.getByText('onPrompt')).toBeTruthy();
    await screen.findByText('local:');
    fireEvent.keyDown(screen.getByRole('region', { name: 'Developer Tools' }), { key: 'F10' });
    await waitFor(() => expect(sentOf('Debugger.stepOver')).toHaveLength(1));
    event('', 'Debugger.resumed', { ctx: 'world:mygame' });
    await waitFor(() => expect(screen.queryByText(/Paused \(breakpoint\)/)).toBeNull());
  });

  it('traces with the kinds picked and pairs calls with their returns', async () => {
    render(<DevToolsPanel />);
    await screen.findByRole('button', { name: 'Stop this script in mygame' });
    await userEvent.click(screen.getByRole('radio', { name: 'Trace' }));
    await userEvent.click(screen.getByRole('button', { name: /Start/ }));
    await waitFor(() => expect(sentOf('Trace.start')).toHaveLength(1));
    expect(sentOf('Trace.start')[0].cmd.params).toMatchObject({ kinds: ['tf.macro', 'lua.call', 'js.call', 'engine.call'] });
    event('', 'Trace.event', { ctx: 'tf', kind: 'tf.macro', phase: 'call', name: 'heal', depth: 0, t: 1, args: '10' });
    event('', 'Trace.event', { ctx: 'tf', kind: 'tf.macro', phase: 'return', name: 'heal', depth: 0, t: 2, dur: 1500 });
    await screen.findByText('heal');
    expect(screen.getByText('1.50 ms')).toBeTruthy();
    event('', 'Trace.stopped', { reason: 'limit' });
    await screen.findByText(/stopped itself/);
  });
});

describe('a world attached from another engine', () => {
  const remoteSession = (): void => {
    const s = { id: '@sq1/mush', name: 'mush-2', host: 'game.example', port: 4201, via: 'sq1', link: 'attached' } as unknown as SessionInfo;
    useSessions.setState({ sessions: { [s.id]: s }, order: [s.id], fg: s.id });
    useUi.setState({ squatters: [{ id: 'sq1', name: 'Nexus', host: 'h', port: 1, paired: true }] });
  };

  it('is offered in front, and picking it switches the panels to the host over its link', async () => {
    remoteSession();
    useDevTools.setState({ tab: 'console' });
    render(<DevToolsPanel />);
    const note = await screen.findByRole('note');
    expect(note.textContent).toContain('mush-2 is attached from Nexus');
    await userEvent.click(screen.getByRole('button', { name: 'Show it from Nexus' }));
    await waitFor(() => expect(sentOf('Stream.subscribe')).toHaveLength(1));
    expect(sentOf('Stream.subscribe')[0]).toMatchObject({ target: 'sq1', cmd: { params: { session: '@sq1/mush' } } });
    await screen.findByText('a host log line');
    expect(screen.getByText(/over its link/)).toBeTruthy();

    // a later stream message of the host shows too
    event('sq1', 'Stream.msg', { t: 'log', log: { seq: 2, t: 2, session: '@sq1/mush', level: 'info', source: 'tf', text: 'more from the host' } });
    await screen.findByText('more from the host');

    // the Console evaluates on the host
    act(() => useDevTools.setState({ lang: 'tf' }));
    const input = await screen.findByPlaceholderText('Evaluate TF in mush-2 @ Nexus');
    await userEvent.type(input, '=1{Enter}');
    await screen.findByText('from the host');
    expect(sentOf('Runtime.evaluate')[0]).toMatchObject({ target: 'sq1', cmd: { params: { lang: 'tf', session: '@sq1/mush', code: '=1' } } });
    expect(app.DevToolsEval).not.toHaveBeenCalled();
  });

  it('says so when the host does not allow remote debugging', async () => {
    remoteSession();
    answer = () => ({ error: { code: 'forbidden', message: 'this host does not allow remote debugging; set devtools_remote on the host' } });
    useDevTools.setState({ tab: 'net', world: '@sq1/mush' });
    render(<DevToolsPanel />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('could not reach Nexus');
    expect(alert.textContent).toContain('type /set devtools_remote=admin on Nexus');
    expect(alert.textContent).toContain('admin or operator');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('still shows what this client itself receives of the world, labelled with the relay', async () => {
    remoteSession();
    answer = () => ({ error: { code: 'forbidden', message: 'this host does not allow remote debugging; set devtools_remote on the host' } });
    app.DevToolsAttach = vi.fn(() =>
      Promise.resolve({
        ...empty(),
        net: [
          { seq: 1, t: 1, session: '@sq1/mush', dir: 'in', kind: 'sb', proto: 'gmcp', name: 'Room.Info', value: { num: 1 }, via: 'Nexus' },
          { seq: 2, t: 2, session: '@sq1/other', dir: 'in', kind: 'text', text: 'not this world', via: 'Nexus' },
        ],
      }),
    );
    useDevTools.setState({ tab: 'net', world: '@sq1/mush' });
    render(<DevToolsPanel />);
    await screen.findByRole('alert');
    await screen.findByText(/Room\.Info/);
    expect(screen.getByText('via Nexus')).toBeTruthy();
    expect(screen.queryByText(/not this world/)).toBeNull();
  });
});

describe('helpers', () => {
  it('names the engine of a session', () => {
    expect(targetOf('mygame')).toBe('');
    expect(targetOf('@sq1/mush')).toBe('sq1');
  });
  it('pairs nested calls by depth', () => {
    const ev = (phase: TraceEvent['phase'], name: string, depth: number, dur?: number): TraceEvent => ({
      ctx: 'tf',
      kind: 'tf.macro',
      phase,
      name,
      depth,
      t: 0,
      dur,
    });
    const rows = traceRows([ev('call', 'a', 0), ev('call', 'b', 1), ev('return', 'b', 1, 5), ev('return', 'a', 0, 9)]);
    expect(rows.map((r) => [r.ev.name, r.dur])).toEqual([
      ['a', 9],
      ['b', 5],
    ]);
  });
});

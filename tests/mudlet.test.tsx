import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '@common/api/mock';
import type { EngineAPI } from '@common/api/types';
import { useModel } from '@common/model/store';
import type { Layout, Node, TreeSnapshot } from '@common/model/types';
import { modelWindows } from '@common/model/ModelWindows';
import { isMudletWindow, MudletFrame, MudletOverlay, useMudletInsetStyle } from '../src/mudlet/MudletLayer';
import { qssStyle, cssUrls, placeStyle } from '../src/mudlet/style';
import {
  isMudletBound,
  ModAlt,
  ModControl,
  ModKeypad,
  ModShift,
  mudletTakes,
  qtKeyAny,
  qtKeyOf,
  setMudletBindings,
} from '@common/mudlet/keys';
import { clearMudletImages } from '@common/mudlet/images';
import { spansToRuns } from '@common/lib/runs';
import { activateLink } from '@common/lib/mxplinks';
import { useSessions, useUi } from '@common/state/stores';
import {
  MudletRepoBrowser,
  PackageConsentHost,
  PackageManager,
  usePackageConsents,
  usePkgNav,
} from '@common/components/dialogs/PackageDialogs';
import { WorldPackagesSection } from '@common/components/dialogs/WorldPackagesSection';
import type { SessionInfo } from '@common/api/types';

const W = 'mud';

const session = (mudlet = true): SessionInfo => ({
  id: W,
  name: W,
  host: 'localhost',
  port: 4000,
  tls: false,
  state: 'connected',
  startedAt: 0,
  firstSeq: 0,
  lastSeq: 0,
  unread: 0,
  attached: 1,
  remoteEcho: false,
  via: 'direct',
  mudlet,
});

const layerTree = (children: Node[], props: Record<string, unknown> = {}): TreeSnapshot => ({
  id: 't-main',
  owner: `mudlet:${W}`,
  session: W,
  surface: { kind: 'window' },
  seq: 1,
  root: { id: 'layer', widget: 'layer', layout: { dir: 'abs' }, props, children },
});

const layout = (
  wins: {
    window: string;
    tree: string;
    surface?: string;
    box?: { X: number; Y: number; W: number; H: number };
  }[],
): Layout => ({
  session: W,
  head: { id: 'gui', front: 'gui', w: 100, h: 40, screen: 'main' },
  arrange: {
    head: 'gui',
    screen: 'main',
    frame: { X: 0, Y: 0, W: 100, H: 40 },
    content: { X: 0, Y: 0, W: 100, H: 40 },
    windows: [
      { window: 'console', surface: 'tile', box: { X: 0, Y: 0, W: 100, H: 40 }, layer: 0, z: 0 },
      ...wins.map((w, i) => ({
        window: w.window,
        surface: w.surface ?? 'float',
        box: w.box ?? { X: 0, Y: 0, W: 100, H: 40 },
        layer: 1,
        z: i + 1,
      })),
    ],
  },
  trees: { console: 'tc', ...Object.fromEntries(wins.map((w) => [w.window, w.tree])) },
  titles: {},
  theme: { name: 'default', roles: {}, inset: [0, 0, 0, 0], narrowInset: [0, 0, 0, 0] },
  state: 'normal',
});

function fakeEngine(over: Partial<EngineAPI> = {}): EngineAPI {
  const m = new MockEngine();
  return Object.assign(m, over) as EngineAPI;
}

beforeEach(() => {
  clearMudletImages();
  act(() => {
    useModel.getState().reset();
    useSessions.setState({ fg: W, sessions: { [W]: session() } } as never);
  });
});

afterEach(() => {
  act(() => {
    useUi.setState({ engine: null, dialog: null });
    usePackageConsents.getState().set([]);
  });
});

describe('Mudlet styles and keys', () => {
  it('applies the reduced css map after the structured fields, resolving url() through the world home', () => {
    const st = qssStyle(
      {
        bg: '#102030',
        bg_a: 128,
        fg: '#ffffff',
        border: { w: 2, style: 'solid', color: '#ff0000', radius: 4 },
        css: {
          'background-image': 'url("img/x.png")',
          'font-weight': 'bold',
          'border-image': 'url(missing.png)',
        },
      },
      (p) => (p === 'img/x.png' ? 'data:image/png;base64,AAAA' : undefined),
    ) as Record<string, string>;
    expect(st.backgroundColor).toBe('rgba(16, 32, 48, 0.5019607843137255)');
    expect(st.color).toBe('#ffffff');
    expect(st.border).toBe('2px solid #ff0000');
    expect(st.borderRadius).toBe('4px');
    expect(st.backgroundImage).toBe('url("data:image/png;base64,AAAA")');
    expect(st.fontWeight).toBe('bold');
    expect(st.borderImage).toBe('none');
    expect(cssUrls('url(a.png), url("b.png")')).toEqual(['a.png', 'b.png']);
    expect(placeStyle({ x: '10px', y: '20px', w: '30px', h: '40px' })).toMatchObject({
      position: 'absolute',
      left: '10px',
      top: '20px',
      width: '30px',
      height: '40px',
    });
  });

  it('maps keys to Qt codes and modifiers', () => {
    const k = (key: string, more: Record<string, unknown> = {}) =>
      qtKeyOf({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...more });
    expect(k('F1')).toEqual({ code: 0x01000030, mods: 0, text: '' });
    expect(k('F12', { shiftKey: true })).toEqual({ code: 0x0100003b, mods: ModShift, text: '' });
    expect(k('8', { location: 3, code: 'Numpad8' })).toEqual({ code: 0x38, mods: ModKeypad, text: '8' });
    expect(k('∂', { altKey: true, code: 'KeyD' })).toEqual({ code: 0x44, mods: ModAlt, text: '' });
    expect(k('a')).toBeNull();
    const alt = { key: 'f', code: 'KeyF', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(mudletTakes(qtKeyOf(alt)!, alt, true)).toBe(false); // Alt+F opens the File menu
    expect(mudletTakes(qtKeyOf(alt)!, alt, false)).toBe(true);
  });

  it('maps any key and offers it only when a binding of the session takes it', () => {
    const k = (key: string, more: Record<string, unknown> = {}) =>
      qtKeyAny({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...more });
    expect(k('ArrowUp')).toEqual({ code: 0x01000013, mods: 0, text: '' });
    expect(k('\u000b', { ctrlKey: true, code: 'KeyK' })).toEqual({ code: 0x4b, mods: ModControl, text: '' });
    expect(k('Tab', { shiftKey: true })).toEqual({ code: 0x01000002, mods: ModShift, text: '' });
    expect(k('a')).toEqual({ code: 0x41, mods: 0, text: '' });
    expect(k('F1')).toEqual({ code: 0x01000030, mods: 0, text: '' });
    expect(k('Shift', { shiftKey: true })).toBeNull();
    setMudletBindings('w', [[0x4b, ModControl]]);
    expect(isMudletBound('w', k('k', { ctrlKey: true, code: 'KeyK' })!)).toBe(true);
    expect(isMudletBound('w', k('k', { code: 'KeyK' })!)).toBe(false);
    expect(isMudletBound('other', k('k', { ctrlKey: true, code: 'KeyK' })!)).toBe(false);
    setMudletBindings('w', []);
    expect(isMudletBound('w', k('k', { ctrlKey: true, code: 'KeyK' })!)).toBe(false);
  });
});

describe('Mudlet links in the output', () => {
  it('turns a mudlet link span into an action that runs through MudletLink', () => {
    const runs = spansToRuns(
      [{ s: 'press me', link: 'mudlet:3', linkKind: 'mudlet' }],
      { fg: '#ccc', bg: '#000', palette: [] } as never,
      {} as never,
    );
    expect(runs[0].action).toEqual({ kind: 'mudlet', text: 'mudlet:3' });
    const mudletLink = vi.fn(async () => undefined);
    useUi.setState({ engine: fakeEngine({ mudletLink }) });
    activateLink('mudlet', 'mudlet:3');
    expect(mudletLink).toHaveBeenCalledWith(W, 'mudlet:3', 0);
  });
});

describe('Mudlet windows', () => {
  it('leaves Mudlet windows out of the generic model renderer', () => {
    expect(isMudletWindow('mudlet')).toBe(true);
    expect(isMudletWindow('mudlet:chat')).toBe(true);
    expect(isMudletWindow('vitals')).toBe(false);
    const l = layout([
      { window: 'mudlet', tree: 't-main' },
      { window: 'vitals', tree: 't-v', surface: 'dock' },
    ]);
    expect(modelWindows(l).map((p) => p.window)).toEqual(['vitals']);
  });

  it('draws the layer over the output: labels at their px places with their style and runs, events back with Mudlet mouse values', async () => {
    const activate = vi.fn(async () => undefined);
    useUi.setState({ engine: fakeEngine({ activate }) });
    const label: Node = {
      id: 'w:hp',
      widget: 'label',
      layout: { x: '10px', y: '20px', w: '100px', h: '30px' },
      props: {
        style: { bg: '#003300', css: { color: '#00ff00' } },
        hover: { bg: '#006600' },
        runs: [
          [
            { t: 'HP ', b: true },
            { t: '100', fg: '#ff0000' },
          ],
        ],
        valign: 'middle',
        click: true,
      },
      on: { click: { callback: 'label:hp:click' }, wheel: { callback: 'label:hp:wheel' } },
    };
    const deco: Node = {
      id: 'w:deco',
      widget: 'label',
      layout: { x: '0px', y: '0px', w: '5px', h: '5px' },
      props: { style: { bg: '#123456' } },
    };
    const con: Node = {
      id: 'w:chat',
      widget: 'console',
      layout: { x: '0px', y: '100px', w: '200px', h: '50px' },
      props: { lines: [[{ t: 'hello', fg: '#abcdef' }]], bg: '#000000', follow: true },
    };
    const cmd: Node = {
      id: 'w:cmd',
      widget: 'cmdline',
      layout: { x: '0px', y: '160px', w: '200px', h: '20px' },
      props: { target: 'cmd' },
      on: { submit: { callback: 'cmdline:cmd:submit' } },
    };
    act(() => {
      useModel.getState().load({
        snapshot: {
          trees: [
            layerTree([deco, label, con, cmd], {
              inset: { top: 40, right: 0, bottom: 10, left: 0 },
              bg: '#222222',
            }),
          ],
        },
        layouts: [layout([{ window: 'mudlet', tree: 't-main' }])],
      });
    });
    function Inset() {
      const st = useMudletInsetStyle(W);
      return <div data-testid="inset" style={st} />;
    }
    const { container } = render(
      <>
        <Inset />
        <MudletOverlay session={W} />
      </>,
    );
    expect(screen.getByTestId('inset').style.paddingTop).toBe('40px');
    const el = container.querySelector<HTMLElement>('[data-node="w:hp"]')!;
    expect(el.style.left).toBe('10px');
    expect(el.style.width).toBe('100px');
    expect(el.style.color).toBe('rgb(0, 255, 0)');
    expect(el.style.backgroundColor).toBe('rgb(0, 51, 0)');
    expect(el.style.pointerEvents).toBe('auto');
    expect(container.querySelector<HTMLElement>('[data-node="w:deco"]')!.style.pointerEvents).toBe('none');
    expect(el.textContent).toBe('HP 100');
    fireEvent.mouseEnter(el);
    expect(el.style.backgroundColor).toBe('rgb(0, 102, 0)');
    fireEvent.mouseDown(el, { button: 2, clientX: 15, clientY: 26 });
    expect(activate).toHaveBeenCalledWith(W, {
      tree: 't-main',
      node: 'w:hp',
      event: 'click',
      window: 'mudlet',
      value: { x: 15, y: 26, globalX: 15, globalY: 26, button: 'RightButton' },
    });
    fireEvent.wheel(el, { deltaY: 120 });
    expect(activate).toHaveBeenLastCalledWith(
      W,
      expect.objectContaining({ event: 'wheel', value: expect.objectContaining({ angleDeltaY: -120 }) }),
    );
    expect(container.querySelector('[data-node="w:chat"]')!.textContent).toBe('hello');
    const input = container.querySelector<HTMLInputElement>('[data-node="w:cmd"]')!;
    await userEvent.type(input, 'say hi{Enter}');
    expect(activate).toHaveBeenLastCalledWith(W, {
      tree: 't-main',
      node: 'w:cmd',
      event: 'submit',
      window: 'mudlet',
      value: 'say hi',
    });
  });

  it('docks user windows and toolbars around the main view', () => {
    const activate = vi.fn(async () => undefined);
    useUi.setState({ engine: fakeEngine({ activate }) });
    const userRoot: Node = {
      id: 'layer',
      widget: 'layer',
      children: [
        {
          id: 'w:chat',
          widget: 'console',
          layout: { x: '0', y: '0', w: '100%', h: '100%' },
          props: { lines: [[{ t: 'chat line' }]] },
        },
      ],
    };
    const bar: Node = {
      id: 'bar',
      widget: 'row',
      children: [
        {
          id: 'b7',
          widget: 'button',
          props: { text: 'North' },
          on: { click: { callback: 'button:7:click' } },
        },
      ],
    };
    act(() => {
      useModel.getState().load({
        snapshot: {
          trees: [
            {
              id: 't-chat',
              owner: `mudlet:${W}`,
              session: W,
              surface: { kind: 'window' },
              seq: 1,
              root: userRoot,
            },
            { id: 't-bar', owner: `mudlet:${W}`, session: W, surface: { kind: 'window' }, seq: 1, root: bar },
          ],
        },
        layouts: [
          layout([
            { window: 'mudlet:chat', tree: 't-chat', surface: 'dock', box: { X: 70, Y: 0, W: 30, H: 40 } },
            {
              window: 'mudlet:toolbar:Moves#3',
              tree: 't-bar',
              surface: 'dock',
              box: { X: 0, Y: 0, W: 100, H: 2 },
            },
          ]),
        ],
      });
    });
    const { container } = render(
      <MudletFrame session={W}>
        <div data-testid="main">game text</div>
      </MudletFrame>,
    );
    const right = container.querySelector('.ml-dock-right')!;
    expect(right.textContent).toContain('chat line');
    expect((right.firstChild as HTMLElement).style.width).toBe('240px');
    const north = screen.getByRole('button', { name: 'North' });
    expect(container.querySelector('.ml-dock-top')!.contains(north)).toBe(true);
    fireEvent.click(north);
    expect(activate).toHaveBeenCalledWith(W, {
      tree: 't-bar',
      node: 'b7',
      event: 'click',
      window: 'mudlet:toolbar:Moves#3',
    });
    expect(screen.getByTestId('main')).toBeTruthy();
  });
});

describe('packages', () => {
  it('asks before an install: unsigned, where from, size and sha256; Yes answers the engine', async () => {
    const engine = new MockEngine();
    const answer = vi.spyOn(engine, 'answerPackageConsent');
    useUi.setState({ engine });
    render(<PackageConsentHost />);
    let done: Promise<string> | undefined;
    act(() => {
      done = engine.packageInstall(W, '/tmp/GUIFlex.mpackage');
    });
    const dlg = await screen.findByTestId('package-consent');
    expect(dlg.textContent).toMatch(/not signed/);
    expect(dlg.textContent).toContain('/tmp/GUIFlex.mpackage');
    expect(dlg.textContent).toContain('1.0 KiB');
    expect(dlg.textContent).toContain('0'.repeat(64));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, install it' }));
    expect(answer).toHaveBeenCalledWith(1, true);
    await expect(done).resolves.toMatch(/installed/);
    expect(screen.queryByTestId('package-consent')).toBeNull();
  });

  it('lists the whole library app-wide: client extensions, the built-in, and a world package with where it is active', async () => {
    const engine = new MockEngine();
    useUi.setState({ engine });
    usePkgNav.setState({ world: '', selected: '' });
    void engine.packageInstall(W, 'echo');
    await waitFor(() => expect(engine.mudlet.pending()).toHaveLength(1));
    await engine.answerPackageConsent(engine.mudlet.pending()[0].id, true);
    render(<PackageManager />);
    const row = await screen.findByTestId('pkg-row-echo');
    expect(row.textContent).toContain('Mudlet');
    expect(row.textContent).toContain(W);
    expect(row.textContent).toContain('Running');
    const ui = screen.getByTestId('pkg-row-demo-ext');
    expect(ui.textContent).toMatch(/Built-in/);
    expect(ui.textContent).toMatch(/client-wide/i);
    expect(screen.getByTestId('pkg-row-notes-ext').textContent).toMatch(/client-wide/i);
    // the old per-world title is gone
    expect(screen.queryByText(/Package Manager ·/)).toBeNull();
    // filters: client-wide only
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'client');
    expect(screen.queryByTestId('pkg-row-echo')).toBeNull();
    expect(screen.getByTestId('pkg-row-notes-ext')).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'all');
    await userEvent.click(screen.getByRole('button', { name: /Install from…/ }));
    expect(screen.getByTestId('pkg-install-where').textContent).toMatch(/Installs on this computer/);
  });

  it('a package’s page: deactivate and activate per world, suspend and resume, auto-add rule, uninstall here only or everywhere', async () => {
    const engine = new MockEngine();
    useUi.setState({ engine });
    usePkgNav.setState({ world: '', selected: '' });
    void engine.packageInstall(W, 'echo');
    await waitFor(() => expect(engine.mudlet.pending()).toHaveLength(1));
    await engine.answerPackageConsent(engine.mudlet.pending()[0].id, true);
    engine.mudlet.libraryOp({ op: 'activate', id: 'echo', world: 'Nexus' });
    const op = vi.spyOn(engine, 'libraryOp');
    // the pane's "Manage..." opens the full page of the package (PackageDetails, part "all")
    usePkgNav.setState({ world: '', selected: 'echo' });
    render(<PackageManager />);
    expect(await screen.findByTestId('pkg-details')).toBeTruthy();
    expect(screen.getByTestId('pkg-where-active').textContent).toMatch(/mud, Nexus|Nexus, mud/);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active in Nexus' }));
    expect(op).toHaveBeenCalledWith({ op: 'deactivate', id: 'echo', world: 'Nexus' });
    await waitFor(() => expect(screen.getByTestId('pkg-world-Nexus').textContent).toContain('not active'));
    await userEvent.click(screen.getByRole('button', { name: 'Suspend everywhere' }));
    await waitFor(() => expect(screen.getByTestId('pkg-state').textContent).toBe('Switched off'));
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(screen.getByTestId('pkg-state').textContent).toBe('Running'));
    await userEvent.click(screen.getByRole('radio', { name: /Worlds of these game types/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Game types' }), 'pennmush, mush');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(op).toHaveBeenCalledWith({ op: 'autoadd', id: 'echo', arg: 'pennmush,mush' });
    await waitFor(() => expect(screen.getByTestId('pkg-where-active').textContent).toContain('rule:'));
    // here only
    await userEvent.click(screen.getByRole('button', { name: 'Remove from mud' }));
    await userEvent.click(
      within(screen.getByTestId('pkg-ask')).getByRole('button', { name: 'Remove from mud' }),
    );
    expect(op).toHaveBeenCalledWith({ op: 'remove', id: 'echo', world: W });
    // everywhere
    await userEvent.click(screen.getByRole('button', { name: 'Uninstall…' }));
    expect(screen.getByTestId('pkg-ask').textContent).toMatch(/everywhere/);
    await userEvent.click(screen.getByRole('button', { name: 'Uninstall everywhere' }));
    expect(op).toHaveBeenCalledWith({ op: 'uninstall', id: 'echo', keepData: true });
    await waitFor(() => expect(screen.queryByTestId('pkg-details')).toBeNull());
    expect(screen.queryByTestId('pkg-row-echo')).toBeNull();
  });

  it('running a world package client-wide goes through the client-level prompt', async () => {
    const engine = new MockEngine();
    useUi.setState({ engine });
    void engine.packageInstall(W, 'echo');
    await waitFor(() => expect(engine.mudlet.pending()).toHaveLength(1));
    await engine.answerPackageConsent(engine.mudlet.pending()[0].id, true);
    const op = vi.spyOn(engine, 'libraryOp');
    usePkgNav.setState({ world: '', selected: 'echo' });
    render(<PackageManager />);
    await userEvent.click(await screen.findByRole('button', { name: 'Run client-wide…' }));
    const prompt = await screen.findByTestId('client-prompt');
    expect(prompt.textContent).toMatch(/EVERY world/);
    const run = screen.getByRole('button', { name: 'Run client-wide' });
    expect((run as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(within(prompt).getByRole('checkbox'));
    await userEvent.click(run);
    expect(op).toHaveBeenCalledWith({ op: 'scope', id: 'echo', arg: 'global', approved: true });
    // Rescope activates it client-wide itself: no separate global-on
    expect(op).not.toHaveBeenCalledWith({ op: 'global-on', id: 'echo' });
    usePkgNav.setState({ world: '', selected: '' });
  });

  it('an attached world’s packages install on this computer; a relay’s own are read only with Install on this computer', async () => {
    const engine = new MockEngine();
    const A = '@q/live';
    engine.mudlet.relay.set(A, [
      {
        name: 'GUIFlex',
        title: 'GUIFlex',
        kind: 'mudlet',
        origin: 'mudlet-repo',
        source: 'GUIFlex',
        path: '/x',
        enabled: true,
        grants: [],
        running: {},
      },
    ]);
    engine.oldAttached.set(A, [
      {
        name: 'echo',
        title: 'echo',
        kind: 'mudlet',
        origin: 'mudlet-repo',
        source: 'echo',
        path: '/y',
        enabled: true,
        grants: [],
        running: {},
      },
    ]);
    const old = vi.spyOn(engine, 'installOldPackageHere');
    const here = vi.spyOn(engine, 'installRelayPackageHere');
    vi.spyOn(engine, 'packageWorlds').mockResolvedValue([W, A]);
    useUi.setState({ engine });
    usePkgNav.setState({ world: A, selected: '' });
    useSessions.setState({ fg: A });
    render(<PackageManager />);
    await userEvent.click(await screen.findByRole('button', { name: /Install from…/ }));
    await waitFor(() =>
      expect(screen.getByTestId('pkg-install-where').textContent).toMatch(
        /Installs on this computer for world @q\/live/,
      ),
    );
    const relay = await screen.findByTestId('pkg-relay');
    expect(relay.textContent).toMatch(/Runs on nexus: manage it there/);
    expect(screen.queryByRole('button', { name: /Move to/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Link a folder/ })).toBeTruthy();
    const guiflex = within(relay)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('GUIFlex'))!;
    await userEvent.click(within(guiflex).getByRole('button', { name: 'Install on this computer' }));
    expect(here).toHaveBeenCalledWith(A, 'GUIFlex');
    await waitFor(() => expect(engine.mudlet.pending()).toHaveLength(1));
    await engine.answerPackageConsent(engine.mudlet.pending()[0].id, true);
    await waitFor(async () => expect(await engine.packages(A)).toHaveLength(1));
    const lib = await engine.library();
    const g = lib.find((p) => p.id === 'GUIFlex');
    // an attached world's packages run on this computer (25 5.3): it runs like any other world
    expect(g?.worlds[0].state).toBe('running');
    expect(g?.worlds[0].why).toBeUndefined();
    // a package an earlier version installed under the world's old id moves to its key here
    const oldSec = await screen.findByTestId('pkg-old-attached');
    expect(oldSec.textContent).toMatch(/earlier version/);
    await userEvent.click(within(oldSec).getByRole('button', { name: 'Install on this computer' }));
    expect(old).toHaveBeenCalledWith(A, 'echo');
    usePkgNav.setState({ world: '', selected: '' });
    useSessions.setState({ fg: W });
  });

  it('the World manager’s Packages section: order, exclude a client-wide extension, add another world’s game package after the notice', async () => {
    const engine = new MockEngine();
    useUi.setState({ engine });
    for (const n of ['echo', 'GUIFlex']) {
      void engine.packageInstall(W, n);
      await waitFor(() => expect(engine.mudlet.pending()).toHaveLength(1));
      await engine.answerPackageConsent(engine.mudlet.pending()[0].id, true);
    }
    engine.mudlet.addGamePackage('Nexus', 'nexus-ui');
    const op = vi.spyOn(engine, 'libraryOp');
    render(<WorldPackagesSection worldId={W} />);
    const sec = await screen.findByTestId('wm-packages');
    await waitFor(() => expect(within(sec).getAllByRole('row')).toHaveLength(3));
    await userEvent.click(screen.getByRole('button', { name: 'Move GUIFlex up' }));
    expect(op).toHaveBeenCalledWith({ op: 'order', id: 'GUIFlex', pos: 1, world: W });
    await waitFor(() => expect(within(sec).getAllByRole('row')[1].textContent).toContain('GUIFlex'));
    expect(screen.getByTestId('wm-shared-demo-ext').textContent).toContain('demo-ext');
    await userEvent.click(
      within(screen.getByTestId('wm-shared-notes-ext')).getByRole('button', { name: 'Exclude this world' }),
    );
    expect(op).toHaveBeenCalledWith({ op: 'global-exclude', id: 'notes-ext', world: W });
    await waitFor(() =>
      expect(screen.getByTestId('wm-shared-notes-ext').textContent).toContain('Include this world again'),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add a package…' }));
    expect(await screen.findByText(/delivered by the game of world Nexus/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'nexus-ui' }));
    expect((await screen.findByTestId('adoption-notice')).textContent).toMatch(/may not work here/);
    await userEvent.click(screen.getByRole('button', { name: 'Add it anyway' }));
    expect(op).toHaveBeenCalledWith({ op: 'activate', id: 'nexus-ui', world: W });
    await waitFor(() => expect(screen.getByTestId('wm-pkg-nexus-ui').textContent).toMatch(/from Nexus/));
  });

  it('browses Mudlet’s repository, searches it and installs from it', async () => {
    const engine = new MockEngine();
    const install = vi.spyOn(engine, 'packageInstall').mockResolvedValue('% installed');
    useUi.setState({ engine });
    render(<MudletRepoBrowser />);
    await screen.findByText('GUIFlex');
    await userEvent.type(screen.getByRole('searchbox'), 'geyser');
    expect(screen.queryByText('Echo')).toBeNull();
    expect(screen.getByText('packages.mudlet.org/packages/guiflex')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Install GUIFlex' }));
    expect(install).toHaveBeenCalledWith(W, 'GUIFlex', 'mudlet-repo');
  });
});

// The dock frame of the WaypointMU Client (waypointmu docs/design/19): drop targets, pixel sizes to
// cells, float boxes, attention marks and ^X a, the ui_place pending notice, the panel menu, the
// hint settings kept by the engine (state.json), and popped-out panels left out of the frame.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { dragBox, dropAt, edgeFrac, fracArg, oldestFlag, pxToCells, sizeLabel } from '@common/model/dock';
import { DockFrame, modelWindows } from '@common/model/ModelWindows';
import { panelMenus } from '@common/model/PanelMenu';
import { attentionNotice } from '@common/devtools/HintStrip';
import { hintSettingsOf, loadHintSettings, useHints } from '@common/devtools/hints';
import { focusRing, useDevTools } from '@common/devtools/store';
import { winnav } from '@common/devtools/winnav';
import { useModel } from '@common/model/store';
import type { Layout } from '@common/model/types';
import type { PanelView } from '@common/api/types';
import { useSessions, useUi } from '@common/state/stores';
import { MockEngine } from '@common/api/mock';

const tree = (id: string, text: string) => ({
  id,
  source: '',
  surface: { kind: 'panel', title: text },
  root: { id: 'root', widget: 'label', props: { text } },
});

const layout = (): Layout =>
  ({
    session: 'w',
    head: { id: 'gui', front: 'gui', w: 100, h: 40, screen: 'main' },
    arrange: {
      head: 'gui',
      screen: 'main',
      frame: { X: 0, Y: 0, W: 100, H: 40 },
      content: { X: 0, Y: 0, W: 100, H: 40 },
      windows: [
        { window: 'console', surface: 'tile', box: { X: 0, Y: 0, W: 70, H: 40 }, layer: 0, z: 0 },
        { window: 'notes', surface: 'dock', edge: 'right', box: { X: 70, Y: 0, W: 30, H: 40 }, layer: 0, z: 1 },
        { window: 'map', surface: 'float', box: { X: 10, Y: 4, W: 40, H: 20 }, layer: 1, z: 2 },
      ],
    },
    trees: { notes: 't1', map: 't2' },
    titles: { notes: 'Notes', map: 'Map' },
    owners: { notes: 'engine', map: 'pkg:nexus' },
    theme: {},
    state: 'normal',
  }) as unknown as Layout;

const pv = (window: string, extra: Partial<PanelView> = {}): PanelView => ({
  window,
  key: `user/${window}`,
  owner: 'engine',
  title: window,
  state: 'shown',
  ...extra,
});

describe('dock geometry', () => {
  it('finds drop targets: titles first, then edge bands, then the centre', () => {
    const f = { left: 0, top: 0, width: 1000, height: 500 };
    expect(dropAt(f, 50, 250)).toEqual({ op: 'dock', edge: 'left' });
    expect(dropAt(f, 990, 250)).toEqual({ op: 'dock', edge: 'right' });
    expect(dropAt(f, 500, 10)).toEqual({ op: 'dock', edge: 'top' });
    expect(dropAt(f, 500, 490)).toEqual({ op: 'dock', edge: 'bottom' });
    expect(dropAt(f, 500, 250)).toEqual({ op: 'float' });
    expect(dropAt(f, 250, 250)).toBeNull(); // between the targets: cancel
    expect(dropAt(f, 1200, 250)).toBeNull();
    const titles = [{ window: 'notes', rect: { left: 900, top: 0, width: 100, height: 20 } }];
    expect(dropAt(f, 950, 10, titles)).toEqual({ op: 'tab', window: 'notes' });
  });

  it('turns pixels into cells, edges into fractions, and keeps floats inside the window', () => {
    expect(pxToCells(300, 1000, 100)).toBe(30);
    expect(sizeLabel('right', 30, 0.3)).toBe('30 cols · 30%');
    expect(sizeLabel('top', 8, 0.2)).toBe('8 rows · 20%');
    const l = layout();
    expect(edgeFrac(l, modelWindows(l), 'right')).toBeCloseTo(0.3);
    expect(fracArg({ X: 0.9, Y: -0.2, W: 0.4, H: 0.5 })).toBe('0.6000,0.0000,0.4000,0.5000');
    expect(dragBox({ X: 0.1, Y: 0.1, W: 0.4, H: 0.4 }, 0.1, 0.05)).toEqual({ X: 0.2, Y: 0.15000000000000002, W: 0.4, H: 0.4 });
    const r = dragBox({ X: 0.1, Y: 0.1, W: 0.4, H: 0.4 }, 0.1, 0, 'w');
    expect(r.X).toBeCloseTo(0.2);
    expect(r.W).toBeCloseTo(0.3);
    expect(dragBox({ X: 0.1, Y: 0.1, W: 0.4, H: 0.4 }, -1, -1, 'se').W).toBe(0.05);
  });

  it('^X a goes to the oldest request (or pending panel) before any activity', () => {
    const ps = [
      pv('chat', { attention: 'activity', since: 1 }),
      pv('map', { attention: 'request', since: 5 }),
      pv('radar', { state: 'pending' }),
    ];
    expect(oldestFlag(ps)?.window).toBe('radar');
    expect(oldestFlag(ps.slice(0, 2))?.window).toBe('map');
    expect(oldestFlag([pv('x')])).toBeUndefined();
  });
});

describe('dock frame', () => {
  let engine: MockEngine;
  beforeEach(() => {
    engine = new MockEngine();
    useUi.setState({ engine } as never);
    useSessions.setState({ fg: 'w' } as never);
    useModel.setState({
      layouts: { w: layout() },
      trees: [tree('t1', 'NOTES BODY'), tree('t2', 'MAP BODY')] as never,
      panels: {},
      popped: [],
    });
    useDevTools.setState({ open: false, popped: false, focus: 'world', arrangeWin: '', pending: null, hints: false, menu: false });
    useHints.setState({ mode: 'auto', off: {}, prefix: false, drag: '' });
  });

  it('docks panels around the output and floats a free box; resize handles only on floats', () => {
    const { container } = render(<DockFrame session="w" activate={() => undefined} main={<div>OUTPUT</div>} />);
    expect(screen.getByText('OUTPUT')).toBeInTheDocument();
    const right = container.querySelector('.mw-edge-right') as HTMLElement;
    expect(right.style.width).toBe('30%');
    expect(right.textContent).toContain('NOTES BODY');
    const map = container.querySelector('[data-window="map"]') as HTMLElement;
    expect(map.style.left).toBe('10%');
    expect(map.style.top).toBe('10%');
    expect(map.style.width).toBe('40%');
    expect(map.querySelectorAll('.mw-handle')).toHaveLength(8);
    expect(container.querySelector('[data-window="notes"] .mw-handle')).toBeNull();
    expect(screen.getByRole('separator', { name: 'Resize the right dock' })).toBeInTheDocument();
  });

  it('double-clicking a divider resets its edge to 25%', async () => {
    render(<DockFrame session="w" activate={() => undefined} main={null} />);
    await userEvent.dblClick(screen.getByRole('separator', { name: 'Resize the right dock' }));
    expect(engine.places.at(-1)).toEqual({ session: 'w', window: 'notes', op: 'depth', arg: '25' });
  });

  it("draws each window's chrome and honours a lock (WindowSpec.Chrome, Movable, Resizable)", () => {
    useModel.setState({ panels: { w: [pv('map', { chrome: 'border' }), pv('notes', { fixed: true })] } });
    const { container, unmount } = render(<DockFrame session="w" activate={() => undefined} main={null} />);
    const map = container.querySelector('[data-window="map"]') as HTMLElement;
    expect(map.querySelector('.mw-window-title')).toBeNull(); // border: edges only
    expect(map.querySelectorAll('.mw-handle')).toHaveLength(8);
    const notes = container.querySelector('[data-window="notes"]') as HTMLElement;
    expect(notes.querySelector('[aria-label="Dock left"]')).toBeNull(); // locked: not movable
    expect(notes.querySelector('[aria-label="Hide"]')).not.toBeNull();
    unmount();
    useModel.setState({ panels: { w: [pv('map', { chrome: 'none' })] } });
    const r2 = render(<DockFrame session="w" activate={() => undefined} main={null} />);
    const map2 = r2.container.querySelector('[data-window="map"]') as HTMLElement;
    expect(map2.querySelector('.mw-window-title')).toBeNull();
    // bare: the client still gives a close button and one resize corner, unless the window may not be resized
    expect(map2.querySelectorAll('.mw-handle')).toHaveLength(1);
    expect(map2.querySelector('.mw-bare-close')).not.toBeNull();
    r2.unmount();
    useModel.setState({ panels: { w: [pv('map', { chrome: 'none', noResize: true })] } });
    const r3 = render(<DockFrame session="w" activate={() => undefined} main={null} />);
    expect(r3.container.querySelectorAll('[data-window="map"] .mw-handle')).toHaveLength(0);
    r3.unmount();
    useModel.setState({ panels: { w: [pv('map', { chrome: 'title', noResize: true })] } });
    const r4 = render(<DockFrame session="w" activate={() => undefined} main={null} />);
    expect(r4.container.querySelectorAll('[data-window="map"] .mw-handle')).toHaveLength(0);
  });

  it("a float's resize goes to the window manager's gesture model first, then places it itself", async () => {
    const { container } = render(<DockFrame session="w" activate={() => undefined} main={null} />);
    const se = container.querySelector('[data-window="map"] .mw-handle-se') as HTMLElement;
    const frame = container.querySelector('.dock-frame') as HTMLElement;
    frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 400, right: 1000, bottom: 400, x: 0, y: 0, toJSON: () => ({}) });
    await act(async () => {
      se.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 500, clientY: 240, button: 0 }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 600, clientY: 280 }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 600, clientY: 280 }));
    });
    expect(engine.drags.at(-1)).toEqual({ session: 'w', window: 'map', zone: 'se', dx: 10, dy: 4 });
    await act(async () => undefined);
    expect(engine.places.at(-1)?.op).toBe('float'); // the mock refuses: the window placed it
  });

  it('a float let go at an edge docks there, unless Ctrl (or Alt) is held: then it floats where it is dropped', async () => {
    const { container } = render(<DockFrame session="w" activate={() => undefined} main={null} />);
    const title = container.querySelector('[data-window="map"] .mw-window-title') as HTMLElement;
    const frame = container.querySelector('.dock-frame') as HTMLElement;
    frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 400, right: 1000, bottom: 400, x: 0, y: 0, toJSON: () => ({}) });
    const dragTo = async (mods: { ctrlKey?: boolean; altKey?: boolean }): Promise<void> => {
      await act(async () => {
        title.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 60, button: 0 }));
      });
      await act(async () => {
        window.dispatchEvent(new MouseEvent('pointermove', { clientX: 980, clientY: 200, ...mods }));
      });
      await act(async () => {
        window.dispatchEvent(new MouseEvent('pointerup', { clientX: 980, clientY: 200, ...mods }));
      });
    };
    engine.places.length = 0;
    engine.drags.length = 0;
    await dragTo({});
    expect(engine.places.at(-1)).toMatchObject({ window: 'map', op: 'dock', arg: 'right' });
    for (const mods of [{ ctrlKey: true }, { altKey: true }]) {
      engine.places.length = 0;
      engine.drags.length = 0;
      await dragTo(mods);
      await act(async () => undefined);
      expect(engine.places.some((p) => p.op === 'dock' || p.op === 'tab')).toBe(false);
      expect(engine.drags.at(-1)).toMatchObject({ window: 'map', zone: 'title' }); // moved, as a float
    }
  });

  it('marks attention after titles and puts the oldest in the notice strip', () => {
    act(() =>
      useModel.getState().setPanels({
        session: 'w',
        panels: [pv('notes', { attention: 'activity', count: 3, since: 2 }), pv('map', { attention: 'urgent', attentionText: 'Map: under attack', since: 9 })],
      }),
    );
    render(<DockFrame session="w" activate={() => undefined} main={null} />);
    expect(screen.getByLabelText('new content')).toHaveTextContent('•');
    expect(screen.getByLabelText('Map: under attack')).toHaveTextContent('◆');
    expect(attentionNotice('w')).toBe('◆ Map: under attack');
    act(() => useModel.getState().setPanels({ session: 'w', panels: [pv('notes', { attention: 'activity', count: 3 })] }));
    expect(attentionNotice('w')).toBe('● notes 3');
  });

  it('^X a shows and focuses the flagged panel', () => {
    useModel.getState().setPanels({ session: 'w', panels: [pv('notes', { attention: 'request', since: 1 })] });
    expect(winnav('attention')).toBe(true);
    expect(useDevTools.getState().focus).toBe('win:notes');
  });

  it('lists pending panels with Show, Always for this package and Not now', async () => {
    act(() =>
      useModel.getState().setPanels({
        session: 'w',
        panels: [pv('radar', { owner: 'pkg:nexus', title: 'Radar', state: 'pending' })],
      }),
    );
    render(<DockFrame session="w" activate={() => undefined} main={null} />);
    expect(screen.getByRole('status', { name: 'Pending panels' })).toHaveTextContent('nexus: Radar wants to show');
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(engine.places.at(-1)).toEqual({ session: 'w', window: 'radar', op: 'show', arg: '' });
    await userEvent.click(screen.getByRole('button', { name: 'Always for this package' }));
    expect(engine.accepted).toEqual([{ session: 'w', owner: 'pkg:nexus', always: true }]);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('status', { name: 'Pending panels' })).toBeNull();
  });

  it('pops a panel out and leaves it out of the frame and the ring', async () => {
    render(<DockFrame session="w" activate={() => undefined} main={null} />);
    await userEvent.click(screen.getAllByRole('button', { name: 'Pop out' })[0]);
    expect(engine.popped[0]).toMatchObject({ session: 'w' });
    act(() => useModel.getState().setPopped({ session: 'w', window: 'notes', title: 'Notes' }, true));
    expect(modelWindows(useModel.getState().layouts.w).map((p) => p.window)).toEqual(['map']);
    expect(focusRing()).toEqual(['world', 'win:map']);
  });

  it('^X m opens the panel menu on a focused world panel', async () => {
    render(<DockFrame session="w" activate={() => undefined} main={null} />);
    winnav('goto', '2');
    await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(winnav('menu')).toBe(true);
    const bar = await screen.findByRole('menubar', { name: /menu$/ });
    expect(bar).toBeInTheDocument();
    const labels = panelMenus('w', 'notes', 'Notes').map((m) => m.label);
    expect(labels).toEqual(['Panel', 'Arrange', 'Layout']);
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('l'); // Arrange > Dock Left
    expect(engine.places.at(-1)).toMatchObject({ op: 'dock', arg: 'left' });
    expect(useDevTools.getState().menu).toBe(false);
  });

  it('keeps the hint settings through the engine (state.json), not the window storage', async () => {
    useHints.getState().setMode('off');
    useHints.getState().setCategory('emoji', false);
    await Promise.resolve();
    expect(await engine.hintSettings()).toEqual({ mode: 'off', categories: { emoji: false } });
    expect(hintSettingsOf('on', { a: true })).toEqual({ mode: 'on', categories: { a: false } });
    useHints.setState({ mode: 'auto', off: {} });
    await loadHintSettings(engine);
    expect(useHints.getState()).toMatchObject({ mode: 'off', off: { emoji: true } });
  });
});

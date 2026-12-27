// GMCP+ screens: the conversion to the renderer, the geometry rules, and the window around the
// player's text.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { convert, newIndex, toEvent, type GpModel, type GpNode } from '@packages/model-view/src/gplus';
import { hears } from '@packages/model-view/src/gplus/animate';
import { MockEngine } from '@common/api/mock';
import type { GplusView } from '@common/api/gplus';
import type { Settings } from '@common/api/types';
import { GplusFrame } from '@common/gplus/GplusFrame';
import { BarSlot } from '@common/gplus/barSlot';
import { dockSize, groups, inTextport, indexAt, tooSmall, playerPlaces, snap, textMinimum, textPlacement, zoneAt } from '@common/gplus/geometry';
import { MIN_LINES, inputPixels, storedHeight, withHeight } from '@common/lib/inputsize';
import { followGplus, useGplus } from '@common/gplus/store';
import { followPopouts } from '@common/gplus/popouts';
import { PoppedWidget } from '@common/gplus/PoppedWidget';
import { useUi } from '@common/state/stores';

const node = (n: Partial<GpNode>): GpNode => ({ id: 'main/x', widget: 'label', ...n });

describe('GMCP+ message triggers', () => {
  it('matches a name, or the names under a prefix, without regard to case', () => {
    expect(hears('show|gmcp:Space.Event.Hit', 'space.event.hit')).toBe(true);
    expect(hears('gmcp:Space.Event.*', 'Space.Event.Hit')).toBe(true);
    expect(hears('gmcp:Space.Event.*', 'Space.Event')).toBe(false);
    expect(hears('gmcp:Space.Event.Hit', 'Space.Event.Hits')).toBe(false);
    expect(hears('change', 'Space.Event.Hit')).toBe(false);
  });
});

describe('GMCP+ nodes for the renderer', () => {
  it('maps the core widgets and keeps row keys for events', () => {
    const ix = newIndex();
    const ctx = { frames: {}, scale: 1 };
    const out = convert(
      node({
        id: 'main/t',
        widget: 'table',
        events: ['select'],
        props: { rows: { '10': { name: 'b' }, '9': { name: 'a' } }, selectable: true },
      }),
      ctx,
      ix,
    );
    const rows = out.props!.rows as object[];
    expect(rows.map((r) => (r as { name: string }).name)).toEqual(['a', 'b']);
    expect(toEvent('main/t', 'select', rows[1], ix)).toMatchObject({ target: 'main/t', event: 'select', key: '10' });
    expect(convert(node({ widget: 'bar', props: { value: 4, max: 10, label: 'HP' } }), ctx, newIndex()).widget).toBe('gauge');
    expect(convert(node({ widget: 'hbox', children: [] }), ctx, newIndex()).widget).toBe('row');
  });

  it('offers nothing a disabled or unavailable control does', () => {
    const ix = newIndex();
    const out = convert(node({ id: 'b', widget: 'button', events: ['click'], disabled: true, props: { text: 'Fire' } }), { frames: {}, scale: 1 }, ix);
    expect(out.props!.enabled).toBe(false);
    expect(toEvent('b', 'click', undefined, ix)).toBeUndefined();
    expect(toEvent('b', 'drag', undefined, ix)).toBeUndefined();
  });

  it('drops the click areas the game does not serve', () => {
    const ix = newIndex();
    const frame = { viewBox: [0, 0, 10, 10], layers: [], boxes: {}, hits: [{ ref: 'a' }, { ref: 'b' }] };
    const out = convert(
      node({ id: 'd', widget: 'drawing', drawing: { package: 'p', art: 'x', target: 'd', hits: [{ ref: 'b', value: 'b', unavailable: 'no' }] } }),
      { frames: { d: frame }, scale: 1 },
      ix,
    );
    expect(out.props!.hits).toEqual([{ ref: 'a' }]);
    expect(toEvent('d', 'hit', { ref: 'a', key: 'k', x: 1, y: 2 }, ix)).toEqual({ target: 'd', event: 'click', ref: 'a', key: 'k', x: 1, y: 2 });
  });
});

describe('where things go', () => {
  const s = {} as Settings;
  it('places the text large unless the player says otherwise', () => {
    expect(textPlacement(s, 1200, 8)).toMatchObject({ side: 'left', share: 0.62, maxCols: 80 });
    expect(textPlacement(s, 800, 8)).toMatchObject({ side: 'stacked', share: 0.55 });
    expect(textPlacement({ ...s, gplusTextSide: 'right', gplusTextSize: 'compact' }, 800, 8, 'left')).toMatchObject({ side: 'right', share: 0.4 });
    expect(playerPlaces(s)).toBe(false);
    expect(playerPlaces({ ...s, gplusTextSide: 'stacked' })).toBe(true);
  });
  it('never lets a screen or dock make the text smaller than the chosen size', () => {
    const area = { w: 1400, h: 800 };
    expect(textMinimum(s, area, 80, 20, 8)).toEqual({ w: 504, h: 440 });
    // a raised input line raises the least the text may be, with eight lines of output over it
    expect(textMinimum({ ...s, gplusTextSize: 'compact' }, area, 400, 20, 8).h).toBe(576);
    const w = (extra = {}) => [[{ id: 'a', zone: 'bottom', ...extra } as never]];
    expect(dockSize(w({ h: 600 }), 'bottom', 800, 800 - 440)).toBeLessThanOrEqual(360);
    expect(dockSize(w({ h: 600 }), 'bottom', 800, 90)).toBe(90);
  });
  it("puts the text in the screen's textport, growing only as the player asks", () => {
    const port = { x: 200, y: 600, w: 1100, h: 160 };
    expect(inTextport(port, s, 800, 60, 20, false, 31)).toEqual(port);
    expect(inTextport(port, s, 800, 200, 20, false, 31)).toEqual({ x: 200, y: 480, w: 1100, h: 280 });
    expect(inTextport(port, { ...s, gplusTextSize: 'large' }, 800, 60, 20, false, 31).h).toBe(440);
    expect(inTextport(port, s, 800, 60, 20, true, 31).h).toBe(576);
    expect(tooSmall(1100, 120)).toBe(false);
    expect(tooSmall(250, 400)).toBe(true);
  });
  it('keeps the input size of each world', () => {
    let st = { inputHeight: 0, editorHeight: 240, fontSize: 14 } as Settings;
    expect(inputPixels(st, 'w-a')).toBeGreaterThanOrEqual(MIN_LINES * 20);
    st = withHeight(st, 'w-a', false, 200);
    st = withHeight(st, 'w-b', false, 60);
    st = withHeight(st, 'w-a', true, 300);
    expect([storedHeight(st, 'w-a', false), storedHeight(st, 'w-b', false), storedHeight(st, 'w-a', true)]).toEqual([200, 60, 300]);
    expect(storedHeight(st, 'w-new', false)).toBe(60);
  });
  it('snaps to 8 pixels, docks near an edge and groups tabs', () => {
    expect(snap(41)).toBe(40);
    const area = { x: 0, y: 0, w: 1000, h: 600 };
    expect(zoneAt(area, 10, 300)).toBe('left');
    expect(zoneAt(area, 990, 300)).toBe('right');
    expect(zoneAt(area, 500, 590)).toBe('bottom');
    expect(zoneAt(area, 500, 300)).toBe('float');
    expect(indexAt([10, 30], 20)).toBe(1);
    const w = (id: string, extra = {}) => ({ id, zone: 'left' as const, ...extra }) as never;
    const g = groups([w('a', { tab: 't' }), w('b'), w('c', { tab: 't' }), w('d', { window: true })], 'left');
    expect(g.map((x) => x.map((y) => y.id))).toEqual([['a', 'c'], ['b']]);
    expect(dockSize(g, 'left', 1000)).toBe(264);
    expect(dockSize([[w('a', { w: 900 })]], 'left', 1000)).toBe(320);
  });
});

const model = (extra: Partial<GpModel> = {}): GpModel => ({
  rev: 1,
  places: [],
  place: { kind: 'room', id: 'bar', label: 'The bar' },
  presentation: 'widgets',
  chosen: 'widgets',
  available: ['widgets', 'text'],
  textport: { supplied: true },
  widgets: [
    {
      id: 'health',
      package: 'p',
      name: 'Health',
      zone: 'left',
      style: 'plain',
      styles: [{ id: 'plain', name: 'Plain' }],
      titlebar: true,
      content: { id: 'w:health/go', widget: 'button', events: ['click'], props: { text: 'Heal' } },
    },
  ],
  notices: [{ id: 'log', name: 'Ship log', package: 'p' }],
  ...extra,
});

let mounts = 0;
function Text() {
  useEffect(() => {
    mounts++;
  }, []);
  return <textarea aria-label="input line" />;
}

describe('the window around the text', () => {
  let engine: MockEngine;
  let off: () => void;
  beforeEach(() => {
    mounts = 0;
    useGplus.getState().reset();
    engine = new MockEngine();
    engine.gplusShown = () => Promise.resolve(); // the frame's "can the player see it" report is not one of these calls
    useUi.setState({ engine });
    off = followGplus(engine);
  });
  afterEach(() => {
    cleanup();
    off();
  });
  const show = (v: Partial<GplusView>) => act(() => engine.gplusShow({ session: 's1', packages: ['p'], ...v }));

  it('adds screens around the same text element, and takes them away again', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    expect(screen.queryByRole('toolbar', { name: 'Layout controls' })).toBeNull();
    const input = screen.getByLabelText('input line');
    show({ model: model() });
    expect(screen.getByRole('region', { name: 'Health' })).toBeInTheDocument();
    expect(screen.getByLabelText('input line')).toBe(input);
    show({ model: undefined });
    expect(screen.queryByRole('region', { name: 'Health' })).toBeNull();
    expect(screen.getByLabelText('input line')).toBe(input);
    expect(mounts).toBe(1);
  });

  it('draws the bar once, in the workspace’s strip, in every view', () => {
    const strip = document.body.appendChild(document.createElement('div'));
    render(
      <BarSlot.Provider value={strip}>
        <GplusFrame session="s1">
          <Text />
        </GplusFrame>
      </BarSlot.Provider>,
    );
    for (const [i, presentation] of (['immersive', 'widgets', 'text'] as const).entries()) {
      show({ model: model({ rev: i + 1, presentation }) });
      const bar = screen.getByRole('toolbar', { name: 'Layout controls' });
      expect(strip).toContainElement(bar);
    }
    strip.remove();
  });

  it('reports clicks and offers, and never arranges by itself', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    show({ model: model() });
    show({ model: model({ rev: 2 }) });
    expect(engine.gplusCalls).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Heal' }));
    expect(engine.gplusCalls.pop()).toEqual(['activate', 's1', { target: 'w:health/go', event: 'click' }]);
    expect(screen.getByRole('img', { name: '1 new widget' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Never' }));
    expect(engine.gplusCalls.pop()).toEqual(['arrange', 's1', { op: 'never', id: 'log', on: true }]);
  });

  it("changes a widget from its menu and the Layout button's list", async () => {
    engine.gplusWidgets = [{ id: 'log', package: 'p', name: 'Ship log', zone: 'right', styles: [], style: '', chosen: false }];
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    show({ model: model() });
    fireEvent.click(screen.getByRole('button', { name: 'Health options' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Dock bottom' }));
    expect(engine.gplusCalls.pop()).toMatchObject(['arrange', 's1', { op: 'move', id: 'health', zone: 'bottom' }]);
    fireEvent.click(screen.getByRole('button', { name: /^Layout/ }));
    const panel = screen.getByRole('dialog', { name: 'Layout' });
    const box = await within(panel).findByRole('checkbox', { name: 'Ship log' });
    fireEvent.click(box);
    expect(engine.gplusCalls).toContainEqual(['arrange', 's1', { op: 'choose', id: 'log' }]);
    fireEvent.click(within(panel).getByRole('radio', { name: 'Text only' }));
    expect(engine.gplusCalls).toContainEqual(['arrange', 's1', { op: 'view', value: 'text' }]);
  });

  it('hides the widgets and shows them again, keeps the input usable and takes no focus', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    const input = screen.getByLabelText('input line');
    input.focus();
    show({ model: model() });
    expect(document.activeElement).toBe(input);
    // a press anywhere in a widget does not move the keyboard
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Heal' }))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole('region', { name: 'Health' }))).toBe(false);
    expect(fireEvent.mouseDown(input)).toBe(true);
    // there is no LOG control, and F3 is not the client's
    expect(screen.queryByRole('button', { name: /LOG/ })).toBeNull();
    expect(fireEvent.keyDown(window, { key: 'F3' })).toBe(true);
    // F4 hides the widgets: still mounted, so they come back as they were
    const health = screen.getByRole('region', { name: 'Health' });
    fireEvent.keyDown(window, { key: 'F4' });
    expect(document.querySelector('.gpf-area')).toHaveClass('gpf-away');
    expect(document.querySelector('.gpf-awayslot')).not.toBeNull();
    const textOnly = () => screen.getByRole('button', { name: 'Text Only' });
    const immersive = () => screen.getByRole('button', { name: 'Immersive View' });
    const widgets = () => screen.getByRole('button', { name: 'Widgets' });
    expect(textOnly()).toHaveAttribute('aria-pressed', 'true');
    expect(textOnly()).toHaveAttribute('title', 'Only the game text is shown (F4 brings the widgets back)');
    expect(screen.getByLabelText('input line')).toBe(input);
    // no immersive screen here: it says why and does nothing
    expect(immersive()).toHaveAttribute('aria-disabled', 'true');
    expect(immersive()).toHaveAttribute('title', 'This game offers no immersive screen here');
    fireEvent.click(immersive());
    fireEvent.click(textOnly());
    expect(engine.gplusCalls).toEqual([]);
    expect(document.querySelector('.gpf-away')).not.toBeNull();
    // in the text view the switch stays, with Text Only pressed
    show({ model: model({ rev: 3, presentation: 'text' }) });
    expect(textOnly()).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('.gpf-away')).toBeNull();
    // Widgets brings them back, without changing a view that is widgets already
    show({ model: model({ rev: 4 }) });
    expect(widgets()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(widgets());
    expect(document.querySelector('.gpf-away')).toBeNull();
    expect(engine.gplusCalls).toEqual([]);
    expect(widgets()).toHaveAttribute('aria-pressed', 'true');
    expect(textOnly()).toHaveAttribute('title', 'Hide the widgets (F4)');
    expect(screen.getByRole('region', { name: 'Health' })).toBeInTheDocument();
    expect(health).toBeDefined();
    expect(mounts).toBe(1);
  });

  it('ticks the widgets shown from the Widgets button of the widgets view', async () => {
    engine.gplusWidgets = [
      { id: 'health', package: 'p', name: 'Health', zone: 'right', styles: [], style: '', chosen: true },
      { id: 'log', package: 'p', name: 'Ship log', zone: 'right', styles: [], style: '', chosen: false },
    ];
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    const button = () => screen.getByRole('button', { name: 'Widgets' });
    const dialog = () => screen.queryByRole('dialog', { name: 'Widgets shown here' });
    show({ model: model() });
    expect(button()).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(button());
    const list = dialog()!;
    const log = await within(list).findByRole('checkbox', { name: 'Ship log' });
    expect(log).not.toBeChecked();
    expect(within(list).getByRole('checkbox', { name: 'Health' })).toBeChecked();
    fireEvent.click(log);
    fireEvent.click(within(list).getByRole('checkbox', { name: 'Health' }));
    expect(engine.gplusCalls).toEqual([
      ['arrange', 's1', { op: 'choose', id: 'log' }],
      ['arrange', 's1', { op: 'remove', id: 'health' }],
    ]);
    // still open after ticking
    expect(dialog()).not.toBeNull();
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(dialog()).toBeNull();
    // from the input line and back to it
    const input = screen.getByLabelText('input line');
    input.focus();
    fireEvent.click(button());
    await within(dialog()!).findByRole('checkbox', { name: 'Health' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(input);
    // outside the widgets view it is a plain button that switches to it
    show({ model: model({ rev: 2, presentation: 'immersive', available: ['immersive', 'widgets', 'text'] }) });
    expect(button()).not.toHaveAttribute('aria-haspopup');
    fireEvent.click(button());
    expect(engine.gplusCalls.pop()).toEqual(['arrange', 's1', { op: 'view', value: 'widgets' }]);
    expect(dialog()).toBeNull();
  });

  it('switches between the immersive view and text only', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    const available: GpModel['available'] = ['immersive', 'widgets', 'text'];
    const textOnly = () => screen.getByRole('button', { name: 'Text Only' });
    const immersive = () => screen.getByRole('button', { name: 'Immersive View' });
    show({ model: model({ available }) });
    expect(immersive()).toHaveAttribute('aria-pressed', 'false');
    expect(textOnly()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(textOnly());
    expect(textOnly()).toHaveAttribute('aria-pressed', 'true');
    expect(engine.gplusCalls).toEqual([]);
    // unhides, and sets this place to the immersive screen
    fireEvent.click(immersive());
    expect(document.querySelector('.gpf-away')).toBeNull();
    expect(engine.gplusCalls).toEqual([['arrange', 's1', { op: 'view', value: 'immersive' }]]);
    show({ model: model({ rev: 2, available, presentation: 'immersive' }) });
    expect(immersive()).toHaveAttribute('aria-pressed', 'true');
    // hidden and back without changing the view
    fireEvent.click(textOnly());
    fireEvent.click(immersive());
    expect(document.querySelector('.gpf-away')).toBeNull();
    expect(engine.gplusCalls).toHaveLength(1);
    // the text view chosen in Layout keeps the switch, so there is a way back
    show({ model: model({ rev: 3, available, presentation: 'text' }) });
    expect(textOnly()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(immersive());
    expect(engine.gplusCalls).toHaveLength(2);
  });

  it('offers only the views the engine lists, and no tabs for one', () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    const view = (name: string) => ({ package: 'g/p', name, title: name, active: false });
    show({ model: model({ presentation: 'immersive', nav: [view('helm')] }) });
    expect(screen.queryByRole('navigation', { name: 'Views' })).toBeNull();
    show({ model: model({ presentation: 'immersive', rev: 2, nav: [view('helm'), view('tactical')] }) });
    expect(screen.getByRole('navigation', { name: 'Views' }).querySelectorAll('button')).toHaveLength(2);
    // the widgets view has no screens to switch between
    show({ model: model({ presentation: 'widgets', rev: 3, nav: [view('helm'), view('tactical')] }) });
    expect(screen.queryByRole('navigation', { name: 'Views' })).toBeNull();
  });

  it("honours a screen's raised text", () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    show({ model: model({ presentation: 'immersive', textport: { supplied: true, expanded: true } }) });
    // the screen's controls stay in reach
    expect(screen.getByRole('region', { name: 'Health' })).toBeInTheDocument();
  });

  it('removes a widget with its ×, and Undo puts it back as it was', async () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    const w = { ...model().widgets![0]!, pinned: true, h: 160, collapsed: true };
    show({ model: model({ widgets: [w] }) });
    const x = screen.getByRole('button', { name: 'Remove Health' });
    expect(x.title).toContain('unpin');
    await act(async () => void fireEvent.click(x));
    expect(engine.gplusCalls.pop()).toEqual(['arrange', 's1', { op: 'remove', id: 'health' }]);
    show({ model: model({ rev: 2, widgets: [] }) });
    expect(screen.getByText('Removed Health —')).toBeInTheDocument();
    // not offered at another place, where it would be added instead
    show({ model: model({ rev: 3, widgets: [], place: { kind: 'room', id: 'deck' } }) });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    show({ model: model({ rev: 4, widgets: [] }) });
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    const ops = engine.gplusCalls.map((c) => c[2] as Record<string, unknown>);
    expect(ops.map((o) => o.op)).toEqual(['move', 'resize', 'options', 'pin']);
    expect(ops[0]).toMatchObject({ id: 'health', zone: 'left', index: 0 });
    expect(ops[2]).toMatchObject({ collapsed: true, titlebar: true, locked: false });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('has a × on each tab and without a title bar, disabled while locked', async () => {
    render(
      <GplusFrame session="s1">
        <Text />
      </GplusFrame>,
    );
    const w = model().widgets![0]!;
    const tabs = [
      { ...w, tab: 't', titlebar: false },
      { ...w, id: 'map', name: 'Map', tab: 't', locked: true },
    ];
    show({ model: model({ widgets: tabs }) });
    const locked = screen.getByRole('button', { name: 'Remove Map' });
    expect(locked).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(locked);
    expect(engine.gplusCalls).toEqual([]);
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove Health' })));
    expect(engine.gplusCalls.pop()).toEqual(['arrange', 's1', { op: 'remove', id: 'health' }]);
  });

  it('hides and shows the windows of popped-out widgets, without closing them', async () => {
    const stop = followPopouts(engine);
    const w = { ...model().widgets![0]!, window: true };
    await act(async () => void show({ model: model({ widgets: [w] }) }));
    expect(engine.popped.map((p) => p.window)).toEqual(['gplus:health']);
    await act(async () => useGplus.getState().toggleHidden('s1'));
    // data keeps coming while hidden
    await act(async () => void show({ model: model({ rev: 2, widgets: [w] }) }));
    await act(async () => useGplus.getState().toggleHidden('s1'));
    expect(engine.hides.map((h) => h.hidden)).toEqual([true, false]);
    expect(engine.popped).toHaveLength(1);
    stop();
  });

  it("removes a popped-out widget from the × of its window", async () => {
    const stop = followPopouts(engine);
    show({ model: model({ widgets: [{ ...model().widgets![0]!, window: true }] }) });
    const asked = vi.fn(async () => undefined);
    render(<PoppedWidget app={{ GplusState: async () => ({ session: 's1' }), GplusActivate: async () => undefined, GplusRemove: asked }} session="s1" widget="health" title="Health" />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Health' }));
    expect(asked).toHaveBeenCalled();
    await act(async () => void (engine as unknown as { emit(e: string, p: unknown): void }).emit('panel-remove', { session: 's1', window: 'gplus:health', title: 'Health' }));
    expect(engine.gplusCalls).toContainEqual(['arrange', 's1', { op: 'remove', id: 'health' }]);
    stop();
  });

  it('asks for the whole view when a picture is missing', async () => {
    const asked = vi.spyOn(engine, 'gplusState');
    show({ model: model(), frames: { d: 'gone' } });
    expect(asked).toHaveBeenCalledWith('s1');
  });
});

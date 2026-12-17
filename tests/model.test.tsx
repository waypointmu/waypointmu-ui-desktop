import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyUpdate, SeqError } from '@common/model/apply';
import { followModel, useModel } from '@common/model/store';
import { ModelWindows, modelWindows } from '@common/model/ModelWindows';
import type { Layout, ModelState, Node, Snapshot, TreeSnapshot, Update } from '@common/model/types';

const vitals = (): Node => ({
  id: 'root',
  widget: 'col',
  children: [
    { id: 'title', widget: 'heading', props: { value: 'Vitals' } },
    { id: 'hp', widget: 'gauge', props: { value: 45, max: 100, text: 'HP' } },
    { id: 'heal', widget: 'button', props: { text: 'Heal' }, on: { click: { command: 'heal' } } },
  ],
});

const mount = (tree: string, root: Node): Update => ({
  tree,
  seq: 1,
  patches: [{ op: 'mount', tree, sub: root, surface: { kind: 'panel' }, owner: 'pkg:t', session: 'w' }],
});

const layout = (session: string, wins: Record<string, string>): Layout => ({
  session,
  head: { id: 'gui', front: 'gui', w: 120, h: 40, screen: 'main' },
  arrange: {
    head: 'gui',
    screen: 'main',
    frame: { X: 0, Y: 0, W: 0, H: 0 },
    content: { X: 0, Y: 0, W: 120, H: 40 },
    windows: [
      { window: 'console', surface: 'tile', box: { X: 0, Y: 0, W: 90, H: 40 }, layer: 0, z: 0 },
      ...Object.keys(wins).map((w, i) => ({
        window: w,
        surface: 'dock',
        box: { X: 90, Y: 0, W: 30, H: 40 },
        layer: 0,
        z: i + 1,
      })),
    ],
  },
  trees: { console: 'tc', ...wins },
  titles: Object.fromEntries(Object.keys(wins).map((w) => [w, w.toUpperCase()])),
  theme: { name: 'default', roles: {}, inset: [0, 0, 0, 0], narrowInset: [0, 0, 0, 0] },
  state: 'normal',
});

beforeEach(() => act(() => useModel.getState().reset()));

describe('applyUpdate (ui/patch.go Snapshot.Apply)', () => {
  it('follows mount, set_prop, insert, replace, set_layout, bind, remove and unmount', () => {
    let trees: TreeSnapshot[] = applyUpdate([], mount('t1', vitals()));
    expect(trees[0]).toMatchObject({ id: 't1', seq: 1, owner: 'pkg:t', session: 'w' });
    const steps: Update['patches'][] = [
      [{ op: 'set_prop', tree: 't1', node: 'hp', prop: 'value', value: 30 }],
      [{ op: 'insert', tree: 't1', node: 'root', index: 0, sub: { id: 'x', widget: 'text', props: { value: 'a' } } }],
      [{ op: 'replace', tree: 't1', node: 'x', sub: { id: 'x2', widget: 'label', props: { text: 'b' } } }],
      [{ op: 'set_layout', tree: 't1', node: 'hp', layout: { h: '1c' } }],
      [{ op: 'bind', tree: 't1', node: 'hp', prop: 'value', value: '@gmcp.Char.hp' }],
      [{ op: 'set_prop', tree: 't1', node: 'title', prop: 'value', value: null }],
      [{ op: 'remove', tree: 't1', node: 'heal' }],
    ];
    const before = trees;
    steps.forEach((patches, i) => {
      trees = applyUpdate(trees, { tree: 't1', seq: i + 2, patches });
    });
    expect(before[0].root?.children?.[1].props?.value).toBe(45); // the input is never modified
    const root = trees[0].root!;
    expect(trees[0].seq).toBe(8);
    expect(root.children!.map((c) => c.id)).toEqual(['x2', 'title', 'hp']);
    const hp = root.children![2];
    expect(hp.props?.value).toBe(30);
    expect(hp.layout).toEqual({ h: '1c' });
    expect(hp.bind).toEqual({ value: '@gmcp.Char.hp' });
    expect(root.children![1].props).toEqual({});
    trees = applyUpdate(trees, { tree: 't1', seq: 9, patches: [{ op: 'unmount', tree: 't1' }] });
    expect(trees).toEqual([]);
  });

  it('refuses an update out of sequence and a patch that does not fit', () => {
    const trees = applyUpdate([], mount('t1', vitals()));
    expect(() => applyUpdate(trees, { tree: 't1', seq: 5, patches: [] })).toThrow(SeqError);
    expect(() => applyUpdate([], { tree: 'new', seq: 2, patches: [] })).toThrow(SeqError);
    expect(() =>
      applyUpdate(trees, { tree: 't1', seq: 2, patches: [{ op: 'set_prop', tree: 't1', node: 'nope', prop: 'a', value: 1 }] }),
    ).toThrow(/no node/);
    expect(() => applyUpdate(trees, { tree: 't1', seq: 2, patches: [{ op: 'remove', tree: 't1', node: 'root' }] })).toThrow(
      /root/,
    );
  });
});

describe('followModel', () => {
  it('loads the model, applies the stream, and reloads after a missed update', async () => {
    const handlers: Record<string, (p: unknown) => void> = {};
    const first: ModelState = { snapshot: { trees: applyUpdate([], mount('t1', vitals())) }, layouts: [layout('w', { stats: 't1' })] };
    const model = vi.fn<() => Promise<ModelState>>().mockResolvedValue(first);
    const engine = {
      model,
      on: (name: string, cb: (p: unknown) => void) => {
        handlers[name] = cb;
        return () => delete handlers[name];
      },
    };
    const off = followModel(engine as unknown as Parameters<typeof followModel>[0]);
    await vi.waitFor(() => expect(useModel.getState().trees).toHaveLength(1));
    expect(useModel.getState().layouts.w.titles?.stats).toBe('STATS');

    act(() => handlers['model.update']({ tree: 't1', seq: 2, patches: [{ op: 'set_prop', tree: 't1', node: 'hp', prop: 'value', value: 10 }] }));
    expect(useModel.getState().trees[0].root?.children?.[1].props?.value).toBe(10);

    act(() => handlers['model.update']({ tree: 't1', seq: 7, patches: [] }));
    await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(2)); // the gap asks for the model again

    const snap: Snapshot = { trees: null };
    act(() => handlers['model.snapshot'](snap));
    await vi.waitFor(() => expect(useModel.getState().trees).toEqual([]));
    off();
    expect(Object.keys(handlers)).toEqual([]);
  });
});

describe('ModelWindows', () => {
  it('draws the windows other than the console and sends a button click as an activation', async () => {
    act(() => {
      useModel.getState().setSnapshot({ trees: applyUpdate([], mount('t1', vitals())) });
      useModel.getState().setLayout(layout('w', { stats: 't1' }));
    });
    expect(modelWindows(useModel.getState().layouts.w).map((p) => p.window)).toEqual(['stats']);
    const activate = vi.fn();
    render(<ModelWindows session="w" activate={activate} />);
    expect(screen.getByRole('region', { name: 'STATS' })).toBeInTheDocument();
    expect(screen.getByText('Vitals')).toBeInTheDocument();
    const gauge = screen.getByRole('meter', { name: 'HP' });
    expect(gauge).toHaveAttribute('aria-valuenow', '45');
    await userEvent.click(screen.getByRole('button', { name: 'Heal' }));
    expect(activate).toHaveBeenCalledWith('w', { tree: 't1', node: 'heal', event: 'click', window: 'stats' });
  });

  it('leaves the keyboard on a control the player clicks in a panel', async () => {
    const root: Node = { id: 'root', widget: 'col', children: [{ id: 'name', widget: 'input', props: { value: '' } }] };
    act(() => {
      useModel.getState().setSnapshot({ trees: applyUpdate([], mount('t1', root)) });
      useModel.getState().setLayout(layout('w', { form: 't1' }));
    });
    render(<ModelWindows session="w" activate={() => undefined} />);
    await userEvent.click(screen.getByRole('textbox'));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('draws nothing when the world has only its console window', () => {
    act(() => useModel.getState().setLayout(layout('w', {})));
    const { container } = render(<ModelWindows session="w" activate={() => undefined} />);
    expect(container.innerHTML).toBe('');
  });
});

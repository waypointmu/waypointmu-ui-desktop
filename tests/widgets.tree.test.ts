import { convert, newIndex } from '@packages/model-view/src/gplus';
import { partWidget } from '@packages/model-view/src/widgets/parts';
import { runWidgetCommand } from '@common/widgets/command';
import type { OfferedWidget } from '@common/widgets/sources';
import { migrate, toMigrate, type SavedWidget } from '@common/widgets/migrate';
import { EDGES, edgeOn, setEdge } from '@common/widgets/tree';
import { widgetMenu } from '@common/widgets/WidgetMenu';
import { setLook } from '@common/widgets/tree';
import { describe, expect, it } from 'vitest';
import {
  addRegion,
  close,
  defaultArrangement,
  defaultRoot,
  deleteRegion,
  dropAt,
  dropBeside,
  dropInto,
  floatAt,
  leaves,
  leafKey,
  moveLeaf,
  parse,
  place,
  regions,
  renameRegion,
  reopen,
  heldOpen,
  INPUT_MODES,
  INPUT_FLOAT_MIN,
  clampInputFloat,
  defaultInputBox,
  keepDrawn,
  toggleFill,
  resizeSplit,
  solve,
  splitRegion,
  TEXT,
  type Arrangement,
  type Region,
  type TreeNode,
} from '@common/widgets/tree';
import { landing } from '../src/widgets/RegionEditor';

const PKG = 'win:vitals';
const GP = 'gp:ship/status';
const box = { x: 0, y: 0, w: 1000, h: 600 };
const tabs = (a: Arrangement, id: string): string[] => regions(a.root).find((r) => r.id === id)!.tabs;
const where = (a: Arrangement, w: string): string | undefined => regions(a.root).find((r) => r.tabs.includes(w))?.id;
const occupied = (a: Arrangement) => solve(a.root, box, (r) => r.tabs.some((t) => !a.closed.includes(t)));

/** text with three regions on the right: what the geometry below is worked out for */
const reg = (id: string, name: string): TreeNode => ({ kind: 'region', id, name, tabs: [] });
const classicRoot = (): TreeNode => ({
  kind: 'split',
  dir: 'row',
  sizes: [0.7, 0.3],
  kids: [{ kind: 'text' }, { kind: 'split', dir: 'col', sizes: [1 / 3, 1 / 3, 1 / 3], kids: [reg('right-top', 'Right top'), reg('right-middle', 'Right middle'), reg('right-bottom', 'Right bottom')] }],
});
const classic = () => ({ ...defaultArrangement(), root: classicRoot() });

describe('placing offered widgets', () => {
  it('puts each new one in the first empty default region, whichever kind it is', () => {
    const a = place(classic(), [PKG, GP, 'win:map']);
    expect(where(a, PKG)).toBe('right-top');
    expect(where(a, GP)).toBe('right-middle');
    expect(where(a, 'win:map')).toBe('right-bottom');
  });
  it('tabs into the emptiest region once all are taken', () => {
    const a = place(defaultArrangement(), ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(tabs(a, 'left')).toEqual(['d']);
    expect(tabs(a, 'top')).toEqual(['e']);
    expect(tabs(a, 'right-top')).toEqual(['a', 'f']);
  });
  it('leaves what the player placed, closed or floated alone, and keeps ones not offered now', () => {
    let a = place(classic(), [PKG, GP]);
    a = dropInto(a, GP, 'right-bottom');
    a = close(a, PKG);
    expect(place(a, [PKG, GP])).toBe(a);
    expect(place(a, [])).toBe(a);
    expect(where(a, GP)).toBe('right-bottom');
  });
  it('makes a region when the player deleted them all', () => {
    const a = place({ ...classic(), root: { kind: 'text' } }, [PKG]);
    expect(where(a, PKG)).toBe('right-top');
  });
});

describe('what shows', () => {
  it('gives the text everything while no region is occupied', () => {
    const s = occupied(classic());
    expect(s.leaves).toEqual([{ leaf: { kind: 'text' }, box }]);
    expect(s.dividers).toEqual([]);
  });
  it('shows only occupied regions, sharing the column', () => {
    const s = occupied(place(classic(), [PKG]));
    expect(s.leaves.map((p) => leafKey(p.leaf))).toEqual([TEXT, 'right-top']);
    expect(s.leaves[1].box).toEqual({ x: 700, y: 0, w: 300, h: 600 });
  });
  it('gives a collapsed region its fixed height and no divider against it', () => {
    const a = place(classic(), [PKG, GP]);
    const s = solve(a.root, box, (r) => r.tabs.length > 0, (r) => (r.id === 'right-top' ? 32 : undefined));
    expect(s.leaves.find((p) => leafKey(p.leaf) === 'right-top')!.box.h).toBe(32);
    expect(s.leaves.find((p) => leafKey(p.leaf) === 'right-middle')!.box.h).toBe(568);
    expect(s.dividers.map((d) => d.dir)).toEqual(['row']);
  });
  it('tiles the space exactly', () => {
    const s = solve(classicRoot(), box, () => true);
    expect(s.leaves.reduce((n, p) => n + p.box.w * p.box.h, 0)).toBe(box.w * box.h);
  });
});

describe('moving widgets', () => {
  const a = place(classic(), [PKG, GP]);
  it('tabs onto an occupied region and comes to the front', () => {
    const b = dropInto(a, GP, 'right-top');
    expect(tabs(b, 'right-top')).toEqual([PKG, GP]);
    expect(regions(b.root)[0].active).toBe(GP);
    expect(tabs(b, 'right-middle')).toEqual([]);
  });
  it('floats, kept inside the space, and docks again', () => {
    let b = floatAt(a, GP, { x: 0.9, y: -1, w: 0.3, h: 0.4 });
    expect(b.floats[GP]).toEqual({ x: 0.7, y: 0, w: 0.3, h: 0.4 });
    expect(where(b, GP)).toBeUndefined();
    b = dropInto(b, GP, 'right-bottom');
    expect(b.floats).toEqual({});
  });
  it('closes and reopens in the same region', () => {
    let b = dropInto(a, GP, 'right-bottom');
    b = close(b, GP);
    expect(b.closed).toEqual([GP]);
    expect(occupied(b).leaves.map((p) => leafKey(p.leaf))).toEqual([TEXT, 'right-top']);
    b = reopen(b, GP);
    expect(where(b, GP)).toBe('right-bottom');
  });
  it('a free drop splits a region on the side asked for', () => {
    const b = dropBeside(a, GP, 'right-top', 'left');
    const r = regions(b.root).find((x) => x.tabs.includes(GP))!;
    expect(r.auto).toBe(true);
    const s = occupied(b);
    const made = s.leaves.find((p) => leafKey(p.leaf) === r.id)!.box;
    const was = s.leaves.find((p) => leafKey(p.leaf) === 'right-top')!.box;
    expect(made.x + made.w).toBe(was.x);
  });
  it('a free drop on the text makes a region there, which goes with its last widget', () => {
    let b = dropBeside(a, GP, TEXT, 'bottom');
    expect(regions(b.root)).toHaveLength(4);
    b = dropInto(b, GP, 'right-top');
    expect(regions(b.root)).toHaveLength(3);
    expect(regions(b.root).map((r) => r.id)).toEqual(['right-top', 'right-middle', 'right-bottom']);
  });
  it('a free drop onto a side of the region it is alone in does nothing harmful', () => {
    const b = dropBeside(a, GP, 'right-middle', 'left');
    expect(regions(b.root).some((r) => r.tabs.includes(GP))).toBe(true);
    const c = dropBeside(dropBeside(a, GP, TEXT, 'top'), GP, 'region-1', 'left');
    expect([PKG, GP].every((id) => place(c, [PKG, GP]).root && (where(place(c, [PKG, GP]), id) ?? '') !== '')).toBe(true);
  });
});

describe('drop targets', () => {
  const s = solve(classicRoot(), box, () => true);
  it('snap: anywhere in a region is that region, over the text it floats', () => {
    expect(dropAt(s.leaves, 'snap', 705, 10)).toMatchObject({ op: 'tab', region: 'right-top' });
    expect(dropAt(s.leaves, 'snap', 350, 300)).toEqual({ op: 'float' });
  });
  it('free: the middle tabs, a side splits', () => {
    expect(dropAt(s.leaves, 'free', 850, 300)).toMatchObject({ op: 'tab', region: 'right-middle' });
    expect(dropAt(s.leaves, 'free', 705, 300)).toMatchObject({ op: 'split', target: 'right-middle', edge: 'left' });
    expect(dropAt(s.leaves, 'free', 350, 595)).toMatchObject({ op: 'split', target: TEXT, edge: 'bottom' });
    expect(dropAt(s.leaves, 'free', 350, 300)).toEqual({ op: 'float' });
  });
});

describe('the region editor', () => {
  const root = classicRoot();
  const keys = (n: TreeNode) => leaves(n).map(leafKey);
  it('splits', () => {
    expect(keys(splitRegion(root, 'right-top', 'row'))).toEqual([TEXT, 'right-top', 'region-1', 'right-middle', 'right-bottom']);
  });
  it('deletes, handing the widgets to another region', () => {
    const a = place(classic(), [PKG, GP]);
    const r = deleteRegion(a.root, 'right-middle');
    expect(regions(r).find((x) => x.id === 'right-top')!.tabs).toEqual([PKG, GP]);
  });
  it('deletes the last region down to the text', () => {
    let r: TreeNode = root;
    for (const x of regions(root)) r = deleteRegion(r, x.id);
    expect(r).toEqual({ kind: 'text' });
  });
  it('moves a region, and the game text', () => {
    expect(keys(moveLeaf(root, 'right-bottom', TEXT, 'left'))).toEqual(['right-bottom', TEXT, 'right-top', 'right-middle']);
    expect(keys(moveLeaf(root, TEXT, 'right-bottom', 'bottom'))).toEqual(['right-top', 'right-middle', 'right-bottom', TEXT]);
    expect(moveLeaf(root, TEXT, TEXT, 'left')).toBe(root);
  });
  it('renames, ignoring an empty name', () => {
    expect(regions(renameRegion(root, 'right-top', '  Vitals  '))[0].name).toBe('Vitals');
    expect(renameRegion(root, 'right-top', '   ')).toBe(root);
  });
  it('resizes between two neighbours only, with a floor', () => {
    const r = resizeSplit(root, [1], 0, 1, 0.1) as Extract<TreeNode, { kind: 'split' }>;
    const col = r.kids[1] as Extract<TreeNode, { kind: 'split' }>;
    expect(col.sizes[0]).toBeCloseTo(1 / 3 + 0.1);
    expect(col.sizes[2]).toBeCloseTo(1 / 3);
    const far = resizeSplit(root, [], 0, 1, 5) as Extract<TreeNode, { kind: 'split' }>;
    expect(far.sizes[1]).toBeCloseTo(0.05);
  });
  it('a drawn rectangle becomes a region on the nearest side, as deep as it was drawn', () => {
    const s = solve(root, box, () => true);
    const l = landing(s, { x: 10, y: 20, w: 175, h: 540 })!;
    expect(l).toMatchObject({ target: TEXT, edge: 'left' });
    expect(l.share).toBeCloseTo(0.25);
    expect(keys(addRegion(root, l.target, l.edge, l.share))[0]).toBe('region-1');
    expect(landing(s, { x: 100, y: 450, w: 500, h: 140 })).toMatchObject({ target: TEXT, edge: 'bottom' });
    expect(landing(s, { x: 100, y: 450, w: 10, h: 10 })).toBeUndefined();
  });
});

describe('saved arrangements', () => {
  it('round-trip, mode included, so switching mode loses nothing', () => {
    let a = dropBeside(place(classic(), [PKG, GP]), GP, TEXT, 'bottom');
    a = { ...a, mode: 'free', locked: true };
    expect(parse(JSON.stringify(a))).toEqual(a);
    expect(parse(JSON.stringify({ ...a, mode: 'snap' })).root).toEqual(a.root);
  });
  it('a damaged or foreign one is the default', () => {
    for (const t of ['', 'nope', '{}', '{"v":1,"root":{"kind":"split"}}', '{"v":1,"root":{"kind":"region","id":"a","name":"a","tabs":[]}}']) expect(parse(t)).toEqual(defaultArrangement());
  });
});

describe('the input bar', () => {
  const a = place(classic(), [PKG, GP]);
  const shown = (r: { tabs: string[] }) => r.tabs.length > 0;
  it('with the game text: under the text column only, regions keep the full height', () => {
    const s = solve(a.root, box, shown, undefined, { h: 100, full: false });
    expect(s.input).toEqual({ x: 0, y: 500, w: 700, h: 100 });
    expect(s.leaves.find((p) => leafKey(p.leaf) === TEXT)!.box.h).toBe(500);
    expect(s.leaves.find((p) => leafKey(p.leaf) === 'right-middle')!.box).toMatchObject({ y: 300, h: 300 });
  });
  it('full width: across the bottom, under text and regions', () => {
    const s = solve(a.root, box, shown, undefined, { h: 100, full: true });
    expect(s.input).toEqual({ x: 0, y: 500, w: 1000, h: 100 });
    expect(Math.max(...s.leaves.map((p) => p.box.y + p.box.h))).toBe(500);
  });
  it('a region below the game text is above the input bar, in both placements', () => {
    const b = dropBeside(a, GP, TEXT, 'bottom');
    for (const full of [false, true]) {
      const s = solve(b.root, box, shown, undefined, { h: 100, full });
      const under = s.leaves.filter((p) => p.box.x < s.input.x + s.input.w && p.box.x + p.box.w > s.input.x);
      expect(under.every((p) => p.box.y + p.box.h <= s.input.y)).toBe(true);
      expect(s.input.y + s.input.h).toBe(600);
    }
  });
  it('takes everything while nothing is docked, and is kept in the saved arrangement', () => {
    expect(solve(classicRoot(), box, () => false, undefined, { h: 80, full: false }).input).toEqual({ x: 0, y: 520, w: 1000, h: 80 });
    expect(parse(JSON.stringify({ ...classic(), input: 'full' })).input).toBe('full');
  });
});

describe('a widget\'s look', () => {
  it('is kept per widget, whoever supplies it, and drops what is back to usual', () => {
    for (const id of ['win:vitals', 'gp:ship/status']) {
      let a = setLook(defaultArrangement(), id, { text: 16, opacity: 0.7 });
      expect(parse(JSON.stringify(a)).look?.[id]).toEqual({ text: 16, opacity: 0.7 });
      a = setLook(a, id, { text: 0, opacity: 0 });
      expect(a.look).toEqual({});
    }
  });
  it('gives both kinds the same menu, plus what only the source has', () => {
    const nothing = (): void => undefined;
    const labels = (source?: Parameters<typeof widgetMenu>[0]['source']): string[] =>
      widgetMenu({ look: {}, setLook: nothing, floating: true, source, remove: nothing }).flatMap(([, items]) => items.map((i) => i.label));
    const pkg = labels();
    const gp = labels({ styles: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], setStyle: nothing, setPinned: nothing });
    for (const l of ['Larger text', 'Smaller text', 'Opacity 70%', 'Remove', 'Title bar', 'Locked']) {
      expect(pkg).toContain(l);
      expect(gp).toContain(l);
    }
    expect(gp).toEqual(expect.arrayContaining(['Style: A', 'Style: B', 'Keep at every place']));
  });
});

describe('the sides\' snap regions', () => {
  it('has top, right and left on and bottom off, and each turns on and off', () => {
    let root = defaultRoot();
    expect(EDGES.map((e) => edgeOn(root, e))).toEqual([true, true, true, false]);
    root = setEdge(root, 'bottom', true);
    expect(edgeOn(root, 'bottom')).toBe(true);
    const a = place(defaultArrangement(), [PKG, GP]);
    root = setEdge(a.root, 'right', false);
    expect(edgeOn(root, 'right')).toBe(false);
    expect(regions(root).find((r) => r.id === 'left')!.tabs).toEqual(expect.arrayContaining([PKG, GP]));
    expect(edgeOn(setEdge(root, 'right', true), 'right')).toBe(true);
  });
  it('empty regions take no room after a drop: the left, the top, the right\'s other slots', () => {
    const a = keepDrawn(dropInto(defaultArrangement(), PKG, 'right-top'));
    const held = heldOpen(a, (r) => r.tabs.length > 0);
    expect(held.size).toBe(0);
    const s = solve(a.root, box, (r) => r.tabs.length > 0 || held.has(r.id));
    expect(s.leaves.map((p) => leafKey(p.leaf)).sort()).toEqual([TEXT, 'right-top'].sort());
    expect(s.leaves.find((p) => leafKey(p.leaf) === TEXT)!.box.x).toBe(0);
  });
});

describe('a drop does not reserve the empty slots of the column', () => {
  const shownAfterDrop = (a: Arrangement) => {
    const held = heldOpen(a, (r) => r.tabs.length > 0);
    return (r: Region) => r.tabs.length > 0 || held.has(r.id);
  };
  it('a widget dropped on the top-right slot makes the right column that widget alone; the text takes the rest', () => {
    const a = keepDrawn(dropInto(classic(), PKG, 'right-top'));
    const s = solve(a.root, box, shownAfterDrop(a));
    const at = (id: string) => s.leaves.find((p) => leafKey(p.leaf) === id)!.box;
    expect(s.leaves.map((p) => leafKey(p.leaf))).toEqual([TEXT, 'right-top']);
    expect(at('right-top')).toEqual({ x: 700, y: 0, w: 300, h: 600 });
    expect(at(TEXT).w).toBe(700);
  });
  it('an edge with no widget takes no width at all', () => {
    const a = place(defaultArrangement(), [PKG]);
    const where1 = regions(a.root).find((r) => r.tabs.includes(PKG))!.id;
    const s = solve(a.root, box, (r) => r.tabs.length > 0);
    const text = s.leaves.find((p) => leafKey(p.leaf) === TEXT)!.box;
    const used = s.leaves.filter((p) => p.leaf.kind === 'region').map((p) => leafKey(p.leaf));
    expect(used).toEqual([where1]);
    expect(text.w + s.leaves.find((p) => leafKey(p.leaf) === where1)!.box.w).toBe(1000);
  });
  it('while dragging every slot is still a target (all shown)', () => {
    const a = dropInto(classic(), PKG, 'right-top');
    const s = solve(a.root, box, () => true);
    expect(s.leaves.map((p) => leafKey(p.leaf))).toEqual([TEXT, 'right-top', 'right-middle', 'right-bottom']);
  });
  it('still keeps the kept list through a save and a reload', () => {
    const a = keepDrawn(dropInto(classic(), PKG, 'right-top'));
    expect(parse(JSON.stringify(a)).kept).toEqual(a.kept);
  });
});

describe('the input bar modes', () => {
  const shown = (r: { tabs: string[] }) => r.tabs.length > 0;
  const win = { w: 1000, h: 600 };
  it('is pinned to the bottom by default; old saved values load unchanged; auto and missing mean pinned', () => {
    expect(defaultArrangement().input).toBe('full');
    expect(INPUT_MODES.map((m) => m.mode)).toEqual(['full', 'text', 'float']);
    for (const [v, want] of [['text', 'text'], ['full', 'full'], ['float', 'float'], ['auto', 'full'], [undefined, 'full'], ['junk', 'full']] as const) {
      expect(parse(JSON.stringify({ ...classic(), input: v })).input).toBe(want);
    }
  });
  it('pinned: side columns end above the bar even with a widget in the right bottom slot', () => {
    const a = dropInto(classic(), PKG, 'right-bottom');
    const s = solve(a.root, box, shown, undefined, { h: 100, full: a.input !== 'text' });
    expect(s.input).toEqual({ x: 0, y: 500, w: 1000, h: 100 });
    const rb = s.leaves.find((p) => leafKey(p.leaf) === 'right-bottom')!.box;
    expect(rb.y + rb.h).toBe(500);
  });
  it('beside the text: side columns run full height next to the bar', () => {
    const a = { ...dropInto(classic(), PKG, 'right-top'), input: 'text' as const };
    const s = solve(a.root, box, shown, undefined, { h: 100, full: false });
    expect(s.input).toEqual({ x: 0, y: 500, w: 700, h: 100 });
    expect(s.leaves.find((p) => leafKey(p.leaf) === 'right-top')!.box.h).toBe(600);
  });
  it('floating: nothing is reserved at the bottom', () => {
    const s = solve(classicRoot(), box, shown, undefined, { h: 0, full: true });
    expect(s.leaves.find((p) => leafKey(p.leaf) === TEXT)!.box.h).toBe(600);
  });
  it('the floating box round-trips and old layouts have none', () => {
    const f = { ...classic(), input: 'float' as const, inputBox: { x: 0.2, y: 0.5, w: 0.5, h: 0.2 } };
    expect(parse(JSON.stringify(f)).inputBox).toEqual(f.inputBox);
    expect(parse(JSON.stringify(f)).input).toBe('float');
    expect(parse(JSON.stringify(classic())).inputBox).toBeUndefined();
    expect(parse(JSON.stringify({ ...classic(), inputBox: { x: 'a' } })).inputBox).toBeUndefined();
  });
  it('clamps the floating box inside the window, never smaller than the minimum, never off screen', () => {
    for (const b of [{ x: -5, y: -5, w: 0.5, h: 0.2 }, { x: 4, y: 9, w: 0.5, h: 0.2 }, { x: 0.9, y: 0.95, w: 0.5, h: 0.3 }, { x: 0, y: 0, w: 0, h: 0 }, { x: 0.1, y: 0.1, w: 7, h: 7 }, { x: NaN, y: NaN, w: NaN, h: NaN }]) {
      const c = clampInputFloat(b, win);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
      expect(c.w * win.w).toBeGreaterThanOrEqual(INPUT_FLOAT_MIN.w - 1e-9);
      expect(c.h * win.h).toBeGreaterThanOrEqual(INPUT_FLOAT_MIN.h - 1e-9);
    }
    const d = defaultInputBox(win);
    expect(clampInputFloat(d, win)).toEqual(d);
  });
});

describe('a title-bar double-click fills a region\'s column', () => {
  const alone = () => place(classic(), [PKG]);
  it('fills the whole right column when the region is the only one there, and restores it', () => {
    let a = alone();
    a = toggleFill(a, 'right-top');
    expect(a.fill).toBe('right-top');
    const filled = solve(a.root, box, (r) => r.tabs.length > 0, undefined, undefined, a.fill);
    expect(filled.leaves.find((p) => leafKey(p.leaf) === 'right-top')!.box).toEqual({ x: 700, y: 0, w: 300, h: 600 });
    expect(filled.leaves.find((p) => leafKey(p.leaf) === TEXT)!.box.w).toBe(700);
    a = toggleFill(a, 'right-top');
    expect(a.fill).toBeUndefined();
    const back = solve(a.root, box, (r) => r.tabs.length > 0);
    expect(back.leaves.find((p) => leafKey(p.leaf) === 'right-top')!.box.h).toBe(600);
    expect(back.leaves.map((p) => leafKey(p.leaf))).toEqual([TEXT, 'right-top']);
  });
  it('does nothing while another region in the column holds widgets', () => {
    const a = place(classic(), [PKG, GP]);
    const b = dropInto(a, GP, 'right-middle');
    expect(toggleFill(b, 'right-top')).toEqual(b);
    expect(toggleFill(b, 'right-top').fill).toBeUndefined();
  });
  it('a drop ends the fill, and a fill survives a save', () => {
    const a = toggleFill(alone(), 'right-top');
    expect(parse(JSON.stringify(a)).fill).toBe('right-top');
    expect(keepDrawn(a).fill).toBeUndefined();
  });
});

describe('taking over a GMCP+ widget\'s old placement', () => {
  const space = { w: 1000, h: 600 };
  const old: SavedWidget[] = [
    { id: 'health', zone: 'top', h: 120, saved: true },
    { id: 'contacts', zone: 'left', w: 250, saved: true, textSize: 16, locked: true },
    { id: 'hail', zone: 'left', tab: 'a', saved: true, collapsed: true },
    { id: 'log', zone: 'left', tab: 'a', saved: true, titlebar: false },
    { id: 'map', zone: 'bottom', saved: true },
    { id: 'radar', zone: 'float', x: 400, y: 120, w: 300, h: 240, opacity: 0.7, saved: true },
    { id: 'stock', zone: 'right' },
  ];
  const a = migrate(defaultArrangement(), old, space);
  const where = (id: string) => regions(a.root).find((r) => r.tabs.includes(`gp:${id}`));
  it('keeps the zone, the tabs and the float', () => {
    expect(where('health')?.id).toBe('top');
    expect(where('contacts')?.id).toBe('left');
    expect(where('hail')?.id).toBe(where('log')?.id);
    expect(where('hail')?.id).not.toBe('left');
    expect(edgeOn(a.root, 'bottom')).toBe(true);
    expect(where('map')?.id).toBe('bottom');
    expect(a.floats['gp:radar']).toEqual({ x: 0.4, y: 0.2, w: 0.3, h: 0.4 });
  });
  it('keeps the fold and the look', () => {
    expect(a.collapsed).toEqual(['gp:hail']);
    expect(a.look).toEqual({ 'gp:contacts': { text: 16, locked: true }, 'gp:log': { bare: true }, 'gp:radar': { opacity: 0.7 } });
  });
  it('keeps the width of a dock', () => {
    const root = a.root as Extract<TreeNode, { kind: 'split' }>;
    const s = solve(root, box, (r) => r.id === 'left');
    expect(s.leaves.find((p) => leafKey(p.leaf) === 'left')!.box.w).toBeCloseTo(250, -1);
  });
  it('leaves what was never arranged, and happens once', () => {
    expect(where('stock')).toBeUndefined();
    expect(toMigrate(a, old)).toBe(false);
    const moved = dropInto(a, 'gp:health', 'right-top');
    expect(migrate(parse(JSON.stringify(moved)), old, space).root).toEqual(parse(JSON.stringify(moved)).root);
  });
});

describe('/widget acts on a package widget and a game widget alike', () => {
  const offered: OfferedWidget[] = [
    { id: PKG, title: 'Vitals', content: null },
    { id: GP, title: 'Ship status', content: null, actions: {} },
  ];
  const size = { w: 1000, h: 600 };
  const start = () => place(defaultArrangement(), [PKG, GP]);
  const run = (a: ReturnType<typeof start>, line: string) => runWidgetCommand(a, offered, line, size);
  for (const [name, id] of [['vitals', PKG], ['Ship status', GP]] as const) {
    it(name, () => {
      let a = run(start(), `move ${name} left`).next!;
      expect(regions(a.root).find((r) => r.id === 'left')!.tabs).toContain(id);
      a = run(a, `move ${name} bottom`).next!;
      expect(regions(a.root).find((r) => r.id === 'bottom')!.tabs).toEqual([id]);
      a = run(a, `float ${name} 100 60`).next!;
      expect(a.floats[id]).toMatchObject({ x: 0.1, y: 0.1 });
      a = run(a, `size ${name} 500 300`).next!;
      expect(a.floats[id]).toMatchObject({ w: 0.5, h: 0.5 });
      a = run(a, `move ${name} top`).next!;
      expect(a.floats[id]).toBeUndefined();
      a = run(a, `fold ${name}`).next!;
      expect(a.collapsed).toContain(id);
      a = run(a, `lock ${name}`).next!;
      expect(run(a, `move ${name} right`).refused).toBe(true);
      expect(run(run(a, `unlock ${name}`).next!, `move ${name} right`).next).toBeDefined();
    });
  }
  it('tabs one kind onto the other, sizes a docked one, and asks for undo', () => {
    const a = run(start(), 'tab ship vitals').next!;
    expect(regions(a.root).find((r) => r.tabs.includes(PKG))!.tabs).toEqual([PKG, GP]);
    const wide = run(a, 'size vitals 400').next!;
    const s = solve(wide.root, { x: 0, y: 0, ...size }, (r) => r.tabs.length > 0);
    expect(s.leaves.find((p) => p.leaf.kind === 'region' && p.leaf.tabs.includes(PKG))!.box.w).toBeCloseTo(400, -1);
    expect(run(a, 'undo').undo).toBe(true);
    expect(run(a, 'pin vitals').say).toMatch(/every place/);
    expect(run(a, 'move nothing left').refused).toBe(true);
    expect(run(a, 'list').say).toMatch(/Vitals: /);
  });
});

describe('a GMCP+ widget is drawn with the same parts as a package widget', () => {
  const gauge = { id: 'hp', widget: 'gauge', props: { value: 64, max: 100, label: 'HP', style: 'health' } };
  const list = { id: 'g', widget: 'list', props: { rows: [{ name: 'Ann', value: 3, max: 5 }], style: 'members' } };
  it('a gauge and a list that name style roles', () => {
    const g = convert(gauge as never, { frames: {}, scale: 1, natural: true }, newIndex());
    expect(partWidget(g)?.name).toBe('MeterPart');
    expect(partWidget(convert(list as never, { frames: {}, scale: 1, natural: true }, newIndex()))?.name).toBe('Members');
  });
  it('nothing changes without roles, or in a screen', () => {
    expect(convert({ ...gauge, props: { value: 1, max: 2 } } as never, { frames: {}, scale: 1, natural: true }, newIndex()).widget).toBe('meter');
    expect(partWidget(convert(gauge as never, { frames: {}, scale: 1 }, newIndex()))).toBeUndefined();
  });
});

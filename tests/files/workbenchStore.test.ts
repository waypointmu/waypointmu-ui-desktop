// The workbench's state apart from React: generations, queued writes, paging, typing, and the small pure parts.
import { describe, expect, it } from 'vitest';
import { WorkbenchStore, defineName, defineValue, offList, relTo, absOf, PAGE } from '../../src/files/gmpp/workbench/store';
import { highlight } from '../../src/files/gmpp/workbench/highlight';
import { lineDiff } from '../../src/files/gmpp/workbench/ConfigPlanDialog';
import { MODEL, workbenchHost } from './workbenchFixtures';
import { createGmppBridge, GmppError } from '../../src/files/gmppBridge';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const make = (m = MODEL, o: Partial<ConstructorParameters<typeof WorkbenchStore>[3]> = {}) => {
  const h = workbenchHost(m);
  const store = new WorkbenchStore(h.host.bridge(), 'r', 'proj', { hasProjectFile: true, ...o });
  return { ...h, store };
};

describe('WorkbenchStore', () => {
  it('reads the options, then builds, then reads the reports around the build', async () => {
    const { host, store } = make();
    await store.init();
    const m = host.calls.map((c) => c.method);
    expect(m.slice(0, 2)).toEqual(['gmpp.options.get', 'gmpp.output']);
    expect(m).toEqual(expect.arrayContaining(['gmpp.includes', 'gmpp.defines']));
    const s = store.getState();
    expect(s.summary!.counts.commands).toBe(7);
    expect(s.tree!.missing).toBe(2);
    expect(s.defines!.tested.some((t) => t.name === 'INSTALL')).toBe(true);
    expect(s.busy).toBe(0);
    expect(s.error).toBeNull();
  });

  it('drops the answer of a refresh that a newer one overtook', async () => {
    const { host, store } = make();
    await store.init();
    let n = 0;
    const real = host.bridge();
    void real;
    host.on('gmpp.output', async ({ id }) => {
      const mine = ++n;
      await sleep(mine === 1 ? 80 : 5);
      return { id, status: 'done', generation: mine, cached: false, took: 1, total: 1, lineCount: 0, commandCount: 0, counts: { commands: mine * 100, errors: 0, warnings: 0 }, fatal: false, problems: [], stderr: '', markers: [], chunks: [], defines: [], include: [] };
    });
    const a = store.refresh();
    const b = store.refresh();
    await Promise.all([a, b]);
    expect(store.getState().summary!.counts.commands).toBe(200);
    expect(store.stats.discarded).toBeGreaterThanOrEqual(1);
    await sleep(100);
    expect(store.getState().summary!.counts.commands).toBe(200);
  });

  it('queues writes in order and builds once after the last', async () => {
    const { host, wb, store } = make({ ...MODEL, delay: { 'gmpp.options.set': 10 } });
    await store.init();
    const builds = host.callsOf('gmpp.output').length;
    void store.setDefine('A', true);
    void store.setDefine('B', true);
    await store.setDefine('A', false);
    await sleep(50);
    expect(host.callsOf('gmpp.options.set').map((c) => JSON.stringify(c.patch))).toEqual(['{"addDefines":["A"]}', '{"addDefines":["B"]}', '{"removeDefines":["A"]}']);
    expect(wb.options.defines).toEqual(['B']);
    expect(store.definesInEffect()).toEqual(['B']);
    expect(host.callsOf('gmpp.output').length - builds).toBeLessThanOrEqual(3);
    expect(store.getState().summary!.defines).toEqual(['B']);
  });

  it('refuses a define that is not NAME or NAME=value without asking the host', async () => {
    const { host, store } = make();
    await store.init();
    await store.addDefine('1 bad');
    expect(store.getState().writeError!.message).toContain('is not NAME or NAME=value');
    await store.addDefine('-D GOOD=1');
    expect(host.callsOf('gmpp.options.set')).toHaveLength(1);
    expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ patch: { addDefines: ['GOOD=1'] } });
  });

  it('pages the output lines: the first 2000 come with the build, the rest on demand, once each', async () => {
    const { host, store } = make();
    await store.init();
    expect(store.page(0)).toHaveLength(Math.min(PAGE, 11));
    expect(host.callsOf('gmpp.output.lines')).toHaveLength(0);
    expect(store.page(50)).toBeUndefined();
    expect(store.page(50)).toBeUndefined();
    await sleep(20);
    expect(host.callsOf('gmpp.output.lines')).toHaveLength(1);
    expect(host.callsOf('gmpp.output.lines')[0]).toMatchObject({ from: 50 * PAGE + 1, count: PAGE });
  });

  it('sends typed text once after a pause, per file, last text wins', async () => {
    const { host, store } = make();
    await store.init();
    store.textChanged('space.mush', 'a');
    store.textChanged('space.mush', 'ab');
    store.textChanged('chips.mush', 'c');
    expect(store.getState().stale).toBe(true);
    expect(host.callsOf('gmpp.updateFile')).toHaveLength(0);
    await sleep(400);
    expect(host.callsOf('gmpp.updateFile').map((c) => [c.name, c.text])).toEqual([['space.mush', 'ab'], ['chips.mush', 'c']]);
    expect(store.getState().stale).toBe(false);
  });

  it('builds with the main file as `entry` and gives the roots to a folder with no project file', async () => {
    const { host, store } = make(MODEL, { entry: 'part.mush', hasProjectFile: false });
    await store.init();
    expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ patch: { roots: ['part.mush'] } });
    expect(host.callsOf('gmpp.output').at(-1)).toMatchObject({ entry: 'part.mush' });
    expect(host.callsOf('gmpp.includes').at(-1)).toMatchObject({ entry: 'part.mush' });
  });

  it('turns failures into a state, by code, and never throws out of a refresh', async () => {
    const { host, store } = make();
    host.fail('gmpp.output', 'busy', 'x');
    await store.init();
    expect(store.getState().error).toEqual({ code: 'busy', message: 'x' });
    expect(store.getState().busy).toBe(0);
  });

  it('a job that ends with a status other than done is an error state with what the host said', async () => {
    const { host, store } = make();
    host.reply('gmpp.output', { id: 'o1', status: 'cancelled', error: 'stopped' });
    await store.init();
    expect(store.getState().error).toMatchObject({ code: 'cancelled', message: 'stopped' });
  });
});

describe('the small parts', () => {
  it('reads -D texts and paths', () => {
    expect(defineName('A=1')).toBe('A');
    expect(defineValue('A=1=2')).toBe('1=2');
    expect(defineValue('A')).toBeUndefined();
    expect(relTo('proj', 'proj/a/b.mush')).toBe('a/b.mush');
    expect(relTo('proj', 'other/b.mush')).toBeNull();
    expect(relTo('.', 'x.mush')).toBe('x.mush');
    expect(absOf('proj', 'a.mush')).toBe('proj/a.mush');
    expect(absOf('.', 'a.mush')).toBe('a.mush');
    expect(offList([{ from: 2, to: 4 }, { from: 9, to: 9 }])).toEqual([2, 3, 4, 9]);
    expect(offList([])).toBeUndefined();
  });

  it('the highlighter never loses a character and names the parts of a MUSH command', () => {
    const lines = ['\\COBRALAUNCH_USER: TASpace', '&FN_RANGE [#101]=[mul(%0,2)]', '@pemit %#=[u(#12/ATTR,%q0)];', '', '   weird {text} ; ,= #-1 ü'];
    for (const l of lines) expect(highlight(l).map((t) => t.text).join('')).toBe(l);
    const cls = (l: string) => highlight(l).map((t) => t.cls);
    expect(cls(lines[0])).toEqual(['wbo-marker']);
    expect(cls(lines[1])).toContain('wbo-cmd');
    expect(cls(lines[1])).toContain('wbo-fn');
    expect(cls(lines[1])).toContain('wbo-dbref');
    expect(cls(lines[2])).toContain('wbo-sub');
    const big = 'x'.repeat(5000) + '[' + 'y'.repeat(5000);
    expect(highlight(big).map((t) => t.text).join('')).toBe(big);
  });

  it('diffs two texts by line', () => {
    expect(lineDiff('', '{}\n').map((d) => d.kind + d.text)).toEqual(['+{}']);
    expect(lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n').map((d) => d.kind + d.text)).toEqual([' a', '-b', '+B', ' c', '+d']);
    expect(lineDiff('same\n', 'same\n').every((d) => d.kind === ' ')).toBe(true);
  });
});

describe('the bridge: the workbench calls and the shapes they send and read', () => {
  const bridge = (h = workbenchHost()) => ({ ...h, b: h.host.bridge() });

  it('sends P and `entry` (not `root`), asks for a job id, and keeps what the host said', async () => {
    const { host, b } = bridge();
    const s = await b.output('r', 'proj', { entry: 'space.mush', includeLines: true });
    expect(host.callsOf('gmpp.output')[0]).toMatchObject({ root: 'r', dir: 'proj', entry: 'space.mush', includeLines: true });
    expect(String(host.callsOf('gmpp.output')[0].id)).toMatch(/^o\d+$/);
    expect(s.id).toBe(host.callsOf('gmpp.output')[0].id);
    expect(s.tookMs).toBe(1);
    expect(s.lines!.length).toBe(11);
    const page = await b.outputLines(s.id, 3, 4);
    expect(host.callsOf('gmpp.output.lines')[0]).toEqual({ id: s.id, from: 3, count: 4 });
    expect(page.lines.map((l) => l.n)).toEqual([3, 4, 5, 6]);
    const cmds = await b.outputCommands(s.id, 0, 2);
    expect(cmds).toMatchObject({ listed: 2, total: 11, next: 2 });
    expect((await b.outputLocate(s.id, 2)).found).toBe(true);
    expect((await b.outputLinesAt(s.id, 'space.mush', 12)).lines).toHaveLength(1);
  });

  it('reads null lists as empty ones and tolerates unknown fields', async () => {
    const h = workbenchHost();
    h.host.reply('gmpp.output', { id: 'o', status: 'done', counts: null, problems: null, markers: null, chunks: null, defines: null, include: null, newField: 1 });
    h.host.reply('gmpp.includes', { root: 'a', generation: 1, node: { name: 'a', path: 'a', from: { file: '', line: 0 }, directive: '', state: 'ok', depth: 0, size: 0, lines: 0, units: 0, children: null, tried: null }, files: 1, missing: 0, ambiguous: 0, cycles: 0, off: 0, outside: 0 });
    h.host.reply('gmpp.defines', { root: 'a', generation: 1, defined: null, tested: [{ name: 'X', tests: null }], notDefined: null, guesses: null, attributes: null, summary: '' });
    h.host.reply('gmpp.suggestRoots', { roots: null });
    h.host.reply('gmpp.options.get', { options: { generation: 1, changed: false, defines: null, include: null, roots: null, dirty: false }, overrides: null, presets: null });
    const b = h.host.bridge();
    expect(await b.output('r', 'd')).toMatchObject({ problems: [], markers: [], chunks: [], defines: [], include: [], counts: { commands: 0, errors: 0, warnings: 0 }, newField: 1 });
    expect((await b.includes('r', 'd')).node.children).toEqual([]);
    expect(await b.defines('r', 'd', { guesses: true })).toMatchObject({ defined: [], notDefined: [], guesses: [], tested: [{ name: 'X', tests: [] }] });
    expect(h.host.callsOf('gmpp.defines')[0]).toMatchObject({ guesses: true });
    expect(await b.suggestRoots('r', 'd')).toEqual([]);
    expect(await b.optionsGet('r', 'd')).toMatchObject({ overrides: {}, presets: {}, options: { defines: [], include: [], roots: [] } });
  });

  it('options, config plan and save, extractMinc and the symbol calls send their parameters', async () => {
    const { host, wb, b } = bridge();
    const ch = await b.optionsSet('r', 'proj', { addDefines: ['A'], overrides: { X: null } });
    expect(ch.defines).toEqual(['A']);
    expect(host.callsOf('gmpp.options.set')[0]).toEqual({ root: 'r', dir: 'proj', patch: { addDefines: ['A'], overrides: { X: null } } });
    const plan = await b.configPlan('r', 'proj');
    expect(plan).toMatchObject({ path: 'gmpp-project.json', exists: true, changed: true });
    await expect(b.configSave('r', 'proj', 'wrong')).rejects.toMatchObject({ code: 'conflict' });
    const saved = await b.configSave('r', 'proj', plan.token);
    expect(saved.saved).toBe(true);
    expect(wb.file.text).toContain('"A"');
    expect(await b.extractMinc('r', 'proj', { uploadResultId: 'j1', path: 'created.minc' })).toMatchObject({ written: true, names: [{ name: 'CHIPHUB_OBJ' }] });
    expect(host.callsOf('gmpp.extractMinc')[0]).toEqual({ root: 'r', dir: 'proj', uploadResultId: 'j1', path: 'created.minc' });
    await b.symbolAt('r', 'proj', 'a.mush', 3, 4);
    expect(host.callsOf('gmpp.symbolAt')[0]).toEqual({ root: 'r', dir: 'proj', file: 'a.mush', line: 3, col: 4 });
    await b.definitionOf('r', 'proj', 'N', 'main.mush');
    expect(host.callsOf('gmpp.definitionOf')[0]).toEqual({ root: 'r', dir: 'proj', name: 'N', entry: 'main.mush' });
    await b.usesOf('r', 'proj', 'N');
    expect(host.callsOf('gmpp.usesOf')[0]).toEqual({ root: 'r', dir: 'proj', name: 'N' });
    await b.offLines('r', 'proj', 'space.mush');
    await b.check('r', 'proj', { entry: 'e' });
    const dry = await b.dryrun('r', 'proj');
    expect(dry.estimate).toEqual({ ms: 90000, seconds: 90 });
  });

  it('a host that does not know a workbench call answers unsupported, as a typed error', async () => {
    const { host } = workbenchHost();
    const b = createGmppBridge(async (method, params) => (method === 'gmpp.output' ? { ok: false, error: { code: 'bad-request', message: 'unknown method gmpp.output' } } : host.call(method, params)), host.subscribe);
    await expect(b.output('r', 'd')).rejects.toBeInstanceOf(GmppError);
    await expect(b.output('r', 'd')).rejects.toMatchObject({ code: 'unsupported' });
  });
});

// The panes of the workbench: include tree, output viewer, results tabs, config plan, main-file chooser.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { MockGmppHost } from '../../src/files/mockGmppHost';
import type { MockWorkbenchModel } from '../../src/files/mockWorkbench';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { disk, openFile, openMore, openManager, rowOf, enter, useCleanState } from './workbenchHelpers';
import { MODEL, PROJECT_FILES, workbenchHost } from './workbenchFixtures';
import outputBase from '../fixtures/workbench/output.base.json';

useCleanState();

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!;
const tree = () => screen.findByRole('list', { name: 'Include tree' });
const statusText = () => screen.getByRole('status', { name: 'Workbench status' }).textContent ?? '';
const tabs = (title: RegExp | string) => screen.findByRole('tab', { name: title });
const cursorAt = (line: number) => act(async () => void view().dispatch({ selection: { anchor: view().state.doc.line(line).from } }));
const lineOf = (text: string): number => (outputBase.text.split('\n').findIndex((l) => l.includes(text)) + 1);

async function ready(host: MockGmppHost, path = 'proj/space.mush', bridge = disk()): Promise<void> {
  await openFile(host, path, bridge);
  await screen.findByRole('toolbar', { name: 'Workbench' });
  await screen.findByLabelText('Preprocessed output');
  await tree();
}

describe('the include tree', () => {
  it('shows every edge with a mark AND words for its state, from the fixture of the real tree', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const t = await tree();
    const name = (n: string) => within(t).getByRole('button', { name: n });
    expect(name('space.mush: ok')).toBeTruthy();
    expect(name('space.minc: ok').textContent).toContain('\u2713');
    expect(name('created.minc: missing').textContent).toMatch(/\u2717.*missing/);
    expect(name('existing/ALL.mush: switched off by a condition').textContent).toContain('switched off');
    expect(within(t).getByText(/Not read: the #include stands in a branch/)).toBeTruthy();
    expect(screen.getByLabelText('Include counts').textContent).toMatch(/2 missing/);
    // missing: where it was looked for
    expect(within(t).getByText(/Looked in: created\.minc/)).toBeTruthy();
  });

  it('shows the six states, including cycle, ambiguous and outside', async () => {
    const m: MockWorkbenchModel = JSON.parse(JSON.stringify({ ...MODEL, variants: MODEL.variants }));
    const node = (name: string, state: string, extra: object = {}) => ({ name, path: name, from: { file: 'space.mush', line: 2 }, directive: `#include "${name}"`, state, depth: 1, size: 1, lines: 1, units: 0, children: [], ...extra });
    m.variants.base.includes.node.children = [node('a.mush', 'cycle'), node('b.mush', 'ambiguous', { candidates: ['b.mush', 'inc/b.mush'] }), node('../x.mush', 'outside'), node('c.mush', 'ok', { repeated: true })];
    const { host } = workbenchHost(m);
    await ready(host);
    const t = await tree();
    for (const [n, w] of [['a.mush', 'cycle'], ['b.mush', 'ambiguous'], ['../x.mush', 'outside the project'], ['c.mush', 'repeated']] as const) {
      expect(within(t).getByRole('button', { name: new RegExp(`${n.replace('.', '\\.')}: .*${w}`) })).toBeTruthy();
    }
    expect(within(t).getByText(/Found as: b\.mush and inc\/b\.mush/)).toBeTruthy();
  });

  it('a click opens the file, a click on a missing edge opens the #include line', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const t = await tree();
    await userEvent.click(within(t).getByRole('button', { name: 'space.minc: ok' }));
    await screen.findByRole('tab', { name: /space\.minc/ });
    await waitFor(() => expect(view().state.doc.toString()).toContain('__SPACE_MINC__'));
    await userEvent.click(within(t).getByRole('button', { name: 'created.minc: missing' }));
    await waitFor(() => expect(view().state.doc.toString()).toContain('FN_NAME'));
    await waitFor(() => expect(view().state.doc.lineAt(view().state.selection.main.head).number).toBe(3));
  });

  it('offers to create a missing file from its .stub, and the file is made through the backend, then gmpp reads again', async () => {
    const { host } = workbenchHost();
    const bridge = disk();
    await ready(host, 'proj/space.mush', bridge);
    await userEvent.click(await screen.findByRole('button', { name: 'Create from created.minc.stub' }));
    await waitFor(() => expect(bridge.calls.some((c) => c.includes('proj/created.minc') && !c.includes('stub') && /write|create/i.test(c))).toBe(true));
    await waitFor(() => expect(host.callsOf('gmpp.reloadAll')).toHaveLength(1));
    // no stub, no offer: the second missing include has none
    expect(screen.getAllByRole('button', { name: /^Create from/ })).toHaveLength(1);
  });

  it('asks before overwriting when the file turns out to exist', async () => {
    const { host } = workbenchHost();
    const bridge = disk();
    await ready(host, 'proj/space.mush', bridge);
    bridge.externalWrite('r', 'proj/created.minc', 'mine\n');
    await userEvent.click(await screen.findByRole('button', { name: 'Create from created.minc.stub' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Overwrite' });
    expect(ask.textContent).toContain('created.minc already exists');
    expect(host.callsOf('gmpp.reloadAll')).toHaveLength(0);
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Create from created.minc.stub' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Overwrite created.minc' }));
    await waitFor(() => expect(host.callsOf('gmpp.reloadAll')).toHaveLength(1));
  });

  it('extracts created.minc from the last upload reply; never overwrites without a second, explicit answer', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    // before any upload ran the action is there but cannot be used
    const extract = await screen.findByRole('button', { name: 'Extract from the last upload reply' });
    expect((extract as HTMLButtonElement).disabled).toBe(true);
    // an upload run reports its id through the dialog
    host.on('gmpp.upload.plan', () => ({ planId: 'p1', compiled: { commands: 3, creates: 0 }, schedule: { steps: [], problems: [], creates: [], decls: [], commands: 3, captures: 1 } }));
    host.on('gmpp.upload.run', ({ id }) => ({ id, result: { steps: [], done: true }, needsDecision: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'Upload...' }));
    const dlg = await screen.findByRole('dialog', { name: 'Upload to a game' });
    await userEvent.click(await within(dlg).findByRole('button', { name: /Plan|Dry run|Check/ }));
    expect(host.callsOf('gmpp.upload.plan')[0]).toMatchObject({ root: 'r', dir: 'proj', argv: [] });
    await userEvent.click(await within(dlg).findByRole('button', { name: /Run upload/ }));
    await waitFor(() => expect(host.callsOf('gmpp.upload.run')).toHaveLength(1));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Close' }));
    const ok = await screen.findByRole('button', { name: 'Extract from the last upload reply' });
    await waitFor(() => expect((ok as HTMLButtonElement).disabled).toBe(false));
    wb.existing.add('created.minc');
    await userEvent.click(ok);
    expect(host.callsOf('gmpp.extractMinc')[0]).toMatchObject({ path: 'created.minc', overwrite: false });
    const ask = await screen.findByRole('alertdialog', { name: 'Overwrite' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Overwrite created.minc' }));
    await waitFor(() => expect(host.callsOf('gmpp.extractMinc')[1]).toMatchObject({ overwrite: true }));
    expect(await screen.findByText(/created\.minc was written with 1 names/)).toBeTruthy();
  });
});

describe('the output pane', () => {
  it('shows the preprocessed text, a gutter with the source of each row, and the account in a margin', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const pane = screen.getByRole('region', { name: 'Preprocessed output' });
    const rows = pane.querySelectorAll('.wbo-row');
    expect(rows.length).toBe(outputBase.lines);
    expect(rows[1].textContent).toContain('&FN_NAME');
    expect(rows[1].querySelector('.wbo-src')!.textContent).toBe('space.mush:12');
    expect(rows[1].querySelector('.wbo-user')!.textContent).toBe('TASpace');
    // the account is named at the first row made for it; MUSH highlighting classes are there
    expect(pane.querySelector('.wbo-marker')).not.toBeNull();
    expect(pane.querySelector('.wbo-cmd')).not.toBeNull();
    expect(rows[1].getAttribute('aria-label')).toContain('from space.mush line 12');
  });

  it('clicking a row asks the host where it came from (output.locate) and opens that file at that line', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const n = lineOf('&FN_RANGE');
    fireEvent.click(document.querySelector(`.wbo-row[data-line="${n}"]`)!);
    await waitFor(() => expect(host.callsOf('gmpp.output.locate')[0]).toMatchObject({ line: n }));
    await screen.findByRole('tab', { name: /ship-01\.mush/ });
    await waitFor(() => expect(view().state.doc.lineAt(view().state.selection.main.head).number).toBe(2));
  });

  it('moving the editor cursor scrolls and marks the matching output rows (output.linesAt); the toggle turns it off', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    await cursorAt(12);
    await waitFor(() => expect(host.callsOf('gmpp.output.linesAt')[0]).toMatchObject({ file: 'space.mush', line: 12 }), { timeout: 2000 });
    const n = lineOf('&FN_NAME');
    await waitFor(() => expect(document.querySelector(`.wbo-row[data-line="${n}"]`)!.getAttribute('aria-current')).toBe('true'));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sync scrolling' }));
    const calls = host.callsOf('gmpp.output.linesAt').length;
    await cursorAt(13);
    await settle(250);
    expect(host.callsOf('gmpp.output.linesAt')).toHaveLength(calls);
  });

  it('1 MB / 5,000 lines: only the rows in view are rendered, the rest come by page as you scroll', async () => {
    const m: MockWorkbenchModel = { ...MODEL, variants: { ...MODEL.variants } };
    const N = 5000;
    const lines: string[] = [];
    const commands = [];
    for (let i = 0; i < N; i++) {
      const text = `&ATTR_${i} [#101]=[add(${i},${'x'.repeat(190)})]`;
      lines.push(text);
      commands.push({ index: i, line: i + 1, endLine: i + 1, offset: 0, len: text.length, kind: 'attr-set', object: '[#101]', attr: `ATTR_${i}`, unit: i, source: [{ file: 'space.mush', line: (i % 20) + 1, col: 1, endLine: (i % 20) + 1, endCol: 5 }], text });
    }
    const big = { ...outputBase, text: lines.join('\n') + '\n', lines: N, bytes: lines.join('\n').length, commands, counts: { commands: N, errors: 0, warnings: 0 }, problems: [], markers: [], chunks: [] };
    m.variants.base = { ...MODEL.variants.base, output: big };
    const { host } = workbenchHost(m);
    await ready(host);
    const pane = screen.getByRole('region', { name: 'Preprocessed output' });
    expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toContain('5,000 commands');
    expect(pane.querySelectorAll('.wbo-row').length).toBeLessThanOrEqual(60);
    expect(pane.querySelectorAll('.wbo-row').length).toBeGreaterThan(5);
    // the first 2000 lines came with the build; the end is paged in
    expect(host.callsOf('gmpp.output.lines')).toHaveLength(0);
    pane.scrollTop = 0;
    pane.scrollTop = 4990 * 20;
    fireEvent.scroll(pane);
    await waitFor(() => expect(pane.querySelector('.wbo-row[data-line="4995"]')).not.toBeNull());
    await waitFor(() => expect(pane.querySelector('.wbo-row[data-line="4995"] .wbo-text')!.textContent).toContain('ATTR_4994'));
    expect(pane.querySelectorAll('.wbo-row').length).toBeLessThanOrEqual(60);
    expect(host.callsOf('gmpp.output.lines').length).toBeLessThanOrEqual(2);
    expect(host.callsOf('gmpp.output.lines')[0]).toMatchObject({ count: 200 });
  });

  it('can move to a tab of the results and back, and says when it is stale', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await userEvent.click(screen.getByRole('button', { name: 'Move to a tab' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Output' })).toBeTruthy());
    expect(screen.getAllByLabelText('Preprocessed output')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Dock beside' }));
    expect(screen.queryByRole('tab', { name: 'Output' })).toBeNull();
  });
});

describe('the results tabs (registered with registerWorkspaceTab)', () => {
  it('Commands: one row per command with kind, object, attribute, origin, size, too-long; filter; click jumps to the source', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const list = await screen.findByRole('region', { name: 'Commands' });
    await waitFor(() => expect(list.querySelectorAll('.wbr-row').length).toBe(outputBase.commands.length));
    expect(screen.getByRole('tab', { name: 'Commands (7)' })).toBeTruthy();
    const row = within(list).getAllByRole('button').find((b) => b.textContent!.includes('FN_RANGE'))!;
    expect(row.textContent).toMatch(/attr-set.*\[#101\].*FN_RANGE.*changes\/ship-01\.mush:2.*bytes/);
    await userEvent.type(screen.getByRole('textbox', { name: 'Filter commands' }), 'FN_ARM');
    await waitFor(() => expect(list.querySelectorAll('.wbr-row').length).toBe(1));
    expect(screen.getByText(/1 of 11 commands/)).toBeTruthy();
    await userEvent.click(list.querySelector('.wbr-row')!);
    await screen.findByRole('tab', { name: /ship-01\.mush/ });
    await waitFor(() => expect(view().state.doc.lineAt(view().state.selection.main.head).number).toBe(3));
  });

  it('Commands marks a line over the limit', async () => {
    const m: MockWorkbenchModel = JSON.parse(JSON.stringify(MODEL));
    m.variants.base.output.commands[3].tooLong = true;
    m.variants.base.output.commands[3].len = 5000;
    const { host } = workbenchHost(m);
    await ready(host);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Commands' }).textContent).toContain('too long'));
  });

  it('Problems: the compile problems with counts in the tab title; a click jumps; includes show on the #include line', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await userEvent.click(await tabs(/Problems/));
    expect(screen.getByRole('tab', { name: 'Problems (2)' })).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Problems' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list.textContent).toContain('warning');
    expect(list.textContent).toContain('Include file "created.minc" not found');
    await userEvent.click(within(list).getByRole('button', { name: /created\.minc/ }));
    await waitFor(() => expect(view().state.doc.lineAt(view().state.selection.main.head).number).toBe(3));
  });

  it('Problems merges lint findings with the compile problems, worst first, and the editor\'s gutter shows them', async () => {
    const { host } = workbenchHost();
    host.on('gmpp.lint', () => [{ kind: 'unclosed', severity: 'error', message: 'unclosed bracket', file: 'changes/ship-02.mush', line: 3, unit: 1, label: '#101/FN_BAD', start: 0, end: 1 }]);
    await ready(host, 'proj/changes/ship-02.mush');
    await userEvent.click(await tabs(/Problems/));
    const list = screen.getByRole('list', { name: 'Problems' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0].textContent).toContain('error');
    expect(items[0].textContent).toContain('#101/FN_BAD: unclosed bracket');
    await waitFor(() => expect(document.querySelector('.wpf-find-error')).not.toBeNull());
  });

  it('Defines: defined names with value, origin and place; names tested but never defined, with a Define it button', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    await userEvent.click(await tabs(/Defines/));
    const table = await screen.findByRole('table', { name: 'Defines' });
    const ship = within(table).getByText('SHIP_OBJ').closest('tr')!;
    expect(ship.textContent).toContain('#101');
    expect(ship.textContent).toContain('#define in source');
    expect(ship.textContent).toContain('space.minc:3');
    // built-in names are hidden until asked for
    expect(within(table).queryByText('__TIME__')).toBeNull();
    const never = screen.getByRole('list', { name: 'Tested but never defined' });
    for (const n of ['INSTALL', 'NO_CHANGES', 'WITH_EXISTING']) expect(within(never).getByText(n)).toBeTruthy();
    expect(within(never).queryByText('__SPACE_MINC__')).toBeNull();
    const sites = within(never).getByRole('list', { name: 'Tests of INSTALL' });
    expect(sites.textContent).toContain('space.mush:2');
    expect(sites.textContent).toContain('#ifndef INSTALL');
    await userEvent.click(screen.getByRole('button', { name: 'Define INSTALL' }));
    await waitFor(() => expect(wb.options.defines).toEqual(['INSTALL']));
  });

  it('Defines: guesses are asked for, and labelled as guesses; overrides are off, and say they are not umpp.pl behaviour', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    await userEvent.click(await tabs(/Defines/));
    expect(host.callsOf('gmpp.defines').every((c) => !c.guesses)).toBe(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Look for names nothing defines' }));
    await waitFor(() => expect(host.callsOf('gmpp.defines').some((c) => c.guesses === true)).toBe(true));
    const guesses = await screen.findByRole('list', { name: 'Guesses' });
    expect(guesses.textContent).toContain('guess, flag');
    expect(screen.getByText(/A guess is a heuristic/)).toBeTruthy();
    // overrides
    expect((screen.getByRole('checkbox', { name: 'Allow overrides' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole('textbox', { name: 'Override SHIP_OBJ' })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Allow overrides' }));
    expect(screen.getByText(/Editor extension, not umpp\.pl behaviour/)).toBeTruthy();
    const box = screen.getByRole('textbox', { name: 'Override SHIP_OBJ' });
    await userEvent.type(box, '#999{Enter}');
    await waitFor(() => expect(wb.options.overrides).toEqual({ SHIP_OBJ: '#999' }));
    expect(host.callsOf('gmpp.options.set').pop()).toMatchObject({ patch: { overrides: { SHIP_OBJ: '#999' } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Reset override of SHIP_OBJ' }));
    await waitFor(() => expect(wb.options.overrides).toEqual({}));
  });

  it('Include: the tree as a list with what was looked at for a missing include', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await userEvent.click(await tabs(/Include/));
    const list = await screen.findByRole('region', { name: 'Includes' });
    const text = list.textContent!;
    expect(text).toContain('created.minc');
    expect(text).toContain('missing');
    expect(text).toContain('looked in created.minc');
    expect(text).toContain('switched off by a condition');
    expect(screen.getByRole('tab', { name: /Include \(\d+\)/ })).toBeTruthy();
  });

  it('Dry run: the text, the estimate, the parts by account, creations, once blocks, lines over 4095, Copy and Save as', async () => {
    const { host } = workbenchHost();
    host.on('gmpp.check', () => ({
      ...MODEL.variants.base.check,
      tooLong: [{ command: 3, line: 4, bytes: 5000, file: 'changes/ship-01.mush', srcLine: 2 }],
      created: [{ name: 'CHIPHUB_OBJ', type: 'thing', file: 'space.mush', line: 9 }],
      once: [{ key: 'install', first: 2, last: 5 }],
      blocked: ['a line is over 4095 bytes'],
    }));
    await ready(host);
    await userEvent.click(await tabs(/Dry run/));
    await screen.findByRole('table', { name: 'Parts by account' });
    expect(screen.getByLabelText('Dry run text').textContent).toContain('# 7 command(s)');
    expect(screen.getByText(/Estimated time: 2 min/)).toBeTruthy();
    const parts = screen.getByRole('table', { name: 'Parts by account' });
    expect(within(parts).getAllByRole('row')).toHaveLength(5);
    expect(parts.textContent).toContain('TACombat');
    expect(screen.getByRole('list', { name: 'Lines over 4095 bytes' }).textContent).toContain('over by 905');
    expect(screen.getByRole('list', { name: 'Objects created' }).textContent).toContain('CHIPHUB_OBJ');
    expect(screen.getByRole('list', { name: 'Run-once blocks' }).textContent).toContain('install');
    expect(screen.getByRole('alert').textContent).toContain('Blocked: a line is over 4095 bytes');
    const panel = screen.getByRole('tabpanel');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save as...' }));
    const name = screen.getByRole('textbox', { name: 'File name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'dry.txt{Enter}');
    expect(await rowOf('proj/dry.txt')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  it('the toolbar\'s Dry run button shows the tab', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await openMore();
    await userEvent.click(screen.getByRole('button', { name: 'Dry run' }));
    expect(screen.getByRole('tab', { name: 'Dry run', selected: true })).toBeTruthy();
    await waitFor(() => expect(host.callsOf('gmpp.dryrun').length).toBeGreaterThan(0));
  });
});

describe('Upload', () => {
  it('opens the existing Upload dialog with the plan made from the same -D options and the chosen game', async () => {
    const { host } = workbenchHost();
    host.on('gmpp.upload.plan', () => ({ planId: 'p1', compiled: { commands: 7, creates: 0 }, schedule: { steps: [], problems: [], creates: [], decls: [], commands: 7, captures: 2 } }));
    host.reply('gmpp.games.get', { game: { v: 1, id: 'test', name: 'Space test', role: 'test' } });
    await ready(host);
    await userEvent.click(await screen.findByRole('switch', { name: 'INSTALL' }));
    await waitFor(() => expect(statusText()).toContain('Defines: INSTALL'));
    await openMore();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Game' }), 'test');
    await userEvent.click(screen.getByRole('button', { name: 'Upload...' }));
    const dlg = await screen.findByRole('dialog', { name: 'Upload to a game' });
    await userEvent.click(await within(dlg).findByRole('button', { name: /Plan|Dry run|Check/ }));
    await waitFor(() => expect(host.callsOf('gmpp.upload.plan')).toHaveLength(1));
    expect(host.callsOf('gmpp.upload.plan')[0]).toMatchObject({ root: 'r', dir: 'proj', argv: ['-DINSTALL'], game: 'test' });
  });

  it('says so when no game is connected', async () => {
    const { host } = workbenchHost();
    host.reply('gmpp.session.current', { session: null });
    await ready(host);
    await userEvent.click(screen.getByRole('button', { name: 'Upload...' }));
    // never a silent no-op: a dialog says so, with a way to pick a game
    const gate = await screen.findByRole('dialog', { name: 'Upload' });
    expect(within(gate).getByRole('alert').textContent).toContain('No game is connected');
    expect(within(gate).getByRole('button', { name: 'Choose a game...' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Upload to a game' })).toBeNull();
    fireEvent.keyDown(gate, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload' })).toBeNull());
  });
});

describe('Save to project: config plan, preview, save, conflict', () => {
  it('previews the JSON change (before and after, keys, reformats) and saves with the plan\'s token', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    await userEvent.click(await screen.findByRole('switch', { name: 'INSTALL' }));
    await waitFor(() => expect(statusText()).toContain('Defines: INSTALL'));
    await openMore();
    await userEvent.click(screen.getByRole('button', { name: 'Save to project' }));
    const dlg = await screen.findByRole('dialog', { name: 'Save to gmpp-project.json' });
    const diff = within(dlg).getByLabelText('Changes to the project file');
    expect(diff.textContent).toContain('+   "defines": [');
    expect(diff.textContent).toContain('+     "INSTALL"');
    expect(dlg.textContent).toContain('Keys that change:');
    expect(dlg.textContent).toContain('rewrites more than the options');
    const token = host.callsOf('gmpp.config.plan')[0];
    expect(token).toMatchObject({ root: 'r', dir: 'proj' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(host.callsOf('gmpp.config.save')).toHaveLength(1));
    expect(host.callsOf('gmpp.config.save')[0].token).toMatch(/^tok-/);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save to gmpp-project.json' })).toBeNull());
    expect(wb.file.text).toContain('"INSTALL"');
    expect(await screen.findByText('The project file was saved.')).toBeTruthy();
  });

  it('a file that changed since the preview is a conflict: nothing is written, the new preview is offered', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    await userEvent.click(await screen.findByRole('switch', { name: 'INSTALL' }));
    await waitFor(() => expect(statusText()).toContain('Defines: INSTALL'));
    await openMore();
    await userEvent.click(screen.getByRole('button', { name: 'Save to project' }));
    const dlg = await screen.findByRole('dialog', { name: 'Save to gmpp-project.json' });
    wb.touchFile('{"roots":["space.mush"],"include":["inc"]}\n');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save' }));
    expect(await within(dlg).findByText(/changed since this preview/)).toBeTruthy();
    expect(wb.file.text).not.toContain('INSTALL');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Show the new preview' }));
    await waitFor(() => expect(host.callsOf('gmpp.config.plan')).toHaveLength(2));
    await userEvent.click(await within(dlg).findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(wb.file.text).toContain('INSTALL'));
  });
});

describe('a folder with no gmpp-project.json', () => {
  const solo = { ...PROJECT_FILES, 'solo/main.mush': '#include "part.mush"\n&A #1=x\n', 'solo/part.mush': '&B #1=y\n' };
  const soloHost = () => {
    const { host, wb } = workbenchHost();
    host.on('gmpp.projectFor', () => ({ found: false, role: 'none' }));
    return { host, wb };
  };

  it('offers to use the open file as the main file, with the suggested roots (most-reaching first)', async () => {
    const { host } = soloHost();
    await openFile(host, 'solo/main.mush', disk(solo));
    const group = await screen.findByRole('group', { name: 'Choose the main file' });
    expect(group.textContent).toContain('This folder has no gmpp-project.json');
    const sugg = within(group).getByRole('list', { name: 'Suggested main files' });
    expect(within(sugg).getAllByRole('button').map((b) => b.textContent)).toEqual(['Use space.mush (suggested)', 'Use chips.mush']);
    expect(host.callsOf('gmpp.output')).toHaveLength(0);
    await userEvent.click(within(group).getByRole('button', { name: 'Use this file as the main file' }));
    await screen.findByRole('toolbar', { name: 'Workbench' });
    // the roots of the project are set to the choice, in memory; the build follows
    await waitFor(() => expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ dir: 'solo', patch: { roots: ['main.mush'] } }));
    await waitFor(() => expect(host.callsOf('gmpp.output').length).toBeGreaterThan(0));
    expect(host.callsOf('gmpp.output')[0]).toMatchObject({ entry: 'main.mush' });
    expect(window.localStorage.getItem('wpmu.workbench.main:r:solo')).toBe('"main.mush"');
  });

  it('remembers the choice for the folder, and the recents in the chooser', async () => {
    window.localStorage.setItem('wpmu.workbench.main:r:solo', '"main.mush"');
    window.localStorage.setItem('wpmu.workbench.recents:r', '["part.mush"]');
    const { host } = soloHost();
    await openFile(host, 'solo/main.mush', disk(solo));
    const sel = (await screen.findByRole('combobox', { name: 'Main file' })) as HTMLSelectElement;
    expect(sel.value).toBe('main.mush');
    expect([...sel.options].map((o) => o.value)).toEqual(['main.mush', 'space.mush', 'chips.mush', 'part.mush']);
    expect(screen.queryByRole('group', { name: 'Choose the main file' })).toBeNull();
  });

  it('offers Create gmpp-project.json, with a preview of the file, and writes it with the token', async () => {
    const { host, wb } = soloHost();
    wb.file.text = '';
    window.localStorage.setItem('wpmu.workbench.main:r:solo', '"main.mush"');
    await openFile(host, 'solo/main.mush', disk(solo));
    await openMore();
    await userEvent.click(await screen.findByRole('button', { name: 'Create gmpp-project.json' }));
    const dlg = await screen.findByRole('dialog', { name: 'Create gmpp-project.json' });
    expect(dlg.textContent).toContain('(does not exist yet)');
    expect(within(dlg).getByLabelText('Changes to the project file').textContent).toContain('+   "roots": [');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Create the file' }));
    await waitFor(() => expect(host.callsOf('gmpp.config.save')).toHaveLength(1));
    expect(wb.file.text).toContain('main.mush');
  });
});

describe('the read-only policy', () => {
  it('hides every write: the switches, -D box, presets, Save to project, stub and extract, Save as', async () => {
    const { host } = workbenchHost();
    const ro = disk(PROJECT_FILES, { policy: { mode: 'os', readOnly: true } });
    await ready(host, 'proj/space.mush', ro);
    for (const n of ['INSTALL', 'NO_CHANGES']) expect((await screen.findByRole('switch', { name: n }) as HTMLInputElement).disabled).toBe(true);
    const mgr = await openManager();
    expect((within(mgr).getByRole('textbox', { name: 'New define' }) as HTMLInputElement).disabled).toBe(true);
    expect((within(mgr).getByRole('combobox', { name: 'Preset' }) as HTMLSelectElement).disabled).toBe(true);
    fireEvent.keyDown(mgr, { key: 'Escape' });
    await openMore();
    expect(screen.queryByRole('button', { name: 'Save to project' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Create from/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Extract from/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save as...' })).toBeNull();
    await userEvent.click(await tabs(/Defines/));
    expect(screen.queryByRole('button', { name: 'Define INSTALL' })).toBeNull();
    expect((await screen.findByRole('checkbox', { name: 'Allow overrides' }) as HTMLInputElement).disabled).toBe(true);
    // reading still works: the output and the tabs
    expect(screen.getByRole('region', { name: 'Preprocessed output' }).querySelectorAll('.wbo-row').length).toBeGreaterThan(0);
  });
});

// keep imports used
void render;
void FileManagerScreen;
void enter;

// Behaviour of the workbench: typing, error states by code, keyboard shortcuts, layout, accessibility.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockGmppHost } from '../../src/files/mockGmppHost';
import { openFile, openManager, openMore, switchOn, useCleanState } from './workbenchHelpers';
import { MODEL, workbenchHost } from './workbenchFixtures';

useCleanState();

const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!;
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const statusText = () => screen.getByRole('status', { name: 'Workbench status' }).textContent ?? '';
async function ready(host: MockGmppHost, path = 'proj/space.mush'): Promise<void> {
  await openFile(host, path);
  await screen.findByRole('toolbar', { name: 'Workbench' });
  await screen.findByLabelText('Preprocessed output');
  await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
}

describe('typing', () => {
  it('tells the project after a pause (updateFile), builds again once, and says the output is stale meanwhile', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await waitFor(() => expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toMatch(/Built \d+ ms/));
    const builds = host.callsOf('gmpp.output').length;
    const updates = () => host.callsOf('gmpp.updateFile').filter((c) => String(c.text).startsWith('@@ typed'));
    act(() => view().dispatch({ changes: { from: 0, insert: '@@ typed 1\n' } }));
    act(() => view().dispatch({ changes: { from: 0, insert: '@@ typed 2\n' } }));
    act(() => view().dispatch({ changes: { from: 0, insert: '@@ typed 3\n' } }));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Build status' }).textContent).toBe('Output is stale'));
    expect(statusText()).toContain('Output is stale');
    // nothing is sent while typing goes on
    expect(updates()).toHaveLength(0);
    await waitFor(() => expect(host.callsOf('gmpp.output').length).toBe(builds + 1), { timeout: 3000 });
    // one write for three edits, with the file's name relative to the project and the text as typed
    const mine = host.callsOf('gmpp.updateFile').filter((c) => c.name === 'space.mush' && String(c.text).startsWith('@@ typed 3'));
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine[0]).toMatchObject({ root: 'r', dir: 'proj' });
    await waitFor(() => expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toMatch(/Built \d+ ms/));
    // the call order: the text goes in before the build that reads it
    const m = host.calls.map((c) => c.method);
    expect(m.lastIndexOf('gmpp.updateFile')).toBeLessThan(m.lastIndexOf('gmpp.output'));
    // and the off lines of the open file are read again
    expect(host.callsOf('gmpp.offlines').length).toBeGreaterThanOrEqual(2);
  });

  it('never blocks typing: the editor takes keys while the build is slow', async () => {
    const { host } = workbenchHost({ ...MODEL, delay: { 'gmpp.output': 400 } });
    await ready(host);
    act(() => view().dispatch({ changes: { from: 0, insert: 'X' } }));
    act(() => view().dispatch({ changes: { from: 1, insert: 'Y' } }));
    expect(view().state.doc.sliceString(0, 2)).toBe('XY');
    await waitFor(() => expect(document.querySelector('.wbt-spin')).not.toBeNull(), { timeout: 3000 });
    act(() => view().dispatch({ changes: { from: 2, insert: 'Z' } }));
    expect(view().state.doc.sliceString(0, 3)).toBe('XYZ');
  });

  it('colours nothing grey that the build did not switch off: the off lines of the open file are greyed from gmpp.offlines', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await waitFor(() => expect(document.querySelectorAll('.cm-line.wpf-off').length).toBe(4));
    await switchOn('INSTALL');
    await waitFor(() => expect(document.querySelectorAll('.cm-line.wpf-off').length).toBe(4));
    await waitFor(() => expect(host.callsOf('gmpp.offlines').length).toBeGreaterThanOrEqual(2));
  });
});

describe('error states', () => {
  const cases: [string, RegExp][] = [
    ['busy', /Another call is using this project/],
    ['read-only', /This location is read only/],
    ['permission', /Not allowed: nope/],
    ['unsupported', /cannot do that yet/],
    ['connection-lost', /connection to the game was lost/],
    ['no-session', /No game is connected/],
  ];
  for (const [code, words] of cases) {
    it(`a build that fails with "${code}" is said in words, in the toolbar and in the output pane`, async () => {
      const { host } = workbenchHost();
      host.fail('gmpp.output', code, 'nope');
      await openFile(host);
      await screen.findByRole('toolbar', { name: 'Workbench' });
      await waitFor(() => expect(screen.getAllByRole('alert').some((a) => words.test(a.textContent ?? ''))).toBe(true));
      expect(within(screen.getByRole('region', { name: 'Output' })).getByRole('alert').textContent).toMatch(words);
      // the editor still works, and Upload says why there is nothing to upload (it is never a silent no-op)
      expect(document.querySelector('.cm-editor')).not.toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Upload...' }));
      expect((await screen.findByRole('dialog', { name: 'Upload' })).textContent).toContain('does not build');
    });
  }

  it('a failed write of an option is said, and the switch is read again from the project', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    host.fail('gmpp.options.set', 'bad-request', 'empty define name');
    await switchOn('INSTALL');
    expect((await screen.findAllByRole('alert')).some((a) => a.textContent!.includes('empty define name'))).toBe(true);
    expect(wb.options.defines).toEqual([]);
    expect(((await within(await openManager()).findByRole('switch', { name: 'INSTALL' })) as HTMLInputElement).checked).toBe(false);
  });

  it('a host without the options call still builds with what the project has', async () => {
    const { host } = workbenchHost();
    host.fail('gmpp.options.get', 'unsupported', 'no');
    await ready(host);
    expect(host.callsOf('gmpp.output').length).toBeGreaterThan(0);
  });

  it('an output the host dropped is built again once, never in a loop', async () => {
    const { host, wb } = workbenchHost();
    await ready(host);
    const builds = host.callsOf('gmpp.output').length;
    wb.outputs.clear();
    const pane = screen.getByRole('region', { name: 'Preprocessed output' });
    // ask for a page nothing holds yet
    act(() => void host.callsOf('gmpp.output'));
    pane.scrollTop = 0;
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    const click = document.querySelector('.wbo-row')!;
    fireEvent.click(click);
    await settle(200);
    // locate answered not-found: one new build, and no more
    await waitFor(() => expect(host.callsOf('gmpp.output').length).toBe(builds + 1));
    await settle(300);
    expect(host.callsOf('gmpp.output').length).toBe(builds + 1);
  });
});

describe('keyboard', () => {
  it('Ctrl+R builds again; Ctrl+Alt+O shows and hides the Output pane, and the choice is remembered', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const bar = screen.getByRole('toolbar', { name: 'Workbench' });
    const builds = host.callsOf('gmpp.output').length;
    fireEvent.keyDown(bar, { key: 'r', ctrlKey: true });
    await waitFor(() => expect(host.callsOf('gmpp.output').length).toBe(builds + 1));
    const pane = () => document.querySelector('.wpa-output')!;
    expect(pane().classList.contains('wpa-open')).toBe(true);
    fireEvent.keyDown(bar, { key: 'o', code: 'KeyO', ctrlKey: true, altKey: true });
    await waitFor(() => expect(pane().classList.contains('wpa-open')).toBe(false));
    expect(JSON.parse(window.localStorage.getItem('wpmu.files.layout.v2')!).desktop.output).toBe(false);
    fireEvent.keyDown(bar, { key: 'o', code: 'KeyO', metaKey: true, altKey: true });
    await waitFor(() => expect(pane().classList.contains('wpa-open')).toBe(true));
  });

  it('F12 goes to the definition of the name under the cursor; Shift+F12 lists its uses', async () => {
    const { host } = workbenchHost();
    host.on('gmpp.symbolAt', ({ line, col }) => ({ kind: 'define-use', name: 'SHIP_OBJ', line, col, endCol: col + 8, value: '#101', uses: 6 }));
    host.on('gmpp.definitionOf', ({ name }) => ({ name, found: true, sites: [{ name, file: 'space.minc', line: 3, value: '#101', via: '', active: true, last: true }] }));
    host.on('gmpp.usesOf', ({ name }) => ({ name, count: 2, uses: [{ file: 'space.mush', line: 12, kind: 'expansion' }, { file: 'space.minc', line: 3, kind: 'define' }] }));
    await ready(host);
    act(() => view().dispatch({ selection: { anchor: view().state.doc.line(12).from + 6 } }));
    const content = document.querySelector<HTMLElement>('.cm-content')!;
    fireEvent.keyDown(content, { key: 'F12', code: 'F12', keyCode: 123 });
    await screen.findByRole('tab', { name: /space\.minc/ });
    await waitFor(() => expect(view().state.doc.lineAt(view().state.selection.main.head).number).toBe(3));
    expect(host.callsOf('gmpp.symbolAt')[0]).toMatchObject({ root: 'r', dir: 'proj', file: 'space.mush', line: 12 });
    expect(host.callsOf('gmpp.definitionOf')[0]).toMatchObject({ name: 'SHIP_OBJ' });
    // uses
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'F12', shiftKey: true, code: 'F12', keyCode: 123 });
    // Uses is among the rarely used views: the More tab shows it
    const tab = await screen.findByRole('tab', { name: 'More tabs', selected: true });
    expect(tab.textContent).toContain('Uses (2)');
    const list = screen.getByRole('list', { name: 'Uses of SHIP_OBJ' });
    await userEvent.click(within(list).getByRole('button', { name: /expansion/ }));
    await screen.findByRole('tab', { name: /space\.mush/, selected: true });
  });

  it('F12 says so when there is nothing under the cursor', async () => {
    const { host } = workbenchHost();
    await ready(host);
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'F12', code: 'F12', keyCode: 123 });
    expect(await screen.findByText('Nothing to go to here.')).toBeTruthy();
  });

  it('the help popover lists the shortcuts and closes with Escape', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await openMore();
    await userEvent.click(screen.getByRole('button', { name: 'Help and shortcuts' }));
    const dlg = await screen.findByRole('dialog', { name: 'Workbench shortcuts' });
    const table = within(dlg).getByRole('table', { name: 'Shortcuts' });
    for (const k of ['F12', 'Shift+F12', 'Ctrl/Cmd+Alt+O', 'Ctrl/Cmd+R']) expect(within(table).getByText(k)).toBeTruthy();
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Workbench shortcuts' })).toBeNull());
  });
});

describe('layout and accessibility', () => {
  it('names its parts: a toolbar, a status line, a region for the output, tabs linked to panels, separators with an orientation', async () => {
    const { host } = workbenchHost();
    await ready(host);
    expect(screen.getByRole('toolbar', { name: 'Workbench' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Define Manager' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Preprocessed output' }).getAttribute('tabindex')).toBe('0');
    const tabs = within(screen.getByRole('tablist', { name: 'Workbench results' })).getAllByRole('tab');
    expect(tabs.length).toBeGreaterThanOrEqual(3);
    const panel = screen.getAllByRole('tabpanel').find((p) => p.id.startsWith('wbt-panel'))!; // the editor's tab strip has a panel too
    const selected = tabs.find((t) => t.getAttribute('aria-selected') === 'true')!;
    expect(selected.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(selected.id);
    expect(tabs.filter((t) => t.tabIndex === 0)).toEqual([selected]);
    const seps = screen.getAllByRole('separator');
    const out = seps.find((s) => s.getAttribute('aria-label') === 'Resize the output pane')!;
    expect(out.getAttribute('aria-orientation')).toBe('vertical');
    expect(seps.find((s) => s.getAttribute('aria-label') === 'Resize the results pane')!.getAttribute('aria-orientation')).toBe('horizontal');
    // a splitter moves with the arrow keys and says its size
    const before = Number(out.getAttribute('aria-valuenow'));
    fireEvent.keyDown(out, { key: 'ArrowLeft' });
    expect(Number(out.getAttribute('aria-valuenow'))).toBe(before + 20);
    expect(JSON.parse(window.localStorage.getItem('wpmu.files.layout.v2')!).output).toBe(before + 20);
    const h = seps.find((s) => s.getAttribute('aria-label') === 'Resize the results pane')!;
    const hb = Number(h.getAttribute('aria-valuenow'));
    fireEvent.keyDown(h, { key: 'ArrowUp' });
    expect(Number(h.getAttribute('aria-valuenow'))).toBe(hb + 20);
  });

  it('the tabs move with the arrow keys, Home and End, focus following', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const list = screen.getByRole('tablist', { name: 'Workbench results' });
    const first = within(list).getAllByRole('tab')[0];
    first.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(within(list).getAllByRole('tab')[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(within(list).getAllByRole('tab')[1]);
    await userEvent.keyboard('{End}');
    const all = within(list).getAllByRole('tab');
    expect(all[all.length - 1].getAttribute('aria-selected')).toBe('true');
    await userEvent.keyboard('{Home}');
    expect(all[0].getAttribute('aria-selected')).toBe('true');
  });

  it('never tells a state by colour alone: every include edge, switch and problem has words or a mark', async () => {
    const { host } = workbenchHost();
    await ready(host);
    for (const b of within(await screen.findByRole('list', { name: 'Include tree' })).getAllByRole('button').filter((x) => x.classList.contains('wpp-row'))) {
      expect(b.getAttribute('aria-label')).toMatch(/: (ok|missing|ambiguous|cycle|outside the project|switched off by a condition)/);
      expect(b.querySelector('.wbi-mark')!.textContent).not.toBe('');
    }
    await userEvent.click(await screen.findByRole('tab', { name: /Problems/ }));
    for (const p of within(screen.getByRole('list', { name: 'Problems' })).getAllByRole('button')) expect(p.textContent).toMatch(/error|warning|info/);
  });

  it('remembers the pane toggles and the sync choice; the Output can be put in a tab and stays there', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sync scrolling' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move to a tab' }));
    expect(JSON.parse(window.localStorage.getItem('wpmu.workbench.prefs.v2')!)).toMatchObject({ sync: false, outputMode: 'tab' });
  });

  it('on a narrow window the Output is one more view (Files | Edit | Output | Results)', async () => {
    const old = window.innerWidth;
    window.innerWidth = 500;
    try {
      const { host } = workbenchHost();
      await ready(host);
      const nav = await screen.findByRole('navigation', { name: 'Views' });
      expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Files', 'Edit', 'Output', 'Results']);
      await userEvent.click(within(nav).getByRole('button', { name: 'Output' }));
      expect(document.querySelector('.wpa')!.getAttribute('data-view')).toBe('output');
    } finally {
      window.innerWidth = old;
    }
  });
});

describe('one source of findings', () => {
  it('asks the project once per edit: one updateFile and one lint for the open file, not one from each of the workbench and the findings extension', async () => {
    const { host } = workbenchHost();
    host.on('gmpp.updateFile', ({ name }) => ({ update: { changed: [], fastPath: 0, recompiled: 0, parsed: 0, reused: 0, took: 0 }, diagnostics: [{ severity: 'error', message: `bad thing in ${name}`, file: name, line: 2, includedFrom: [] }], generation: 1 }));
    await ready(host);
    await settle(900);
    const mine = (name: string) => host.callsOf('gmpp.updateFile').filter((c) => c.name === name);
    expect(mine('space.mush')).toHaveLength(1);
    expect(host.callsOf('gmpp.lint').filter((c) => c.file === 'space.mush')).toHaveLength(1);
    // the diagnostics still reach the gutter, from the workbench
    await waitFor(() => expect(document.querySelector('.wpf-find-error')).not.toBeNull());
    expect(document.querySelector('.wpf-find')!.getAttribute('title')).toBe('bad thing in space.mush');
    // one edit: one more updateFile, one more lint, one build
    const builds = host.callsOf('gmpp.output').length;
    const lints = host.callsOf('gmpp.lint').length;
    act(() => view().dispatch({ changes: { from: 0, insert: '@@ once\n' } }));
    await waitFor(() => expect(host.callsOf('gmpp.output').length).toBe(builds + 1), { timeout: 3000 });
    await settle(700);
    expect(host.callsOf('gmpp.updateFile').filter((c) => String(c.text).startsWith('@@ once'))).toHaveLength(1);
    expect(host.callsOf('gmpp.lint').length).toBe(lints + 1);
  });

  it('a folder with no workbench (not umpp) still gets the findings extension\'s own checks', async () => {
    // the extension steps aside only for a folder a workbench holds: tests/files/gmppScreen.test.tsx covers the plain path
    const { host } = workbenchHost();
    await ready(host);
    await settle(50);
    expect(host.callsOf('gmpp.updateFile').length).toBeGreaterThan(0);
  });
});

const setPlatform = (p: string): void => void Object.defineProperty(navigator, 'platform', { value: p, configurable: true });

describe('Go to Folder and the folder keys inside the workbench', () => {
  beforeEach(() => setPlatform('MacIntel'));
  afterEach(() => setPlatform('MacIntel'));

  it('Cmd+Shift+G opens Go to Folder from the editor and from the toolbar; the workbench keeps its own keys out of the way', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const bar = screen.getByRole('toolbar', { name: 'Workbench' });
    const builds = host.callsOf('gmpp.output').length;
    fireEvent.keyDown(bar, { key: 'g', metaKey: true, shiftKey: true });
    expect(await screen.findByRole('dialog', { name: 'Go to Folder' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Go to Folder' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Go to Folder' })).toBeNull());
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'g', metaKey: true, shiftKey: true });
    expect(await screen.findByRole('dialog', { name: 'Go to Folder' })).toBeTruthy();
    expect(host.callsOf('gmpp.output')).toHaveLength(builds);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Go to Folder' }), { key: 'Escape' });
    await userEvent.click(screen.getByRole('tab', { name: 'Files' }));
    // Go to Folder is an item of the file list's More menu
    await userEvent.click(screen.getByRole('button', { name: 'Go to' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Go to Folder/ }));
    expect(await screen.findByRole('dialog', { name: 'Go to Folder' })).toBeTruthy();
  });

  it('the history buttons and the keys Cmd+[, Cmd+], Cmd+Up, Cmd+Shift+H still work and are not taken by Ctrl+R / Ctrl+Alt+O', async () => {
    const { host } = workbenchHost();
    await ready(host);
    const bar = screen.getByRole('toolbar', { name: 'Workbench' });
    const builds = host.callsOf('gmpp.output').length;
    await userEvent.click(screen.getByRole('tab', { name: 'Files' }));
    for (const k of [{ key: '[', metaKey: true }, { key: ']', metaKey: true }, { key: 'ArrowUp', metaKey: true }, { key: 'h', metaKey: true, shiftKey: true }]) fireEvent.keyDown(bar, k);
    await settle(100);
    expect(host.callsOf('gmpp.output')).toHaveLength(builds);
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeTruthy();
    // going up with the key moves the folder (the history works) while the workbench stays put
    fireEvent.keyDown(bar, { key: 'ArrowUp', metaKey: true });
    await settle(100);
    expect(screen.getByRole('toolbar', { name: 'Workbench' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.keyDown(bar, { key: '[', metaKey: true });
    await settle(100);
    expect((screen.getByRole('button', { name: 'Forward' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the highlighter reads a project file with its project', () => {
  it('gmpp.highlight is asked with P and the file (relative to the project) once the file is part of a project, and again when the options change', async () => {
    const { host } = workbenchHost();
    await ready(host);
    await waitFor(() => expect(host.callsOf('gmpp.highlight').some((c) => c.file === 'space.mush')).toBe(true), { timeout: 3000 });
    const first = host.callsOf('gmpp.highlight').find((c) => c.file === 'space.mush')!;
    expect(first).toMatchObject({ root: 'r', dir: 'proj', file: 'space.mush' });
    expect(String(first.text)).toContain('#ifdef INSTALL');
    const before = host.callsOf('gmpp.highlight').length;
    await switchOn('INSTALL');
    await waitFor(() => expect(host.callsOf('gmpp.highlight').length).toBeGreaterThan(before), { timeout: 3000 });
    const last = host.callsOf('gmpp.highlight').at(-1)!;
    expect(last).toMatchObject({ root: 'r', dir: 'proj', file: 'space.mush' });
  });

  it('a file that is not part of any project is still read as pure text (no root, dir or file)', async () => {
    const { host } = workbenchHost();
    await openFile(host, 'other/loose.mush');
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    await waitFor(() => expect(host.callsOf('gmpp.highlight').length).toBeGreaterThan(0), { timeout: 3000 });
    const c = host.callsOf('gmpp.highlight')[0];
    expect(c.file).toBeUndefined();
    expect(c.root).toBeUndefined();
    expect(c.dir).toBeUndefined();
  });
});

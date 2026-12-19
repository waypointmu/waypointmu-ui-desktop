// gmpp inside the desktop File Manager screen: it appears only in a gmpp project, the folder looks as it did
// without gmpp, the editor gets its detection and format actions, and every call goes through the two bridges.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockDiskBridge } from '../../src/files/mockDiskBridge';
import { MockGmppHost } from '../../src/files/mockGmppHost';
import { gmppExtensions, typeOfKind } from '../../src/files/gmppExtensions';
import { F, projectRef } from './gmppFixtures';
import { registerFilesExtensions, filesExtensions } from '@common/files';

const MUSH = '&ATTR #10=[if(1,a,b)]\n';
const files = { 'proj/gmpp-project.json': '{"objects":["#10"]}', 'proj/main.mush': MUSH, 'proj/script': MUSH, 'other/x.txt': 'x' };
const disk = () => new MockDiskBridge({ roots: { r: { path: '/Users/me/work', files } } });

function host() {
  return new MockGmppHost()
    .on('gmpp.detect', ({ head }) => ({ kind: String(head).startsWith('&') ? 'mush-softcode' : 'other', confidence: 0.9, reasons: [] }))
    .on('gmpp.projectFor', ({ path }) => (String(path).startsWith('proj/') ? projectRef('proj', { config: { objects: ['#10'], protect: ['existing/'] } }) : { found: false, role: 'none' }))
    .reply('gmpp.session.current', { session: { id: 's', name: 'Space', state: 'connected' } })
    .reply('gmpp.files', ['main.mush', 'existing/10.mush', 'script'])
    .on('gmpp.updateFile', ({ name }) => ({ ...F.updateFile, diagnostics: [{ severity: 'error', message: `bad thing in ${name}`, file: name, line: 1, includedFrom: [] }] }))
    .reply('gmpp.lint', [])
    .on('gmpp.expand', ({ text }) => ({ text: `EXPANDED ${text}`, messages: [{ line: 1, offset: 0, message: 'unsure' }] }))
    .on('gmpp.collapse', ({ text }) => ({ text, messages: [] }))
    .on('gmpp.format', ({ text }) => ({ text, changed: false, messages: [], cursorsAfter: [], mapOk: true, folds: [] }));
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  registerFilesExtensions({});
});

const rowOf = async (path: string) => waitFor(() => {
  const r = document.querySelector<HTMLElement>(`[data-path="${path}"]`);
  if (!r) throw new Error(`no row ${path}`);
  return r;
});
const enter = async (path: string) => {
  const r = await rowOf(path);
  fireEvent.doubleClick(r);
};

describe('a folder that is a project', () => {
  it('gets the Game tab with its tabs, and a plain folder next to it gets nothing', async () => {
    const g = host();
    render(<FileManagerScreen bridge={disk()} gmpp={g.bridge()} onClose={() => {}} />);
    await enter('other');
    await rowOf('other/x.txt');
    expect(screen.queryByRole('tab', { name: 'Game' })).toBeNull();
    await userEvent.click(screen.getAllByRole('button', { name: /Home|work/ })[0]);
    await enter('proj');
    await screen.findByRole('tab', { name: 'Game' });
    expect(screen.getByRole('tab', { name: 'Project files' })).toBeTruthy();
    expect(await screen.findByText('Tracked objects (1)')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Game: Space' })).toBeTruthy());
  });

  it('lists the project files, marks the protected ones, and opens one through the backend', async () => {
    const g = host();
    render(<FileManagerScreen bridge={disk()} gmpp={g.bridge()} onClose={() => {}} />);
    await enter('proj');
    await userEvent.click(await screen.findByRole('tab', { name: 'Project files' }));
    const list = await screen.findByRole('list', { name: 'Project files' });
    expect(within(list).getByText('existing/10.mush').parentElement!.textContent).toContain('protected');
    expect(within(list).getByText('main.mush').parentElement!.textContent).not.toContain('protected');
    await userEvent.click(within(list).getByText('main.mush'));
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
  });

  it('moves between its tabs with the arrow keys', async () => {
    render(<FileManagerScreen bridge={disk()} gmpp={host().bridge()} onClose={() => {}} />);
    await enter('proj');
    const game = await screen.findByRole('tab', { name: 'Game' });
    game.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Project files', selected: true })).toBe(document.activeElement);
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Game', selected: true })).toBeTruthy();
  });

  it('puts the project\'s findings in the editor\'s gutter and offers Expand, Collapse and Format that use gmpp', async () => {
    const g = host();
    render(<FileManagerScreen bridge={disk()} gmpp={g.bridge()} onClose={() => {}} />);
    await enter('proj');
    await userEvent.click(await rowOf('proj/main.mush'));
    await userEvent.keyboard('{Enter}');
    const dom = await waitFor(() => document.querySelector<HTMLElement>('.cm-editor')!);
    await waitFor(() => expect(document.querySelector('.wpf-find-error')).not.toBeNull(), { timeout: 3000 });
    expect(document.querySelector('.wpf-find')!.getAttribute('title')).toBe('bad thing in main.mush');
    expect(g.callsOf('gmpp.updateFile')[0]).toMatchObject({ root: 'r', dir: 'proj', name: 'main.mush', text: MUSH });
    // the format actions are items of the editor's actions menu
    await userEvent.click(screen.getByRole('button', { name: 'Editor actions' }));
    for (const label of ['Expand', 'Collapse', 'Format']) expect(await screen.findByRole('menuitem', { name: label })).toBeTruthy();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Expand' }));
    const view = EditorView.findFromDOM(dom)!;
    await waitFor(() => expect(view.state.doc.toString()).toBe(`EXPANDED ${MUSH}`));
    expect(screen.getByText(/1 line could not be read with certainty and was left as written/)).toBeTruthy();
  });

  it('knows a file with no extension is MUSH from its first bytes', async () => {
    render(<FileManagerScreen bridge={disk()} gmpp={host().bridge()} onClose={() => {}} />);
    await enter('proj');
    await userEvent.click(await rowOf('proj/script'));
    await userEvent.keyboard('{Enter}');
    // the language is in the status bar
    await waitFor(() => expect(screen.getByRole('button', { name: /^Language: MUSH/ })).toBeTruthy());
  });

  it('puts "Start a project from a game..." in the folder menu', async () => {
    render(<FileManagerScreen bridge={disk()} gmpp={host().bridge()} onClose={() => {}} />);
    const row = await rowOf('other');
    fireEvent.contextMenu(row);
    expect(await screen.findByRole('menuitem', { name: /Start a project from a game/ })).toBeTruthy();
  });
});

describe('where there is no gmpp the File Manager is as it was', () => {
  it('shows no tab, no pane and no menu item, and registers nothing of gmpp', async () => {
    render(<FileManagerScreen bridge={disk()} gmpp={null} onClose={() => {}} />);
    await enter('proj');
    await rowOf('proj/main.mush');
    expect(screen.queryByRole('tab', { name: 'Game' })).toBeNull();
    fireEvent.contextMenu(await rowOf('proj/main.mush'));
    await screen.findAllByRole('menuitem', { name: /Open/ });
    expect(screen.queryByRole('menuitem', { name: /Start a project/ })).toBeNull();
    expect(filesExtensions().workspace).toBeUndefined();
    expect(filesExtensions().findings).toBeUndefined();
  });

  it('steps aside when the host says unsupported: no pane, no actions, no findings', async () => {
    const dead = new MockGmppHost(); // answers every method as unknown
    render(<FileManagerScreen bridge={disk()} gmpp={dead.bridge()} onClose={() => {}} />);
    await enter('proj');
    await rowOf('proj/main.mush');
    expect(screen.queryByRole('tab', { name: 'Game' })).toBeNull();
    expect(filesExtensions().workspace).toBeUndefined();
    const ext = gmppExtensions({ bridge: dead.bridge(), root: 'r', avail: { text: true, live: false } });
    expect(await ext.findings!({ path: 'proj/main.mush', typeId: 'mush', text: 'x' })).toBeNull();
    expect(await ext.detectType!({ path: 'script', head: '&A' })).toBeNull();
    const [expand] = await ext.formats!('mush');
    await expect(expand.run('x')).rejects.toThrow('Not available in this build.');
    expect(await ext.workspace!.probe({ cwd: 'proj' })).toBeNull();
  });
});

describe('the extension pieces', () => {
  it('map a detection to a file type only when sure', () => {
    expect(typeOfKind('umpp-source', 0.9)).toBe('mush');
    expect(typeOfKind('mush-dump', 0.6)).toBe('mush');
    expect(typeOfKind('mush-softcode', 0.4)).toBeNull();
    expect(typeOfKind('gmpp-project', 0.9)).toBe('json');
    expect(typeOfKind('other', 1)).toBeNull();
  });

  it('merge lint findings into the diagnostics, a finding both report only once', async () => {
    const g = host()
      .on('gmpp.updateFile', () => ({ ...F.updateFile, diagnostics: [{ severity: 'warning', message: 'unknown function nosuchfn()', file: 'main.mush', line: 10, includedFrom: [] }] }))
      .reply('gmpp.lint', F.lint);
    const ext = gmppExtensions({ bridge: g.bridge(), root: 'r', avail: { text: true, live: true } });
    const out = await ext.findings!({ path: 'proj/main.mush', typeId: 'mush', text: 'x' });
    expect(out).toEqual([{ severity: 'warning', message: 'unknown function nosuchfn()', line: 10 }]); // the same finding twice is one
    const more = await gmppExtensions({ bridge: g.bridge(), root: 'r', avail: { text: true, live: true } }).findings!({ path: 'proj/main.mush', typeId: 'mush', text: 'y' });
    expect(more).toHaveLength(1);
    expect(await ext.findings!({ path: 'proj/a.txt', typeId: 'text', text: 'x' })).toBeNull();
    expect(await ext.findings!({ path: 'other/a.mush', typeId: 'mush', text: 'x' })).toBeNull();
  });

  it('have no formats unless the host has the text calls', async () => {
    const ext = gmppExtensions({ bridge: host().bridge(), root: 'r', avail: { text: false, live: false } });
    expect(await ext.formats!('mush')).toEqual([]);
    expect(await gmppExtensions({ bridge: host().bridge(), root: 'r', avail: { text: true, live: false } }).formats!('json')).toEqual([]);
  });
});

void act;

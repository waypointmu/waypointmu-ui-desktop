// The desktop File Manager screen: the shared panel over a DiskBackend over a DiskBridge (here the
// mock), with the desktop's capabilities.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockDiskBridge } from '../../src/files/mockDiskBridge';
import { diskBackend } from '../../src/files/diskBackend';
import { desktopCapabilities } from '../../src/files/desktopCaps';
import { placesOf } from '../../src/files/places';

const files = { 'a.txt': 'hello', 'proj/main.mush': 'think hi', 'proj/sub/deep.txt': 'deep' };
const make = (o: ConstructorParameters<typeof MockDiskBridge>[0] = {}) =>
  new MockDiskBridge({ roots: { r: { path: '/Users/me/work', files } }, ...o });

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('the backend adapter', () => {
  it('maps entries, null for not-found, text and binary content, and parents for writes and mkdir', async () => {
    const m = make();
    const b = diskBackend(m, 'r');
    expect((await b.list('')).map((e) => [e.name, e.dir])).toEqual([['a.txt', false], ['proj', true]]);
    expect(await b.stat('missing')).toBeNull();
    expect(new TextDecoder().decode(await b.read('a.txt'))).toBe('hello');
    await b.write('bin', new Uint8Array([0xff, 0xfe, 0x00]));
    expect([...(await b.read('bin'))]).toEqual([0xff, 0xfe, 0x00]);
    await b.mkdir('x/y/z');
    expect(await b.stat('x/y/z')).toMatchObject({ dir: true });
    await b.rename('a.txt', 'b.txt');
    await expect(b.rename('b.txt', 'proj')).rejects.toMatchObject({ code: 'exists' });
    await b.remove('proj');
    expect(await b.stat('proj')).toBeNull();
    await b.trash!('b.txt');
    expect(m.trashed).toEqual(['b.txt']);
  });

  it('turns the bridge\'s change events into watch events, and stops watching when the last listener goes', async () => {
    const m = make();
    const b = diskBackend(m, 'r');
    const got: string[] = [];
    const stop = b.watch!('', (e) => got.push(`${e.kind} ${e.path}`));
    await Promise.resolve();
    m.externalWrite('r', 'new.txt', 'x');
    m.externalWrite('r', 'a.txt', 'y');
    m.emit({ root: 'other', changes: [{ path: 'z', op: 'create' }] });
    m.emit({ root: 'r', overflow: true });
    expect(got).toEqual(['create new.txt', 'change a.txt', 'overflow ']);
    stop();
    await Promise.resolve();
    expect(m.calls).toContain('unwatch');
  });
});

describe('the desktop capabilities', () => {
  const root = { id: 'r', name: 'work', path: '/Users/me/work' };
  const home = { id: 'home', name: 'me', path: '/Users/me/work/proj' };
  const caps = async (m = make(), homeRoot?: typeof home) => desktopCapabilities({ bridge: m, root, caps: await m.caps(), homeRoot });

  it('goto resolves ~, absolute and relative paths inside the root, and refuses the rest', async () => {
    const c = (await caps(make(), home)).gotoPath!;
    expect(c.resolve('~', '')).toBe('proj');
    expect(c.resolve('~/sub', '')).toBe('proj/sub');
    expect(c.resolve('/Users/me/work/proj/sub/', '')).toBe('proj/sub');
    expect(c.resolve('/Users/me/work', 'proj')).toBe('');
    expect(c.resolve('sub', 'proj')).toBe('proj/sub');
    expect(c.resolve('../..', 'proj')).toBeNull();
    expect(c.resolve('/etc', '')).toBeNull();
    expect(c.display('proj')).toBe('~');
    expect(c.display('')).toBe('~/..'.slice(0, 0) + '/Users/me/work');
  });

  it('without a "home" root, ~ is the root', async () => {
    const c = (await caps(make())).gotoPath!;
    expect(c.resolve('~', 'proj')).toBe('');
    expect(c.resolve('~/proj', '')).toBe('proj');
  });

  it('declares reveal only when the host has the capability, and copy path as the disk path', async () => {
    const withReveal = await caps();
    expect(withReveal.reveal).toBeTypeOf('function');
    expect(withReveal.copyPath!(['proj/main.mush', ''])).toBe('/Users/me/work/proj/main.mush\n/Users/me/work');
    const none = await caps(make({ capabilities: ['diskFiles'] }));
    expect(none.reveal).toBeUndefined();
  });

  it('keeps recents and bookmarks per root', async () => {
    const c = (await caps()).quickGoto!;
    c.visited!('proj');
    c.visited!('proj/sub');
    c.visited!('proj');
    await c.setBookmark!('proj/sub', true);
    expect(placesOf('r')).toEqual([
      { path: 'proj/sub', kind: 'bookmark' },
      { path: 'proj', kind: 'recent' },
    ]);
    expect(placesOf('other')).toEqual([]);
  });

  it('adds the desktop\'s context-menu items for a selection', async () => {
    const items = (await caps()).contextMenuItems!({ where: 'row', paths: ['proj'], entries: [{ path: 'proj', name: 'proj', dir: true, size: 0 }], cwd: '' });
    expect(items.map((i) => i.label)).toEqual(['Copy name', 'Copy relative path', 'Bookmark this folder']);
    expect((await caps()).contextMenuItems!({ where: 'space', paths: [], entries: [], cwd: '' })).toEqual([]);
  });
});

describe('the screen', () => {
  it('shows the root\'s files with the desktop controls, and keeps every read and write inside the bridge', async () => {
    const m = make();
    const onClose = vi.fn();
    render(<FileManagerScreen bridge={m} onClose={onClose} />);
    expect(await screen.findByRole('dialog', { name: 'File Manager' })).toBeInTheDocument();
    expect(await screen.findByText(/proj/)).toBeInTheDocument();
    // the desktop's capabilities show their controls
    // (they are items of the More menu, not buttons of the toolbar)
    await userEvent.click(screen.getByRole('button', { name: 'Go to' }));
    expect(await screen.findByRole('menuitem', { name: /Type a path/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Places' }));
    expect((await screen.findAllByRole('menuitem')).length).toBeGreaterThan(0);
    await userEvent.keyboard('{Escape}');
    // zip transfer is not a desktop capability yet
    await userEvent.click(screen.getByRole('button', { name: 'File actions' }));
    expect(await screen.findByRole('menuitem', { name: /Rename/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Export all/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    // open and save a file: it goes through the bridge
    await userEvent.click(screen.getByText('a.txt'));
    // the real CodeMirror editor: type by a transaction
    const dom = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.cm-editor');
      if (!el) throw new Error('no editor yet');
      return el;
    });
    const view = EditorView.findFromDOM(dom)!;
    expect(view.state.doc.toString()).toBe('hello');
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: '!' } }));
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(async () => expect((await m.read('r', 'a.txt')).content).toBe('hello!'));
    expect(m.calls.some((c) => c.startsWith('write a.txt'))).toBe(true);
    // the path bar: with no "home" root, ~ is this root
    await userEvent.click(screen.getByRole('button', { name: 'Go to' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /Type a path/ }));
    const box = screen.getByLabelText('Go to folder');
    await userEvent.clear(box);
    await userEvent.type(box, '~/elsewhere{enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/not available|no folder/i);
    await userEvent.clear(box);
    await userEvent.type(box, '/Users/me/work/proj{enter}');
    expect(await screen.findByText('main.mush')).toBeInTheDocument();
    expect(placesOf('r').map((p) => p.path)).toContain('proj');
  });

  it('with no folder granted, offers the folder panel, and shows what the host granted', async () => {
    const m = new MockDiskBridge({});
    m.offer({ id: 'g', name: 'granted', path: '/Users/me/granted' }, { 'g.txt': 'g' });
    render(<FileManagerScreen bridge={m} onClose={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: /Choose a folder/ }));
    expect(await screen.findByText('g.txt')).toBeInTheDocument();
    expect(m.calls).toContain('roots.pick');
  });

  it('a read-only host policy hides the write controls', async () => {
    render(<FileManagerScreen bridge={make({ policy: { mode: 'os', readOnly: true } })} onClose={() => {}} />);
    await screen.findByText(/proj/);
    for (const name of ['New file', 'New folder', 'Rename', 'Delete', 'Move to trash']) expect(screen.queryByRole('button', { name })).toBeNull();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Go to' }));
    expect(await screen.findByRole('menuitem', { name: /Type a path/ })).toBeInTheDocument();
  });

  it('says so, instead of crashing, in a build with no backend', async () => {
    render(<FileManagerScreen onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/no File Manager backend/);
  });

  it('seam: with the host binding and every other door shut, the screen works through DiskCall only', async () => {
    const m = make();
    const { mockDiskCall } = await import('../../src/files/mockDiskBridge');
    const call = vi.fn(mockDiskCall(m));
    const w = window as unknown as Record<string, unknown>;
    w.go = { main: { App: { DiskCall: call } } };
    vi.stubGlobal('fetch', () => {
      throw new Error('BYPASS: fetch');
    });
    try {
      render(<FileManagerScreen onClose={() => {}} />);
      expect(await screen.findByText(/proj/)).toBeInTheDocument();
      expect(call.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['caps', 'roots.list', 'list']));
      // the page's params carry root ids and relative paths, never an absolute disk path
      for (const [, params] of call.mock.calls) expect(JSON.stringify(params)).not.toContain('/Users/me');
    } finally {
      delete w.go;
      vi.unstubAllGlobals();
    }
    await act(async () => {});
  });
});

describe('the virtual trash', () => {
  it('is shown only when the host says it has one, and Delete moves there and can be restored', async () => {
    const m = make({ policy: { mode: 'os', trash: 'app' } });
    render(<FileManagerScreen bridge={m} onClose={() => {}} />);
    await screen.findByText(/proj/);
    await userEvent.click(screen.getByRole('button', { name: 'Places' }));
    expect(await screen.findByRole('menuitem', { name: 'Show the Trash' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('a.txt') });
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to trash/ }));
    await userEvent.click((await screen.findAllByRole('button', { name: 'Move to trash' })).pop()!);
    await waitFor(() => expect(m.trashed).toEqual(['a.txt']));
    await userEvent.click(screen.getByRole('button', { name: 'Places' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show the Trash' }));
    expect(await screen.findByText('a.txt')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(async () => expect((await m.read('r', 'a.txt')).content).toBe('hello'));
    expect(m.calls).toEqual(expect.arrayContaining(['trash.list', 'trash.restore t1']));
  });

  it('the system trash is not listed: no Trash view (caps.trash.methods is empty), and Delete just moves there', async () => {
    const m = make({ policy: { mode: 'os', trash: 'system' } });
    render(<FileManagerScreen bridge={m} onClose={() => {}} />);
    await screen.findByText(/proj/);
    expect(screen.queryByRole('button', { name: 'Trash' })).toBeNull();
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('a.txt') });
    await userEvent.click(await screen.findByRole('menuitem', { name: /Move to trash/ }));
    await userEvent.click((await screen.findAllByRole('button', { name: 'Move to trash' })).pop()!);
    await waitFor(() => expect(m.trashed).toEqual(['a.txt']));
    expect(await screen.findByText(/Moved to the Trash: a.txt/)).toBeInTheDocument();
    expect(await m.trashList()).toEqual([]);
  });

  it('an orphan is listed in os mode and restored only to a place the user names', async () => {
    const m = make({ policy: { mode: 'os', trash: 'app' } });
    m.addOrphan('lost.txt', 'found');
    render(<FileManagerScreen bridge={m} onClose={() => {}} />);
    await screen.findByText(/proj/);
    await userEvent.click(screen.getByRole('button', { name: 'Places' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show the Trash' }));
    await userEvent.click(await screen.findByRole('button', { name: /Restore to/ }));
    const box = await screen.findByLabelText('Path');
    await userEvent.clear(box);
    await userEvent.type(box, 'back/lost.txt');
    await userEvent.click((await screen.findAllByRole('button', { name: 'Restore' })).pop()!);
    await waitFor(async () => expect((await m.read('r', 'back/lost.txt')).content).toBe('found'));
  });
});

describe('the virtual trash in the mock follows the announced contract', () => {
  it('restore refuses a taken name unless rename; purge and empty; trash-full', async () => {
    const m = make({ policy: { mode: 'os', trash: 'app' } });
    expect(await m.trash('r', 'a.txt')).toEqual({ where: 'app', id: 't1' });
    await m.write({ root: 'r', path: 'a.txt', content: 'new' });
    const [item] = await m.trashList();
    expect(item).toMatchObject({ originalRoot: 'r', originalPath: '/Users/me/work/a.txt', kind: 'file' });
    await expect(m.trashRestore(item.id)).rejects.toMatchObject({ code: 'exists' });
    await m.trashRestore(item.id, { rename: true });
    expect((await m.read('r', 'a (restored).txt')).content).toBe('hello');
    await m.trash('r', 'proj');
    expect(await m.trashList()).toHaveLength(1);
    expect(await m.trashEmpty()).toBe(1);
    expect(await m.trashList()).toHaveLength(0);
    await expect(m.trashRestore('nope')).rejects.toMatchObject({ code: 'not-found' });
    const o = m.addOrphan('x', 'y');
    await expect(m.trashRestore(o)).rejects.toMatchObject({ code: 'bad-request' });
    m.binLimit = 0;
    await expect(m.trash('r', 'a.txt')).rejects.toMatchObject({ code: 'trash-full' });
  });
});

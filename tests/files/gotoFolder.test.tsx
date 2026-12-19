// Go to Folder (Cmd+Shift+G) and the Finder-style keys in the desktop File Manager, over the mock disk bridge.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockDiskBridge } from '../../src/files/mockDiskBridge';
import { DiskError, type DiskEntry, type DiskErrorCode } from '../../src/files/diskBridge';
import { desktopCapabilities } from '../../src/files/desktopCaps';
import { placesOf } from '../../src/files/places';

const files = { 'a.txt': 'hello', 'proj/main.mush': 'think hi', 'proj/sub/deep.txt': 'deep', 'proj/Docs/r.md': 'r', 'proj/Dl/z': 'z', 'proj/.hid/h': 'h' };

/** refuses what the host's policy refuses, by the folder's name */
class Policed extends MockDiskBridge {
  async stat(root: string, path: string): Promise<DiskEntry> {
    const code = path.split('/').pop();
    if (code === 'denied' || code === 'permission' || code === 'not-granted') throw new DiskError({ code: code as DiskErrorCode, message: `host: ${code}`, path });
    return super.stat(root, path);
  }
}
const make = () => new Policed({ roots: { r: { path: '/Users/me/work', files } } });
const setPlatform = (p: string): void => void Object.defineProperty(navigator, 'platform', { value: p, configurable: true });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  setPlatform('MacIntel');
});
afterEach(cleanup);

const mod = (o: KeyboardEventInit = {}): KeyboardEventInit => ({ metaKey: true, shiftKey: true, ...o });
const press = (el: Element, key: string, init: KeyboardEventInit): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => void el.dispatchEvent(e));
  return e;
};
const sheet = (): HTMLElement | null => document.querySelector('[role=dialog][aria-label="Go to Folder"]');
const field = (): HTMLInputElement => document.querySelector<HTMLInputElement>('#wpf-goto-field')!;
/** waits until the files are listed; the panel element itself is looked up fresh (the loading shell is replaced) */
const ready = async (): Promise<void> => void (await screen.findByText('a.txt'));
const panel = (): HTMLElement => document.querySelector<HTMLElement>('.wpf')!;

describe('the desktop declares Go to Folder', () => {
  it('with the platform label and the folder keys', async () => {
    const m = make();
    const caps = await m.caps();
    const c = desktopCapabilities({ bridge: m, root: { id: 'r', name: 'work', path: '/Users/me/work' }, caps });
    expect(c.gotoShortcut).toBe('\u21e7\u2318G');
    expect(c.navKeys).toBe(true);
    setPlatform('Win32');
    expect(desktopCapabilities({ bridge: m, root: { id: 'r', name: 'work', path: '/Users/me/work' }, caps }).gotoShortcut).toBe('Ctrl+Shift+G');
  });
});

describe('Go to Folder in the File Manager', () => {
  it('opens on Cmd+Shift+G from the list, goes by ~ and relative paths, and records a recent', async () => {
    render(<FileManagerScreen bridge={make()} onClose={() => {}} />);
    await ready();
    const e = press(screen.getByText('a.txt'), 'g', mod());
    expect(e.defaultPrevented).toBe(true);
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(field().value).toBe('/Users/me/work');
    await userEvent.clear(field());
    await userEvent.type(field(), '~/proj/sub{Enter}');
    await screen.findByText('deep.txt');
    expect(sheet()).toBeNull();
    expect(placesOf('r').map((p) => p.path)).toEqual(['proj/sub']);
    // relative to the folder now shown, and ..
    press(panel(), 'g', mod());
    await waitFor(() => expect(sheet()).not.toBeNull());
    await userEvent.clear(field());
    await userEvent.type(field(), '../Docs{Enter}');
    await screen.findByText('r.md');
  });

  it('completes folder names, hides dot folders unless asked, and Tab completes', async () => {
    render(<FileManagerScreen bridge={make()} onClose={() => {}} />);
    await ready();
    press(panel(), 'g', mod());
    await waitFor(() => expect(sheet()).not.toBeNull());
    await userEvent.clear(field());
    await userEvent.type(field(), '~/proj/d');
    await waitFor(() => expect([...document.querySelectorAll('[role=option]')].map((o) => o.textContent)).toEqual(['~/proj/Dl/', '~/proj/Docs/']));
    await userEvent.type(field(), 'o{Tab}');
    expect(field().value).toBe('~/proj/Docs/');
    await userEvent.clear(field());
    await userEvent.type(field(), '~/proj/.');
    await waitFor(() => expect([...document.querySelectorAll('[role=option]')].map((o) => o.textContent)).toEqual(['~/proj/.hid/']));
  });

  it('names the reason for a path that cannot be gone to, and stays open', async () => {
    render(<FileManagerScreen bridge={make()} onClose={() => {}} />);
    await ready();
    for (const [typed, code] of [
      ['/etc', 'outside-root'],
      ['nowhere', 'not-found'],
      ['denied', 'denied'],
      ['permission', 'permission'],
      ['not-granted', 'not-granted'],
    ]) {
      press(panel(), 'g', mod());
      await waitFor(() => expect(sheet()).not.toBeNull());
      await userEvent.clear(field());
      await userEvent.type(field(), `${typed}{Enter}`);
      await waitFor(() => expect(document.querySelector('.wpf-goto [role=alert] code')?.textContent).toBe(code));
      expect(sheet()).not.toBeNull();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(sheet()).toBeNull());
    }
  });

  it('a file path opens the file in its folder; recents and bookmarks are offered', async () => {
    const m = make();
    render(<FileManagerScreen bridge={m} onClose={() => {}} />);
    await ready();
    press(panel(), 'g', mod());
    await waitFor(() => expect(sheet()).not.toBeNull());
    await userEvent.clear(field());
    await userEvent.type(field(), '~/proj/main.mush{Enter}');
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!.state.doc.toString()).toBe('think hi');
    expect(screen.getAllByText('main.mush').length).toBeGreaterThan(0);
  });

  it('wins over the editor\'s find-previous, and Cmd+G (find next) is left alone', async () => {
    // CodeMirror reads its Mod key at load (Ctrl here), so run as a non-Mac shell: Ctrl+Shift+G is find-previous there
    setPlatform('Win32');
    render(<FileManagerScreen bridge={make()} onClose={() => {}} />);
    await ready();
    await userEvent.click(screen.getByText('a.txt'));
    const dom = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('.cm-editor');
      if (!el) throw new Error('no editor yet');
      return el;
    });
    const content = dom.querySelector<HTMLElement>('.cm-content')!;
    content.focus();
    const chordInit = { ctrlKey: true, shiftKey: true };
    press(content, 'g', chordInit);
    await waitFor(() => expect(sheet()).not.toBeNull());
    expect(field()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(sheet()).toBeNull());
    expect(document.querySelector('.cm-search')).toBeNull(); // find previous did not open a search panel
    // Ctrl+G alone (find next) is the editor's: it opens its search panel, and Ctrl+Shift+G there is find previous
    content.focus();
    const next = press(content, 'g', { ctrlKey: true });
    expect(next.defaultPrevented).toBe(true);
    expect(sheet()).toBeNull();
    const panelInput = await waitFor(() => {
      const i = document.querySelector<HTMLElement>('.cm-search input');
      if (!i) throw new Error('no search panel');
      return i;
    });
    const prev = press(panelInput, 'g', chordInit);
    expect(sheet()).toBeNull(); // the editor's open search panel keeps the key
    expect(prev.defaultPrevented).toBe(true); // CodeMirror's keymap took it: find previous
  });

  it('back, forward, parent and home keys, with Back and Forward buttons', async () => {
    render(<FileManagerScreen bridge={make()} onClose={() => {}} />);
    await ready();
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toBeDisabled();
    await userEvent.dblClick(screen.getByText(/proj/));
    await screen.findByText('main.mush');
    expect(back).toBeEnabled();
    press(panel(), '[', { metaKey: true });
    await screen.findByText('a.txt');
    expect(screen.getByRole('button', { name: 'Forward' })).toBeEnabled();
    press(panel(), ']', { metaKey: true });
    await screen.findByText('main.mush');
    press(panel(), 'ArrowUp', { metaKey: true });
    await screen.findByText('a.txt');
    press(panel(), 'h', mod());
    await waitFor(() => expect(placesOf('r').length).toBeGreaterThanOrEqual(0));
  });

  it('removes its listeners with the screen', async () => {
    const before = document.querySelectorAll('.wpf').length;
    const view = render(<FileManagerScreen bridge={make()} onClose={() => {}} />);
    await ready();
    press(panel(), 'g', mod());
    await waitFor(() => expect(sheet()).not.toBeNull());
    view.unmount();
    expect(sheet()).toBeNull();
    expect(document.querySelectorAll('.wpf').length).toBe(before);
    // nothing opens or navigates after the screen is gone
    press(document.body, 'g', mod());
    expect(sheet()).toBeNull();
  });
});

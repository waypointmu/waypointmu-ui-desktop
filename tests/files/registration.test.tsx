// How the File Manager registers in the desktop shell: the screen is a part, the menu entry is in
// Tools and the app popover, and all of it is off until the flag is on.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { parts } from '@common/parts';
import { handleMenuAction } from '@common/state/controller';
import { resetStores, useSettings, useUi } from '@common/state/stores';
import { MacLauncherExtras } from '../../src/components/chrome/MacLauncherExtras';
import { MENUS, gateFiles } from '../../src/components/menu/MenuBar';
import { useChromePrefs } from '../../src/components/chrome/prefs';
import { FILES_FLAG_KEY, filesEnabled, useFilesFlag } from '../../src/files/filesFlag';
import { stubLayout } from '../helpers';

let restore: () => void;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  window.localStorage.clear();
  useFilesFlag.getState().reload();
  useChromePrefs.setState({ alwaysMenuBar: true });
});
afterEach(() => {
  cleanup();
  restore();
});

const toolsItems = (menus = MENUS): string[] =>
  menus.find((m) => m.label === 'Tools')!.items.flatMap((i) => (i === 'sep' ? [] : [i.label]));

describe('the registration', () => {
  it('the screen is a registered part and the flag is on by default', () => {
    expect(parts().FileManager).toBeTypeOf('function');
    expect(parts().filesEnabled).toBeTypeOf('function');
    expect(filesEnabled()).toBe(true);
  });

  it('the menu model has the entry, and gateFiles drops it while the flag is off', () => {
    expect(toolsItems()).toContain('File Manager...');
    expect(toolsItems(gateFiles([...MENUS], false))).not.toContain('File Manager...');
    expect(toolsItems(gateFiles([...MENUS], true))).toContain('File Manager...');
  });

  it('the flag is read from local storage ("1" on, "0" off) and set() remembers', () => {
    window.localStorage.setItem(FILES_FLAG_KEY, '1');
    useFilesFlag.getState().reload();
    expect(filesEnabled()).toBe(true);
    useFilesFlag.getState().set(false);
    expect(window.localStorage.getItem(FILES_FLAG_KEY)).toBe('0');
    expect(filesEnabled()).toBe(false);
  });
});

describe('in the app', () => {
  async function boot(platform = 'windows') {
    window.history.replaceState({}, '', `/?platform=${platform}`);
    const engine = new MockEngine({ scenario: 'demo' });
    render(<App engine={engine} />);
    await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
    act(() => useUi.getState().openDialog(null));
  }

  it('flag off: no menu entry, and the action does nothing', async () => {
    useFilesFlag.getState().set(false);
    await boot();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tools' }));
    expect(screen.queryByRole('button', { name: /Files/ })).toBeNull();
    act(() => handleMenuAction('files', { } as never));
    expect(useUi.getState().dialog).toBeNull();
  });

  it('flag on: Tools > File Manager opens the screen', async () => {
    useFilesFlag.getState().set(true);
    await boot();
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tools' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /File Manager/ }));
    expect(useUi.getState().dialog).toBe('files');
    expect(await screen.findByRole('dialog', { name: 'File Manager' })).toBeInTheDocument();
  });

  it('the macOS launcher shows the Files tile only while the flag is on', async () => {
    useFilesFlag.getState().set(false);
    const { rerender } = render(<MacLauncherExtras close={() => undefined} />);
    expect(screen.queryByRole('button', { name: /Files/ })).toBeNull();
    act(() => useFilesFlag.getState().set(true));
    rerender(<MacLauncherExtras close={() => undefined} />);
    expect(screen.getByRole('button', { name: /Files/ })).toBeInTheDocument();
  });
});

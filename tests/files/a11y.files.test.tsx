// axe over the File Manager's parts: the list and toolbar, the dropdown menus, the context menu, the command palette,
// Go to Folder, the shortcuts sheet, the Workbench drawer's tabs (Output, Commands, Problems, Game and the rest) and the
// Define Manager. The CodeMirror editor itself is out of scope (docs/accessibility-conformance.md) and excluded.
// These screens are not mounted in Accessibility mode, so there is no mode-on run: the mode switches them off.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { openFile, openManager, tick, useCleanState } from './workbenchHelpers';
import { workbenchHost } from './workbenchFixtures';

expect.extend(axeMatchers);
declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  interface Assertion<T = any> {
    toHaveNoViolations(): T;
  }
}

// eslint-disable-next-line react-hooks/rules-of-hooks -- a test helper that registers beforeEach/afterEach, not a React hook
useCleanState();

const AXE = {
  rules: {
    'color-contrast': { enabled: false },
    'landmark-one-main': { enabled: false },
    region: { enabled: false },
    'page-has-heading-one': { enabled: false },
  },
};
const check = async (): Promise<void> => {
  const results = await axe(document.body, { ...AXE, exclude: ['.cm-editor'] } as unknown as Parameters<typeof axe>[1]);
  expect(results).toHaveNoViolations();
};

describe('axe: the File Manager', () => {
  it('the screen with a project file open (list, toolbar, editor frame, drawer, status bar)', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await tick();
    await check();
  });

  it('the toolbar dropdowns', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    for (const name of ['File actions', 'Go to', 'View', 'Places', 'Editor actions']) {
      const b = screen.queryByRole('button', { name });
      if (!b) continue;
      await act(async () => void fireEvent.click(b));
      await check();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    }
  });

  it('the context menu of a row', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    const row = document.querySelector<HTMLElement>('[data-path]');
    expect(row).toBeTruthy();
    fireEvent.contextMenu(row!);
    await screen.findByRole('menu');
    await check();
  });

  it('the command palette, Go to Folder and the shortcuts sheet', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    const panel = document.querySelector<HTMLElement>('.wpf')!;
    fireEvent.keyDown(panel, { key: 'k', ctrlKey: true });
    await screen.findByRole('combobox', { name: /command/i });
    await check();
    fireEvent.keyDown(document.activeElement ?? panel, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('combobox', { name: /command/i })).toBeNull());
    fireEvent.keyDown(panel, { key: 'G', ctrlKey: true, shiftKey: true });
    const goto = await screen.findByRole('dialog', { name: 'Go to Folder' });
    await check();
    fireEvent.keyDown(goto, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Go to Folder' })).toBeNull());
    fireEvent.keyDown(panel, { key: '?', shiftKey: true });
    await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    await check();
  });

  it('every tab of the Workbench drawer, and the More tab items', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    const tabs = screen.getAllByRole('tab').filter((t) => !['Files', 'Project'].includes(t.textContent?.trim() ?? '') && t.getAttribute('aria-label') !== 'More tabs');
    const seen: string[] = [];
    for (const t of tabs) {
      if (!t.isConnected) continue;
      await act(async () => void fireEvent.click(t));
      await tick();
      seen.push(t.textContent?.trim() ?? '');
      await check();
    }
    expect(seen.length).toBeGreaterThan(0);
    const more = screen.queryByRole('tab', { name: 'More tabs' });
    if (more) {
      await act(async () => void fireEvent.click(more));
      const items = await screen.findAllByRole('menuitem');
      await check();
      for (let i = 0; i < Math.min(items.length, 8); i++) {
        const again = screen.queryAllByRole('menuitem')[i];
        if (!again) {
          const m = screen.queryByRole('tab', { name: 'More tabs' });
          if (!m) break;
          await act(async () => void fireEvent.click(m));
        }
        const it = screen.queryAllByRole('menuitem')[i];
        if (!it) continue;
        await act(async () => void fireEvent.click(it));
        await tick();
        await check();
      }
    }
  }, 60_000); // one axe run per tab: about 1.5 s here, over the 5 s default on a CI machine

  it('the Define Manager', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    const dlg = await openManager();
    await tick();
    expect(within(dlg).getAllByRole('switch').length).toBeGreaterThan(0);
    await check();
  });

  it('the "More Workbench actions" popover', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await userEvent.click(await screen.findByRole('button', { name: 'More Workbench actions' }));
    await check();
  });
});

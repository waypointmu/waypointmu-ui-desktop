import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '@common/api/mock';
import { MenuBar, withWindowMenu } from '../src/components/menu/MenuBar';
import { windowTitles } from '@common/components/menu/windowList';
import { installWindowCycleKeys, windowCycleKey } from '@common/lib/windowCycle';
import { useUi } from '@common/state/stores';
import type { WindowEntry } from '@common/api/types';

const MAIN: WindowEntry = { id: 'main', kind: 'main', title: 'WaypointMU', pid: 1 };
const HELP: WindowEntry = { id: 'help', kind: 'help', title: 'WaypointMU Help', pid: 2 };
const MAP: WindowEntry = { id: 'panel:w/map', kind: 'panel', title: 'Map (w)', pid: 3 };

let engine: MockEngine;
beforeEach(() => {
  engine = new MockEngine({ scenario: 'demo' });
  useUi.setState({ engine, dialog: null } as never);
});
afterEach(() => vi.restoreAllMocks());

const key = (code: string, mods: Partial<Record<'ctrl' | 'alt' | 'shift' | 'meta', boolean>> = {}) => ({
  code,
  key: code === 'Backquote' ? (mods.shift ? '~' : '`') : code,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  metaKey: !!mods.meta,
});

describe('window list: keys', () => {
  it('takes Ctrl-` and Ctrl-Shift-` on Windows and Linux, nothing on macOS (native there)', () => {
    expect(windowCycleKey(key('Backquote', { ctrl: true }), false)).toBe(1);
    expect(windowCycleKey(key('Backquote', { ctrl: true, shift: true }), false)).toBe(-1);
    expect(windowCycleKey(key('Backquote', { ctrl: true }), true)).toBe(0);
    expect(windowCycleKey(key('Backquote'), false)).toBe(0);
    expect(windowCycleKey(key('Backquote', { ctrl: true, alt: true }), false)).toBe(0);
    expect(windowCycleKey(key('KeyA', { ctrl: true }), false)).toBe(0);
  });

  it('a child window’s page asks its process to cycle', () => {
    const cycle = vi.fn();
    const off = installWindowCycleKeys(cycle);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', key: '`', ctrlKey: true }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Backquote', key: '~', ctrlKey: true, shiftKey: true }),
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', ctrlKey: true }));
    off();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', key: '`', ctrlKey: true }));
    expect(cycle.mock.calls).toEqual([[1], [-1]]);
  });
});

describe('window list: the Window menu (Windows, Linux)', () => {
  it('numbers a title that appears more than once', () => {
    expect(windowTitles([MAIN, MAP, { ...MAP, id: 'panel:w/map2' }, { ...HELP, title: '' }])).toEqual([
      'WaypointMU',
      'Map (w)',
      'Map (w) 2',
      'WaypointMU',
    ]);
  });

  it('goes before Help with Next and Previous Window, then every window, this one checked', () => {
    const menus = withWindowMenu(
      [
        { label: 'File', key: 'F', items: [] },
        { label: 'Help', key: 'H', items: [] },
      ],
      [MAIN, HELP],
      null,
    );
    expect(menus.map((m) => m.label)).toEqual(['File', 'Window', 'Help']);
    const items = menus[1].items.map((i) => (i === 'sep' ? '-' : `${i.label}${i.checked ? ' *' : ''}`));
    expect(items).toEqual(['Next Window', 'Previous Window', '-', 'WaypointMU *', 'WaypointMU Help']);
  });

  it('lists the windows, follows the "windows" event and raises the one chosen', async () => {
    render(<MenuBar platform="windows" />);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Window' }));
    expect(screen.getByRole('menuitem', { name: /Next Window/ })).toBeDisabled(); // one window only
    await userEvent.click(screen.getByRole('menuitem', { name: 'Window' })); // close it
    act(() => engine.setWindows([MAIN, HELP, MAP]));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Window' }));
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: /Map \(w\)/ })).toBeTruthy());
    expect(screen.getByRole('menuitemcheckbox', { name: /WaypointMU$/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Map \(w\)/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Window' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Previous Window/ }));
    expect(engine.windowRequests).toEqual(['raise panel:w/map', 'cycle -1']);
  });
});

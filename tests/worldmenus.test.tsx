import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockEngine } from '@common/api/mock';
import { MenuBar } from '../src/components/menu/MenuBar';
import { AddonCommandsBar } from '@common/components/AddonCommandsBar';
import {
  commandForKey,
  keyShortcut,
  normShortcut,
  ownerOf,
  useMenuShortcuts,
} from '@common/components/menu/worldMenus';
import {
  buttonLabel,
  PackageConsentHost,
  usePackageConsents,
  WorldDataRow,
} from '@common/components/dialogs/PackageDialogs';
import { useSessions, useUi } from '@common/state/stores';
import type { MenuModel } from '@common/api/types';

let engine: MockEngine;
let world: string;

beforeEach(async () => {
  engine = new MockEngine({ scenario: 'demo' });
  useUi.setState({ engine, dialog: null } as never);
  world = (await engine.menuModel()).focus;
  useSessions.setState({ fg: world } as never);
});

afterEach(() => vi.restoreAllMocks());

const key = (
  k: string,
  code: string,
  mods: Partial<Record<'ctrl' | 'alt' | 'shift' | 'meta', boolean>> = {},
) => ({
  key: k,
  code,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
  metaKey: !!mods.meta,
});

describe('world menus: shortcuts', () => {
  it('writes a keystroke in Qt’s notation (Cmd is Ctrl on macOS, Control is Meta)', () => {
    expect(keyShortcut(key('M', 'KeyM', { ctrl: true, shift: true }), false)).toBe('Ctrl+Shift+M');
    expect(keyShortcut(key('m', 'KeyM', { meta: true }), true)).toBe('Ctrl+M');
    expect(keyShortcut(key('k', 'KeyK', { ctrl: true }), true)).toBe('Meta+K');
    expect(keyShortcut(key('F5', 'F5'), false)).toBe('F5');
    expect(keyShortcut(key('PageDown', 'PageDown', { alt: true }), false)).toBe('Alt+PgDown');
    expect(keyShortcut(key('Shift', 'ShiftLeft', { shift: true }), false)).toBe('');
    expect(normShortcut('Ctrl+Shift+Escape')).toBe('ctrl+shift+esc');
    expect(normShortcut('Ctrl+K, Ctrl+S')).toBe('');
    expect(ownerOf('the map (package generic-map in world Achaea)')).toBe(
      'package generic-map in world Achaea',
    );
  });

  it('finds the enabled command a keystroke runs', () => {
    const m: MenuModel = {
      focus: 'a',
      tools: {
        title: 'a',
        children: [
          {
            title: 'map',
            children: [
              {
                title: 'Show',
                command: {
                  id: 1,
                  name: 'Show',
                  menu: true,
                  toolbar: false,
                  enabled: true,
                  shortcut: 'Ctrl+Shift+M',
                  world: 'a',
                },
              },
              {
                title: 'Off',
                command: {
                  id: 2,
                  name: 'Off',
                  menu: true,
                  toolbar: false,
                  enabled: false,
                  shortcut: 'F6',
                  world: 'a',
                },
              },
            ],
          },
        ],
      },
    };
    expect(commandForKey(m, key('M', 'KeyM', { ctrl: true, shift: true }), false)?.id).toBe(1);
    expect(commandForKey(m, key('F6', 'F6'), false)).toBeUndefined();
    expect(commandForKey(m, key('M', 'KeyM', { ctrl: true, shift: true }), true)).toBeUndefined();
  });

  it('runs a world item’s shortcut', async () => {
    const c = engine.addMenuItem(world, {
      name: 'Show map',
      package: 'generic-map',
      menuPath: 'Map',
      shortcut: 'Ctrl+Shift+M',
    });
    function Keys() {
      useMenuShortcuts(false);
      return null;
    }
    render(<Keys />);
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true });
      expect(engine.menuRuns).toContainEqual({ world, id: c.id });
    });
  });
});

describe('world menus: the in-window menu bar', () => {
  it('shows Tools > <world> > <package> while the world is in front, with whose it is, and runs an item', async () => {
    const c = engine.addMenuItem(world, {
      name: 'Show map',
      package: 'generic-map',
      menuPath: 'Map',
      tooltip: 'the map',
      shortcut: 'Ctrl+Shift+M',
    });
    engine.addMenuItem(world, { name: 'Mine', menuPath: '' });
    render(<MenuBar platform="windows" />);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tools' }));
    const w = await screen.findByRole('menuitem', { name: new RegExp(`^${world}`) });
    expect(w.getAttribute('title')).toBe(`menus of the packages in world ${world}`);
    await userEvent.click(w);
    const pkgs = screen.getAllByRole('menuitem').map((b) => b.textContent);
    expect(pkgs.indexOf('generic-map▸')).toBeLessThan(pkgs.indexOf('Your scripts▸')); // your scripts last
    await userEvent.click(screen.getByRole('menuitem', { name: /^generic-map/ }));
    expect(screen.getByRole('menuitem', { name: /^generic-map/ }).getAttribute('title')).toBe(
      `package generic-map in world ${world}`,
    );
    await userEvent.click(screen.getByRole('menuitem', { name: /^Map/ }));
    const item = screen.getByRole('menuitem', { name: /Show map/ });
    expect(item.getAttribute('title')).toBe(`the map (package generic-map in world ${world})`);
    expect(item.textContent).toContain('Ctrl+Shift+M');
    await userEvent.click(item);
    expect(engine.menuRuns).toEqual([{ world, id: c.id }]);
  });

  it('puts the world’s own menu before Window and Help and app-wide items in Tools', async () => {
    engine.addMenuItem(world, { name: 'Who', package: 'nexus-ui', top: 'Nexus tools' });
    engine.addAppMenuItem({ name: 'Notes', package: 'notes-ext' });
    render(<MenuBar platform="linux" />);
    await waitFor(() => {
      const tops = screen.getAllByRole('menuitem').map((b) => b.getAttribute('aria-label'));
      expect(tops.indexOf('Nexus tools')).toBe(tops.indexOf('Window') - 1);
      expect(tops.indexOf('Window')).toBe(tops.indexOf('Help') - 1);
    });
    await userEvent.click(screen.getByRole('menuitem', { name: 'Tools' }));
    expect(screen.getByRole('menuitem', { name: 'Notes' }).getAttribute('title')).toBe('package notes-ext');
  });

  it('hides a world’s items when another world is in front', async () => {
    engine.addMenuItem(world, { name: 'Show map', package: 'generic-map' });
    const other = (await engine.listSessions()).map((s) => s.id).find((id) => id !== world)!;
    render(<MenuBar platform="windows" />);
    await act(() => engine.foreground(other));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Tools' }));
    expect(screen.queryByRole('menuitem', { name: new RegExp(`^${world}▸`) })).toBeNull();
  });

  it('removes an item, or a package’s items, on a right-click after asking', async () => {
    engine.addMenuItem(world, { name: 'Show map', package: 'generic-map' });
    engine.addMenuItem(world, { name: 'Find room', package: 'generic-map' });
    engine.addMenuItem(world, { name: 'Mine' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<MenuBar platform="windows" />);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tools' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(`^${world}`) }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^generic-map/ }));
    fireEvent.contextMenu(screen.getByRole('menuitem', { name: /Show map/ }));
    expect(confirm).toHaveBeenCalledWith(
      `Remove the menu item "Show map" (package generic-map in world ${world})?`,
    );
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: /Show map/ })).toBeNull());
    fireEvent.contextMenu(screen.getByRole('menuitem', { name: /^generic-map/ }));
    expect(confirm).toHaveBeenLastCalledWith(
      `Remove the menu items of package generic-map in world ${world}?`,
    );
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: /^generic-map/ })).toBeNull());
    expect(screen.getByRole('menuitem', { name: /^Your scripts/ })).toBeInTheDocument();
  });
});

describe('world menus: the toolbar', () => {
  it('shows the app-wide buttons whatever world is in front, then the world’s', async () => {
    engine.addAppMenuItem({ name: 'Speak', package: 'speech-ext', toolbar: true, menu: false });
    engine.addAddonCommand(world, { name: 'Heal' });
    render(<AddonCommandsBar />);
    const speak = await screen.findByRole('button', { name: 'Speak' });
    expect(speak.getAttribute('title')).toContain('the extension speech-ext, in every world');
    await screen.findByRole('button', { name: 'Heal' });
    fireEvent.click(speak);
    await waitFor(() => expect(engine.menuRuns).toEqual([{ world: '', id: 1 }]));
  });
});

describe('the Lua library question of a Mudlet package', () => {
  beforeEach(() => usePackageConsents.getState().set([]));

  it('has the answers as its buttons', async () => {
    expect(
      buttonLabel("Use Mudlet's own Lua library (download mudlet-lua 5.1.2, 289 KiB, GPL-2.0)", 'Yes'),
    ).toBe("Use Mudlet's own Lua library");
    const answer = vi.spyOn(engine, 'answerPackageConsent').mockResolvedValue();
    render(<PackageConsentHost />);
    act(() =>
      usePackageConsents.getState().add({
        id: 7,
        world,
        title: 'The package "GUIFlex" was written for Mudlet. Which Lua library should it run on?',
        lines: ["Mudlet's library: ...", "WaypointMU's own: ... It cannot run this package yet"],
        kind: 'mudlet',
        name: 'GUIFlex',
        source: '',
        size: 0,
        question: 'lua-library',
        yes: "Use Mudlet's own Lua library (download mudlet-lua 5.1.2, 289 KiB, GPL-2.0; recommended for Mudlet packages)",
        no: "Use WaypointMU's own libraries (cairn and mudlet-compat)",
      }),
    );
    expect(await screen.findByTestId('package-question')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Yes, install it/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: "Use WaypointMU's own libraries" }));
    expect(answer).toHaveBeenCalledWith(7, false);
    expect(screen.queryByTestId('package-question')).toBeNull();
  });
});

describe('a package’s data in one world', () => {
  it('opens the folder and resets it after a confirm', async () => {
    engine.pkgData = { Achaea: { 'generic-map': 3 } };
    render(<WorldDataRow world="Achaea" id="generic-map" title="generic-map" />);
    expect(await screen.findByText(/Achaea data: 3 KB/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open data folder' }));
    expect(engine.dataOpened).toEqual([{ world: 'Achaea', id: 'generic-map' }]);
    await userEvent.click(screen.getByRole('button', { name: /Reset this world/ }));
    expect(screen.getByTestId('pkg-ask').textContent).toContain('Other worlds keep theirs');
    await userEvent.click(screen.getByRole('button', { name: 'Reset its data in Achaea' }));
    expect(await screen.findByText(/Achaea data: none yet/)).toBeInTheDocument();
    expect(screen.getByRole('status').textContent).toContain("generic-map's data in Achaea was reset");
  });
});

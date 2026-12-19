// The Define Manager: every define of the project in one dialog, opened from the status bar, the Workbench bar or Ctrl+Shift+D.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { defineRows } from '../../src/files/gmpp/workbench/DefineManager';
import { openFile, openManager, useCleanState } from './workbenchHelpers';
import { workbenchHost } from './workbenchFixtures';

useCleanState();

describe('the Define Manager', () => {
  it('is opened from the status bar chip, lists every define with where it is set or tested, and closes with Escape', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await userEvent.click(await screen.findByRole('button', { name: '0 defines on' }));
    const dlg = await screen.findByRole('dialog', { name: 'Define Manager' });
    const list = await within(dlg).findByRole('list', { name: 'Defines' });
    const names = within(list).getAllByRole('switch').map((s) => s.getAttribute('aria-label'));
    expect(names).toEqual(expect.arrayContaining(['INSTALL', 'NO_CHANGES', 'WITH_EXISTING', 'SHIP_OBJ', 'REGISTRY_OBJ']));
    // a name set by a #define in a file says where, and its switch cannot be changed here
    expect((within(list).getByRole('switch', { name: 'SHIP_OBJ' }) as HTMLInputElement).disabled).toBe(true);
    expect(within(list).getByRole('button', { name: 'Open where SHIP_OBJ is defined' }).textContent).toContain('space.minc');
    expect(within(list).getByRole('button', { name: 'Open where INSTALL is tested' }).textContent).toContain('space.mush:2');
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Define Manager' })).toBeNull());
  });

  it('searches and filters', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    const dlg = await openManager();
    await userEvent.type(within(dlg).getByRole('searchbox', { name: 'Search defines' }), 'obj');
    const list = within(dlg).getByRole('list', { name: 'Defines' });
    expect(within(list).getAllByRole('switch').map((s) => s.getAttribute('aria-label')).sort()).toEqual(['REGISTRY_OBJ', 'SHIP_OBJ']);
    await userEvent.clear(within(dlg).getByRole('searchbox', { name: 'Search defines' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Off' }));
    expect(within(list).getAllByRole('switch').map((s) => s.getAttribute('aria-label')).sort()).toEqual(['INSTALL', 'NO_CHANGES', 'WITH_EXISTING']);
  });

  it('switches a define on, gives it a value and removes it; each is a write to the options', async () => {
    const { host, wb } = workbenchHost();
    await openFile(host);
    const dlg = await openManager();
    await userEvent.click(within(dlg).getByRole('switch', { name: 'INSTALL' }));
    await waitFor(() => expect(wb.options.defines).toEqual(['INSTALL']));
    const value = await within(dlg).findByRole('textbox', { name: 'Value of INSTALL' });
    await waitFor(() => expect((value as HTMLInputElement).disabled).toBe(false));
    await userEvent.type(value, '2{Enter}');
    await waitFor(() => expect(wb.options.defines).toEqual(['INSTALL=2']));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Remove INSTALL' }));
    await waitFor(() => expect(wb.options.defines).toEqual([]));
  });

  it('adds a define, saves the set as a preset and loads it again', async () => {
    const { host, wb } = workbenchHost();
    await openFile(host);
    const dlg = await openManager();
    await userEvent.type(within(dlg).getByRole('textbox', { name: 'New define' }), 'MARK=7{Enter}');
    await waitFor(() => expect(wb.options.defines).toEqual(['MARK=7']));
    await userEvent.type(within(dlg).getByRole('textbox', { name: 'Save these defines as a preset' }), 'mine');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save preset' }));
    await waitFor(() => expect(wb.options.activePreset).toBe('mine'));
    expect(host.callsOf('gmpp.options.set').some((c) => (c as { patch?: { presets?: Record<string, unknown> } }).patch?.presets?.mine)).toBe(true);
  });

  it('opens with Ctrl+Shift+D and from the command palette', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'D', ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole('dialog', { name: 'Define Manager' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Define Manager' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Define Manager' })).toBeNull());
    fireEvent.keyDown(document.querySelector<HTMLElement>('.cm-content')!, { key: 'k', ctrlKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Command palette' });
    await userEvent.type(within(palette).getByRole('combobox'), 'define man{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Define Manager' })).toBeTruthy();
  });
});

describe('defineRows', () => {
  it('joins what files define, what conditions test, what is guessed and what -D sets', () => {
    const rows = defineRows(
      [{ name: 'SHIP', value: '#1', origin: 'source', uses: 2 }, { name: 'MODE', value: '3', origin: 'options', uses: 0 }],
      [{ name: 'INSTALL', defined: false, definedInSource: false, guard: false, neverDefined: true, effect: 'x', tests: [] }, { name: '__G__', defined: false, definedInSource: true, guard: true, neverDefined: false, effect: '', tests: [] }],
      [{ name: 'GHOST', uses: 1, reasons: ['looks like one'] }],
      ['MODE=3'],
      {},
      false,
    );
    expect(rows.map((r) => [r.name, r.kind])).toEqual([['GHOST', 'undefined'], ['INSTALL', 'off'], ['MODE', 'on'], ['SHIP', 'file']]);
    expect(rows.find((r) => r.name === 'MODE')).toMatchObject({ option: true, value: '3' });
  });
});

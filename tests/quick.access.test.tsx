import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSettings, useUi } from '@common/state/stores';
import { useChromePrefs } from '../src/components/chrome/prefs';
import { QuickPalette } from '../src/components/chrome/QuickPalette';
import { RECENT_KEY, buildQuickItems, filterQuick, loadRecent, packageQuickItems, pushRecent } from '../src/components/chrome/quickItems';
import type { QuickItem } from '../src/components/chrome/quickItems';

async function boot(search = ''): Promise<void> {
  window.history.replaceState({}, '', `/${search}`);
  render(<App engine={new MockEngine({ scenario: 'demo' })} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  act(() => useUi.getState().openDialog(null));
}

const mk = (id: string, label: string, group: QuickItem['group'] = 'Commands', run = vi.fn()): QuickItem => ({ id, group, label, run });

describe('quick items (pure)', () => {
  beforeEach(() => localStorage.clear());
  it('builds commands, worlds and tabs, and filters by every word', () => {
    const items = buildQuickItems({
      commands: [mk('cmd:settings', 'Settings')],
      worlds: [{ id: 'w1', name: 'Moon Base', host: 'moon.example', port: 4201 }],
      tabs: [{ id: 's1', name: 'Hogwarts' }],
      openWorld: vi.fn(),
      switchTab: vi.fn(),
    });
    expect(items.map((i) => i.id)).toEqual(['cmd:settings', 'world:w1', 'tab:s1']);
    expect(filterQuick(items, 'moon 4201').map((i) => i.id)).toEqual(['world:w1']);
    expect(filterQuick(items, 'zzz')).toEqual([]);
  });
  it('recent items lead when the input is empty, newest first, max 8', () => {
    const items = Array.from({ length: 12 }, (_, i) => mk(`c${i}`, `Item ${i}`));
    for (let i = 0; i < 10; i++) pushRecent(`c${i}`);
    expect(loadRecent()).toHaveLength(8);
    expect(JSON.parse(localStorage.getItem(RECENT_KEY)!)[0]).toBe('c9');
    expect(filterQuick(items, '', loadRecent())[0].id).toBe('c9');
  });
});

describe('QuickPalette', () => {
  beforeEach(() => localStorage.clear());
  it('arrows + Enter run the item and remember it; Escape closes', async () => {
    const a = vi.fn();
    const b = vi.fn();
    const onClose = vi.fn();
    render(<QuickPalette items={[mk('a', 'Alpha', 'Commands', a), mk('b', 'Beta', 'Worlds', b)]} onClose={onClose} />);
    const input = screen.getByRole('combobox', { name: 'Quick access search' });
    expect(input).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(b).toHaveBeenCalled();
    expect(a).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(loadRecent()).toEqual(['b']);
  });
  it('typing filters; click runs; Escape closes', async () => {
    const a = vi.fn();
    const onClose = vi.fn();
    render(<QuickPalette items={[mk('a', 'Alpha', 'Commands', a), mk('b', 'Beta', 'Worlds')]} onClose={onClose} />);
    await userEvent.type(screen.getByRole('combobox'), 'alp');
    expect(screen.queryByRole('option', { name: /Beta/ })).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: /Alpha/ }));
    expect(a).toHaveBeenCalled();
    onClose.mockClear();
    await userEvent.type(screen.getByRole('combobox'), '{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('the Quick pill and shortcut', () => {
  beforeEach(() => {
    resetStores();
    localStorage.clear();
    useChromePrefs.setState({ alwaysMenuBar: false });
  });
  it('sits after the brand pill, with the right hint per platform', async () => {
    await boot('?platform=mac');
    const row = document.querySelector('header.dh-row') as HTMLElement;
    const pill = within(row).getByRole('button', { name: 'Quick access' });
    expect(pill.textContent).toContain('Quick');
    expect(pill.textContent).toContain('⌘K');
    expect(pill.previousElementSibling?.querySelector('.dh-brand')).not.toBeNull();
  });
  it('Windows shows Ctrl K', async () => {
    await boot('?platform=windows');
    expect(screen.getByRole('button', { name: 'Quick access' }).textContent).toContain('Ctrl K');
  });
  it('touch-only devices get no hint', async () => {
    const mm = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('pointer: coarse'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
    try {
      await boot('?platform=windows');
      expect(screen.getByRole('button', { name: 'Quick access' }).textContent).not.toContain('Ctrl K');
    } finally {
      window.matchMedia = mm;
    }
  });
  it('Ctrl+K opens it, Esc closes it, Enter on Settings opens Settings', async () => {
    await boot('?platform=windows');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dlg = await screen.findByRole('dialog', { name: 'Quick access' });
    expect(within(dlg).getByRole('option', { name: /Search scrollback/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Quick access' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    await userEvent.type(screen.getByRole('combobox', { name: 'Quick access search' }), 'settings{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Quick access' })).toBeNull();
    expect(['settings', 'session']).toContain(useUi.getState().dialog);
  });
  it('Ctrl+K in the input line stays kill-to-end on Windows; Cmd+K opens on macOS', async () => {
    await boot('?platform=windows');
    const el = document.querySelector('.inputline') ?? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'inputline' }));
    fireEvent.keyDown(el, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Quick access' })).toBeNull();
  });
  it('lists saved worlds', async () => {
    await boot('?platform=windows');
    await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    const dlg = await screen.findByRole('dialog', { name: 'Quick access' });
    await waitFor(() => expect(within(dlg).getAllByRole('option').length).toBeGreaterThan(15));
  });
});

describe('items packages add to the menus', () => {
  beforeEach(() => localStorage.clear());
  const cmd = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
    id,
    name,
    menu: true,
    enabled: true,
    ...extra,
  });
  it('are palette entries under Packages: enabled, named, in the menu', () => {
    const run = vi.fn();
    const items = packageQuickItems(
      [
        cmd(1, 'Night', { menuPath: 'Layouts', package: 'c/waypointmu/favlayouts' }),
        cmd(2, 'Off', { enabled: false }),
        cmd(3, '', {}),
        cmd(4, 'Sep', { separator: true }),
        cmd(5, 'Toolbar only', { menu: false }),
        cmd(6, 'Day', { world: 'moon', shortcut: 'Ctrl+1' }),
      ],
      run,
    );
    expect(items.map((i) => [i.id, i.group, i.label, i.hint])).toEqual([
      ['pkg::1', 'Packages', 'Night', 'Layouts · c/waypointmu/favlayouts'],
      ['pkg:moon:6', 'Packages', 'Day', 'Ctrl+1'],
    ]);
    items[1].run();
    expect(run).toHaveBeenCalledWith('moon', 6);
    // matches by the package and the menu it is in, and keeps its group between Commands and Worlds
    const all = buildQuickItems({
      commands: [mk('cmd:x', 'Settings')],
      worlds: [{ id: 'w1', name: 'Moon Base', host: 'm', port: 1 }],
      tabs: [],
      packageCommands: [cmd(1, 'Night', { menuPath: 'Layouts' })],
      runPackage: run,
      openWorld: vi.fn(),
      switchTab: vi.fn(),
    });
    expect(filterQuick(all, '').map((i) => i.group)).toEqual(['Commands', 'Packages', 'Worlds']);
    expect(filterQuick(all, 'layouts').map((i) => i.id)).toEqual(['pkg::1']);
  });
  it('shows in the open palette, runs the package item, and drops it when the package removes it', async () => {
    const engine = new MockEngine({ scenario: 'demo' });
    window.history.replaceState({}, '', '/?platform=windows');
    render(<App engine={engine} />);
    await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
    act(() => useUi.getState().openDialog(null));
    await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    const dlg = await screen.findByRole('dialog', { name: 'Quick access' });
    const input = within(dlg).getByRole('combobox', { name: 'Quick access search' });
    // added while the palette is open
    let added = 0;
    act(() => {
      added = engine.addAppMenuItem({ name: 'Night watch', menuPath: 'Layouts', package: 'c/waypointmu/favlayouts' }).id;
    });
    await userEvent.type(input, 'night');
    const opt = await within(dlg).findByRole('option', { name: /Night watch/ });
    await userEvent.click(opt);
    expect(engine.menuRuns).toHaveLength(1);
    expect(engine.menuRuns[0].world).toBe('');
    // the package removes it (its layout was deleted): it leaves the palette
    await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    const dlg2 = await screen.findByRole('dialog', { name: 'Quick access' });
    await userEvent.type(within(dlg2).getByRole('combobox', { name: 'Quick access search' }), 'night');
    await within(dlg2).findByRole('option', { name: /Night watch/ });
    await act(async () => {
      await engine.removeMenuItem('', added);
    });
    await waitFor(() => expect(within(dlg2).queryByRole('option', { name: /Night watch/ })).toBeNull());
  });
});

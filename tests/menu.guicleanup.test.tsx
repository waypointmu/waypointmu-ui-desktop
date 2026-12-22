// What the GUI menus no longer list (terminal-client leftovers), and View > Script Log, listed only
// while script errors are collected.
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useMenus, type MenuItem } from '../src/components/menu/MenuBar';
import { useQuickItems } from '../src/components/chrome/useQuickItems';
import { HintStrip } from '@common/devtools/HintStrip';
import { useHints } from '@common/devtools/hints';
import { useModel } from '@common/model/store';
import { useSessions, useSettings } from '@common/state/stores';
import { DEFAULT_SETTINGS } from '@common/api/types';

const set = (scriptErrors: 'output' | 'log' | 'both'): void =>
  act(() => useSettings.setState({ settings: { ...DEFAULT_SETTINGS, scriptErrors } }));
const actions = (menus: ReturnType<typeof useMenus>): string[] =>
  menus.flatMap((m) => m.items.flatMap((it) => (it === 'sep' ? [] : [(it as MenuItem).action ?? ''])));

describe('GUI menus', () => {
  afterEach(() => set('output'));

  it('lists no panel numbers, focus mode, hints toggle or layout settings', () => {
    const { result } = renderHook(() => useMenus());
    for (const a of ['winnav-hints', 'winnav-focus', 'hints-toggle', 'layout-settings'])
      expect(actions(result.current)).not.toContain(a);
  });

  it('lists View > Relay History..., which opens the history window', () => {
    const { result } = renderHook(() => useMenus());
    expect(actions(result.current)).toContain('relay-history');
  });

  it('lists Script Log only while script errors are collected, following the preference live', () => {
    set('output');
    const menus = renderHook(() => useMenus());
    const quick = renderHook(() => useQuickItems(false));
    const inQuick = (): boolean => quick.result.current.some((i) => i.id === 'cmd:scriptlog');
    expect(actions(menus.result.current)).not.toContain('scriptlog');
    expect(inQuick()).toBe(false);
    for (const where of ['log', 'both'] as const) {
      set(where);
      expect(actions(menus.result.current)).toContain('scriptlog');
      expect(inQuick()).toBe(true);
    }
    set('output');
    expect(actions(menus.result.current)).not.toContain('scriptlog');
    expect(inQuick()).toBe(false);
  });
});

describe('notice strip', () => {
  it('shows no ^X keys, the size while dragging and attention notices without a key', () => {
    useSessions.setState({ fg: 'w' } as never);
    useModel.setState({ panels: {} } as never);
    act(() => useHints.setState({ mode: 'on', off: {}, prefix: true, drag: '' }));
    const { container } = render(<HintStrip />);
    expect(container).toBeEmptyDOMElement();
    act(() => useHints.setState({ drag: '38 cols · 42%' }));
    expect(screen.getByRole('region').textContent).toBe('38 cols · 42%');
    act(() => {
      useHints.setState({ drag: '' });
      useModel.setState({
        panels: { w: [{ window: 'map', title: 'Map', owner: 'pkg:nexus', state: 'pending', attention: 'request' }] },
      } as never);
    });
    const text = screen.getByRole('region').textContent ?? '';
    expect(text).toContain('Map wants');
    expect(text).not.toContain('^X');
  });
});

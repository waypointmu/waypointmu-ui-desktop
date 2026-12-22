// The input bar's corner control: a click on its grip opens the mode menu, the modes switch the
// arrangement, and floating gives it a title strip with a Pin to the bottom button.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useWidgets } from '@common/widgets/store';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { menuSide, menuStep } from '@common/widgets/inputMenu';
import { WidgetSpace } from '../src/widgets/WidgetSpace';

const S = 'ib';
beforeAll(() => {
  if (!('PointerEvent' in globalThis)) (globalThis as unknown as Record<string, unknown>).PointerEvent = class extends MouseEvent {};
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 600], ['offsetHeight', 60]] as const) {
    Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v });
  }
});
afterEach(() => useWidgets.setState({ by: {} }));

const grip = () => screen.getByRole('button', { name: 'Input bar layout' });

describe('the input bar corner menu', () => {
  it('opens on a click of the grip, lists the three modes, and pinned is the default', () => {
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    const g = grip();
    act(() => {
      fireEvent.pointerDown(g, { button: 0, clientX: 5, clientY: 5 });
      window.dispatchEvent(new MouseEvent('pointerup'));
    });
    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['●Pinned to the bottom', 'Beside the text', 'Floating']);
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
  });
  it('switches to floating, shows the title strip and pins back from it', () => {
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    act(() => {
      fireEvent.pointerDown(grip(), { button: 0 });
      window.dispatchEvent(new MouseEvent('pointerup'));
    });
    act(() => screen.getByRole('menuitemradio', { name: /Floating/ }).click());
    const a = useWidgets.getState().by[S]!;
    expect(a.input).toBe('float');
    expect(a.inputBox!.x + a.inputBox!.w).toBeLessThanOrEqual(1);
    expect(a.inputBox!.y + a.inputBox!.h).toBeLessThanOrEqual(1);
    act(() => screen.getByRole('button', { name: 'Pin to the bottom' }).click());
    expect(useWidgets.getState().by[S]!.input).toBe('full');
  });
});

const open = () =>
  act(() => {
    fireEvent.pointerDown(grip(), { button: 0, clientX: 5, clientY: 5 });
    window.dispatchEvent(new MouseEvent('pointerup'));
  });

describe('the input bar layout icon and menu', () => {
  it('is keyboard reachable, labelled, with a tooltip', () => {
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    const g = grip();
    expect(g).toHaveAttribute('tabindex', '0');
    expect(g).toHaveAttribute('aria-haspopup', 'menu');
    expect(g.getAttribute('title')).toMatch(/layout/i);
    act(() => {
      fireEvent.keyDown(g, { key: 'Enter' });
    });
    expect(screen.getByRole('menu', { name: 'Input bar' })).toBeInTheDocument();
  });
  it('sits at the bottom left in the css, in a gutter, and the menu is not height-limited', () => {
    const css = readFileSync(resolve(__dirname, '../../waypointmu-ui-common/src/widgets/widgets.css'), 'utf8');
    const grip = css.match(/\.ws-input-grip \{[^}]*\}/)![0];
    expect(grip).toMatch(/left:\s*0/);
    expect(grip).toMatch(/bottom:\s*0/);
    expect(grip).not.toMatch(/top:/);
    expect(css).toMatch(/\.ws-input:not\(\.ws-input-float\) \{[^}]*padding-left/);
    const menu = css.match(/\.ws-input-menu \{[^}]*\}/)![0];
    expect(menu).toMatch(/max-height:\s*none/);
    expect(menu).toMatch(/overflow:\s*visible/);
    expect(menu).toMatch(/z-index:\s*1000/);
  });
  it('renders every mode with the current one checked, and no scroll constraint inline', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 540, bottom: 600, left: 0, right: 1000, width: 1000, height: 60, x: 0, y: 540, toJSON: () => ({}) });
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    open();
    rect.mockRestore();
    const m = screen.getByRole('menu');
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
    expect(m.style.maxHeight).toBe('');
    expect(m.style.overflow).toBe('');
    expect(m).toHaveAttribute('data-side', 'up');
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Pinned/ }));
  });
  it('moves with the arrows, wraps, and closes on Esc and on an outside click', () => {
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    open();
    const m = screen.getByRole('menu');
    act(() => {
      fireEvent.keyDown(m, { key: 'ArrowDown' });
    });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Beside/ }));
    act(() => {
      fireEvent.keyDown(m, { key: 'End' });
    });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Floating/ }));
    act(() => {
      fireEvent.keyDown(m, { key: 'ArrowDown' });
    });
    expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: /Pinned/ }));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(grip());
    open();
    expect(screen.getByRole('menu')).toBeInTheDocument();
    act(() => {
      fireEvent.pointerDown(document.body);
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('menu placement logic', () => {
  it('opens up from the bottom bar when there is room, flips down only when it must', () => {
    expect(menuSide({ top: 500, bottom: 560 }, 120, 600, 'up')).toBe('up');
    expect(menuSide({ top: 50, bottom: 110 }, 120, 600, 'up')).toBe('down');
    expect(menuSide({ top: 50, bottom: 590 }, 120, 600, 'up')).toBe('up');
  });
  it('floating prefers down and flips up near the bottom edge', () => {
    expect(menuSide({ top: 100, bottom: 160 }, 120, 600, 'down')).toBe('down');
    expect(menuSide({ top: 400, bottom: 590 }, 120, 600, 'down')).toBe('up');
  });
  it('steps over disabled items and wraps', () => {
    expect(menuStep('ArrowDown', 0, [true, false, true])).toBe(2);
    expect(menuStep('ArrowDown', 2, [true, false, true])).toBe(0);
    expect(menuStep('ArrowUp', 0, [true, true, true])).toBe(2);
    expect(menuStep('Home', 2, [true, true, true])).toBe(0);
    expect(menuStep('End', 0, [true, true, true])).toBe(2);
    expect(menuStep('ArrowDown', 0, [false, false])).toBe(-1);
  });
});

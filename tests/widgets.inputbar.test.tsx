// The input bar's corner control: a click on its grip opens the mode menu, the modes switch the
// arrangement, and floating gives it a title strip with a Pin to the bottom button.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useWidgets } from '@common/widgets/store';
import { WidgetSpace } from '../src/widgets/WidgetSpace';

const S = 'ib';
beforeAll(() => {
  if (!('PointerEvent' in globalThis)) (globalThis as unknown as Record<string, unknown>).PointerEvent = class extends MouseEvent {};
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 600], ['offsetHeight', 60]] as const) {
    Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v });
  }
});
afterEach(() => useWidgets.setState({ by: {} }));

const grip = () => screen.getByRole('button', { name: 'Input bar options' });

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

// The action bar (wpmu.ui.bar, slot input.above): one wrapping row of buttons directly above the input
// line, in every input bar mode, with no height of its own when nothing is in it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useWidgets } from '@common/widgets/store';
import { useSlots } from '@common/slots/store';
import { defaultArrangement } from '@common/widgets/tree';
import type { SlotEntry } from '@common/api/types';
import { WidgetSpace } from '../src/widgets/WidgetSpace';

const S = 'ab';
beforeAll(() => {
  if (!('PointerEvent' in globalThis)) (globalThis as unknown as Record<string, unknown>).PointerEvent = class extends MouseEvent {};
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 600], ['offsetHeight', 60]] as const) {
    Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v });
  }
});
afterEach(() => {
  useWidgets.setState({ by: {} });
  useSlots.getState().reset();
});

const exits = (slot: SlotEntry['slot'] = 'input.above'): SlotEntry => ({
  package: 'waypoint-room',
  world: 'w',
  slot,
  id: 'exits',
  order: 0,
  title: 'Exits',
  items: [
    { id: 'n', label: 'North' },
    { id: 'e', label: 'East' },
  ],
});

const mode = (input: 'full' | 'text' | 'float'): void => {
  useWidgets.setState({ by: { [S]: { ...defaultArrangement(), input } } });
};

describe('the action bar', () => {
  it('has no row while nothing is in it', () => {
    const { container } = render(<WidgetSpace session={S} main={<div>text</div>} />);
    expect(container.querySelector('.slot-row')).toBeNull();
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  for (const m of ['full', 'text', 'float'] as const) {
    it(`sits in the input bar's box above the input line (${m})`, () => {
      mode(m);
      act(() => useSlots.getState().apply(S, [exits()]));
      const { container } = render(<WidgetSpace session={S} main={<div>text</div>} />);
      const bar = screen.getByRole('toolbar', { name: 'Quick actions' });
      const box = container.querySelector('.ws-input')!;
      expect(box.contains(bar)).toBe(true);
      // directly above the input slot, before it in the document
      const slot = container.querySelector('.ws-input-slot')!;
      expect(bar.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(bar.classList.contains('slot-float')).toBe(m === 'float');
      expect(screen.getAllByRole('button', { name: /North|East/ })).toHaveLength(2);
    });
  }

  it('input.below is drawn under the input line', () => {
    act(() => useSlots.getState().apply(S, [exits('input.below')]));
    const { container } = render(<WidgetSpace session={S} main={<div>text</div>} />);
    const bar = screen.getByRole('toolbar', { name: 'Quick actions below the input line' });
    expect(container.querySelector('.ws-input-slot')!.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the player can hide it per world', () => {
    act(() => useSlots.getState().apply(S, [exits()]));
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    act(() => useSlots.getState().setShown(S, false));
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});

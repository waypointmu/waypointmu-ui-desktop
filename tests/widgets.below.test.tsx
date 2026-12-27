// A package's strip under the input line (region ids "below..."): the input bar is lifted above it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useWidgets } from '@common/widgets/store';
import { defaultArrangement, type TreeNode } from '@common/widgets/tree';
import { WidgetSpace } from '../src/widgets/WidgetSpace';

const S = 'below';
beforeAll(() => {
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 600], ['offsetHeight', 60]] as const) {
    Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v });
  }
});
afterEach(() => useWidgets.setState({ by: {} }));

describe('the strip under the input line', () => {
  it('lifts the input bar above it', () => {
    const root: TreeNode = { kind: 'split', dir: 'col', sizes: [0.8, 0.2], kids: [{ kind: 'text' }, { kind: 'region', id: 'below', name: 'Below', tabs: ['win:x'] }] };
    useWidgets.setState({ by: { [S]: { ...defaultArrangement(), root, input: 'text' } } });
    const { container } = render(<WidgetSpace session={S} main={<div>text</div>} />);
    const bar = () => container.querySelector<HTMLElement>('.ws-input')!;
    // nothing in the strip yet: it takes no room
    expect(bar().style.bottom).toBe('0px');
    // drawn while a region is edited, as while a widget is dragged
    act(() => useWidgets.getState().startEdit(S));
    expect(parseFloat(bar().style.bottom)).toBeGreaterThan(90);
    expect(screen.getByTestId('widget-space')).toBeInTheDocument();
    act(() => useWidgets.getState().endEdit(false));
  });
});

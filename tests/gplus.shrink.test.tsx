// A screen that raised the text covers its own controls: the client always offers the way back.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const arrange = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@common/gplus/store', async (original) => ({ ...(await original<object>()), arrange }));

import { GplusFrame } from '@common/gplus/GplusFrame';
import { useGplus } from '@common/gplus/store';

afterEach(cleanup);

describe('raised textport', () => {
  it('offers Shrink text only while a screen has raised it', () => {
    const rect = { x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect as DOMRect);
    for (const k of ['clientWidth', 'clientHeight']) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => 600 });
    const model = (expanded: boolean) => ({
      s: { model: { presentation: 'text', place: {}, places: [], rev: 1, textport: { supplied: true, expanded } }, frames: {}, art: {}, packages: [] },
    });
    useGplus.setState({ by: model(false) } as never);
    const view = render(<GplusFrame session="s">text</GplusFrame>);
    expect(view.queryByText('Shrink text')).toBeNull();
    useGplus.setState({ by: model(true) } as never);
    view.rerender(<GplusFrame session="s">text</GplusFrame>);
    fireEvent.click(view.getByText('Shrink text'));
    expect(arrange).toHaveBeenCalledWith('s', { op: 'shrink' });
  });
});

import { inTextport } from '@common/gplus/geometry';

describe('raising a tall textport at the left', () => {
  it('widens it, and leaves it alone otherwise', () => {
    const port = { x: 0, y: 31, w: 600, h: 700 };
    const s = { fontSize: 14 } as never;
    expect(inTextport(port, s, 740, 70, 20, true, 31, 1288).w).toBe(902);
    expect(inTextport(port, s, 740, 70, 20, false, 31, 1288)).toEqual(port);
  });
});

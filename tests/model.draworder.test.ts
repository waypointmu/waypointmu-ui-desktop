import { describe, expect, it } from 'vitest';
import { drawOrder } from '@common/model/ModelWindows';
import type { Placement } from '@common/model/types';

const p = (window: string, layer: number, z: number, y: number): Placement => ({
  window, surface: layer ? 'float' : 'dock', layer, z, box: { X: 60, Y: y, W: 20, H: 10 },
});

describe('drawOrder', () => {
  it('keeps docked windows where they are when one is focused', () => {
    const names = (ps: Placement[]) => [...ps].sort(drawOrder).map((x) => x.window);
    expect(names([p('vitals', 0, 1, 0), p('chat', 0, 2, 10)])).toEqual(['vitals', 'chat']);
    expect(names([p('vitals', 0, 9, 0), p('chat', 0, 2, 10)])).toEqual(['vitals', 'chat']);
  });
  it('stacks floats by z', () => {
    expect([p('a', 1, 9, 0), p('b', 1, 2, 10)].sort(drawOrder).map((x) => x.window)).toEqual(['b', 'a']);
  });
});

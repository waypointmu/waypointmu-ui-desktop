// A canvas with layers (compiled art) draws its pictures and raises "hit" for a click area.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeView } from '@common/model/ModelWindows';

afterEach(cleanup);

describe('canvas', () => {
  it('draws layers and reports a hit', () => {
    const activate = vi.fn();
    const { container, getByRole } = render(
      <NodeView
        tree="t"
        window="w"
        session="s"
        activate={activate}
        node={{
          id: 'c',
          widget: 'canvas',
          props: {
            alt: 'bridge',
            viewBox: [0, 0, 100, 50],
            layers: [{ key: 'a', x: 0, y: 0, w: 100, h: 50, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }],
            hits: [{ ref: 'dot', key: 'd', name: 'The dot', x: 10, y: 5, w: 20, h: 10 }],
            boxes: { dot: [10, 5, 20, 10] },
          },
        }}
      />,
    );
    expect(container.querySelector('[data-layer="a"]')?.shadowRoot?.querySelector('svg')).not.toBeNull();
    fireEvent.click(getByRole('button', { name: 'The dot' }));
    expect(activate).toHaveBeenCalledWith('s', {
      tree: 't',
      node: 'c',
      event: 'hit',
      window: 'w',
      value: { ref: 'dot', key: 'd', value: undefined, x: 10, y: 5 },
    });
  });
});

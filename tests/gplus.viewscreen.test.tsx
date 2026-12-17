// A GMCP+ viewscreen drawn by the package's script: its hosted window is shown inside the widget,
// a ship chosen there is the viewscreen's selection, and without it the client's own is drawn.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GpNodeView, type GpNode } from '@packages/model-view/src/gplus';
import { Viewscreen } from '@common/gplus/Viewscreen';
import { modelWindows } from '@common/model/ModelWindows';
import { useModel } from '@common/model/store';
import type { Layout } from '@common/model/types';

afterEach(() => {
  cleanup();
  useModel.getState().reset();
});

const node: GpNode = { id: 'main/vs', widget: 'viewscreen', hosts: ['a/look', 'a/base'], events: ['select'], props: {} };

const layout = {
  session: 's',
  arrange: { windows: [{ window: 'viewscreen', hidden: true, reason: 'hosted', layer: 0, z: 1 }] },
  trees: { viewscreen: 't' },
  owners: { viewscreen: 'pkg:a/base' },
} as unknown as Layout;

const host = (): void => {
  useModel.getState().setLayout(layout);
  useModel.getState().setSnapshot({
    trees: [
      {
        id: 't',
        owner: 'pkg:a/base',
        seq: 1,
        root: {
          id: 'root',
          widget: 'stack',
          children: [
            {
              id: 'stage',
              widget: 'canvas',
              props: { viewBox: [0, 0, 640, 360], boxes: { '7': [0, 0, 64, 48] } },
              children: [{ id: '7', widget: 'mud3d', props: { alt: 'A raider' }, layout: { anchor: '7' } }],
            },
          ],
        },
      },
    ],
  } as never);
};

const view = (activate = vi.fn()) =>
  render(<GpNodeView node={node} frames={{}} activate={activate} surface={(p) => <Viewscreen session="s" {...p} />} />);

describe('hosted viewscreen', () => {
  it('draws the script inside the widget, never as a panel, and picks a ship', () => {
    host();
    const activate = vi.fn();
    const r = view(activate);
    const ship = r.container.querySelector('.gp-surface .mw-w-mud3d');
    expect(ship?.textContent).toBe('A raider');
    expect(modelWindows(layout)).toEqual([]);
    fireEvent.click(ship as Element);
    expect(activate).toHaveBeenCalledWith({ target: 'main/vs', event: 'select', value: { id: '7', cid: '7' } });
  });

  it("keeps the client's own viewscreen when no script of these packages draws one", () => {
    const r = view();
    expect(r.container.querySelector('.gp-surface')).toBeNull();
    expect(r.container.querySelector('.gp-viewscreen')).not.toBeNull();
  });
});

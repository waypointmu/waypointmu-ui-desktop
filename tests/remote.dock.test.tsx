// The remote-control drag against the real widget space: the stable attributes a probe can aim at,
// the zones the layout offers, and a drag of the input bar's grip that runs the shell's own logic.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useWidgets } from '@common/widgets/store';
import { useUi } from '@common/state/stores';
import { WidgetSpace } from '../src/widgets/WidgetSpace';
import { actDrag, domQuery, resolveWhere } from '../src/remote/probe';
import { dropZones } from '../src/remote/zones';

const S = 'dock';
// the layout profile the window reads and writes: what was saved is what is read back
const saved = new Map<string, string>();
const engine = { widgetLayout: async (id: string) => saved.get(id) ?? '', setWidgetLayout: async (id: string, text: string) => void saved.set(id, text) };
beforeAll(() => {
  useUi.setState({ engine: engine as never });
  if (!('PointerEvent' in globalThis)) (globalThis as unknown as Record<string, unknown>).PointerEvent = class extends MouseEvent {};
  for (const [k, v] of [['clientWidth', 1000], ['clientHeight', 600], ['offsetHeight', 60]] as const) {
    Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => v });
  }
});
afterEach(() => {
  cleanup();
  saved.clear();
  useWidgets.setState({ by: {} });
});

describe('the widget space for the remote probe', () => {
  it('marks the space, and the input bar grip, and registers its drop zones', async () => {
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    const q = domQuery('[data-testid=widget-space]');
    expect(q.elements[0].data).toMatchObject({ session: S, mode: 'snap', testid: 'widget-space' });
    expect(domQuery('[data-testid=input-bar-grip]').total).toBe(1);
    const z = dropZones(S);
    expect(z).toHaveLength(1);
    const ids = z[0].zones.map((x) => x.id);
    expect(ids).toContain('bar:text');
    expect(ids).toContain('bar:full');
    expect(ids).toContain('float');
  });

  it('a drag of the input bar grip onto the text zone moves the bar beside the text', async () => {
    render(<WidgetSpace session={S} main={<div>text</div>} />);
    const grip = document.querySelector('[data-testid=input-bar-grip]') as HTMLElement;
    grip.getBoundingClientRect = () => ({ x: 0, y: 560, left: 0, top: 560, right: 20, bottom: 580, width: 20, height: 20, toJSON: () => ({}) }) as DOMRect;
    expect(useWidgets.getState().by[S]?.input ?? 'full').toBe('full');
    let r: Awaited<ReturnType<typeof actDrag>> | undefined;
    await act(async () => {
      r = await actDrag({ from: { selector: '[data-testid=input-bar-grip]' }, to: { zone: 'bar:text', session: S }, steps: 5, delayMs: 0 });
    });
    expect(r?.ok).toBe(true);
    expect(r?.detail).toContain('input bar with the game text');
    await act(async () => void (await new Promise((res) => setTimeout(res, 20))));
    expect(useWidgets.getState().by[S]?.input).toBe('text');
  });
});

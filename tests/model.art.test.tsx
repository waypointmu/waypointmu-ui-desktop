// Compiled art in the webview: what the sanitiser lets through, states redrawing only what they
// touch, animations, shaped click areas and fonts.
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeView } from '@common/model/ModelWindows';
import { colour, easing, loadFonts, movingSvg, safeCss, safeSvg, sample, type Anim } from '@common/model/artsvg';
import type { Node } from '@common/model/types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const doc = (body: string): string => `<svg ${NS} viewBox="0 0 10 10">${body}</svg>`;
const out = (body: string): string => safeSvg(doc(body))?.innerHTML ?? 'refused';

describe('sanitiser', () => {
  it('keeps full SVG as written', () => {
    const kept = out(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient>' +
        '<filter id="f"><feGaussianBlur stdDeviation="2"/></filter><mask id="m"><rect/></mask>' +
        '<clipPath id="c"><path d="M0 0h1v1z"/></clipPath><symbol id="s"><circle r="1"/></symbol></defs>' +
        '<style>.a{fill:url(#g);stroke:rgb(1,2,3)}</style><use xlink:href="#s"/>' +
        '<path class="a" fill="url(#g)" filter="url(#f)" mask="url(\'#m\')" clip-path="url(#c)" style="opacity:0.5"/>' +
        '<text><textPath href="#c">t</textPath></text><image href="data:image/png;base64,UE5H"/>' +
        '<rect><animate attributeName="opacity" values="0;1" dur="1s"/></rect>',
    );
    for (const want of [
      'linearGradient',
      'feGaussianBlur',
      'mask',
      'clipPath',
      '<style>.a{fill:url(#g)',
      'xlink:href="#s"',
      'filter="url(#f)"',
      'textPath href="#c"',
      'data:image/png',
      '<animate',
    ])
      expect(kept).toContain(want);
  });

  it.each([
    '<script>alert(1)</script>',
    '<rect onclick="alert(1)" ONLOAD="x()" onbegin="y()"/>',
    '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="http://evil/x"/></div></foreignObject>',
    '<h:iframe xmlns:h="http://www.w3.org/1999/xhtml" src="http://evil/"/>',
    '<image href="http://evil/p.png"/>',
    '<image xlink:href="//evil/p.png"/>',
    '<image href="data:image/svg+xml;base64,PHN2Zy8+"/>',
    '<use href="http://evil/a.svg#x"/>',
    '<a href="javascript:alert(1)"><rect/></a>',
    '<rect fill="url(http://evil/x)"/>',
    '<rect fill="url(#a) url(\'evil.svg#b\')"/>',
    '<rect style="background:url(//evil)"/>',
    '<rect style="b:u\\72l(//evil)"/>',
    '<rect style="b:image-set(&quot;//evil&quot; 1x)"/>',
    '<style>@import "http://evil/x.css";</style>',
    '<style>@font-face{font-family:x;src:url(http://evil/f)}</style>',
    '<style>rect{fill:url(http://evil)}</style>',
    '<style>:host{position:fixed}</style>',
    '<a><set attributeName="href" to="javascript:alert(1)"/></a>',
    '<rect><animate attributeName="xlink:href" values="javascript:alert(1)"/></rect>',
    '<feImage href="http://evil/"/>',
    '<handler>alert(1)</handler>',
  ])('removes %s', (hostile) => {
    expect(out(hostile)).not.toMatch(/evil|javascript|alert|<script|foreignObject|iframe|onclick|onload|onbegin|:host|handler/i);
  });

  it('refuses entities, broken XML and oversize, and bounds <use>', () => {
    expect(safeSvg('<!DOCTYPE svg [<!ENTITY a "aaaa">]>' + doc('<text>&a;</text>'))).toBeNull();
    expect(safeSvg(doc('<rect>'))).toBeNull();
    expect(safeSvg('<html xmlns="http://www.w3.org/1999/xhtml"/>')).toBeNull();
    expect(safeSvg(doc('x'.repeat(2_000_001)))).toBeNull();
    let bomb = '<g id="l0"><rect/></g>';
    for (let i = 1; i <= 8; i++) bomb += `<g id="l${i}">${`<use href="#l${i - 1}"/>`.repeat(10)}</g>`;
    expect(out(bomb)).not.toContain('<use');
    expect(out('<g id="a"><use href="#a"/></g>')).not.toContain('<use');
    expect(safeSvg(`<svg ${NS} viewBox="0 0 1 1" onload="x()" style="position:fixed"/>`)?.outerHTML).not.toMatch(
      /onload|position/,
    );
  });

  it('judges CSS', () => {
    expect(safeCss('url(#a)')).toBe(true);
    expect(safeCss('URL(HTTP://x)')).toBe(false);
    expect(safeCss('url(/*c*/#a)')).toBe(true);
    expect(safeCss('src("x")')).toBe(false);
  });
});

describe('animation', () => {
  it('interpolates numbers and colours, steps the rest', () => {
    const linear = easing();
    expect(sample([[0, 0], [100, 10]], 25, linear)).toBe(2.5);
    expect(sample([[0, '#000'], [100, '#ffffff']], 50, linear)).toBe('rgba(128, 128, 128, 1)');
    expect(sample([[0, 'rgba(0,0,0,0)'], [100, 'red']], 50, linear)).toBe('rgba(128, 0, 0, 0.5)');
    expect(sample([[0, 'a'], [100, 'b']], 99, linear)).toBe('a');
    expect(sample([[0, 'a'], [100, 'b']], 100, linear)).toBe('b');
    expect(sample([[50, 4], [100, 8]], 0, linear)).toBe(4);
    expect(easing('inQuad')(0.5)).toBe(0.25);
    expect(easing('outQuad')(0.5)).toBe(0.75);
    expect(easing('steps(4)')(0.3)).toBe(0.25);
    expect(easing('constructor')(0.3)).toBe(0.3);
    expect(colour('#12')).toBeNull();
  });

  const level = { x: 0, y: 0, rotate: 0, scale: 1, origin: [5, 5], opacity: 1, visible: true };
  const anim: Anim = {
    svg: doc('<g data-mudart="pos"><rect width="{{width}}" fill="{{tone}}"/><text>{{label}}</text></g>'),
    values: { width: 1, tone: '#000000', label: '<b>' },
    chain: [level, level],
    tracks: [
      { id: 'a', run: 'auto', at: 1, slot: 'width', keys: [[0, 1], [100, 9]] },
      { id: 'b', run: 'auto', at: 1, slot: 'tone', keys: [[0, '#000000'], [100, '#ff0000']], repeat: true },
      { id: 'c', run: 'auto', at: 0, slot: 'x', keys: [[0, 0], [100, 10]] },
      { id: 'd', run: 'auto', at: 1, slot: 'opacity', keys: [[0, 1], [100, 0.2]] },
    ],
  };

  it('writes attributes of the moving layer', () => {
    const m = movingSvg(anim, new Map())!;
    const rect = m.svg.querySelector('rect')!;
    const pos = m.svg.querySelector('g[data-mudart="pos"]')!;
    expect(m.svg.querySelector('text')?.textContent).toBe('<b>');
    expect(m.draw(() => 50)).toBe(true);
    expect(rect.getAttribute('width')).toBe('5');
    expect(rect.getAttribute('fill')).toBe('rgba(128, 0, 0, 1)');
    expect(pos.getAttribute('transform')).toBe('translate(5 0)');
    expect(pos.getAttribute('opacity')).toBe('0.6');
    m.draw(() => 250);
    expect(rect.getAttribute('width')).toBe('9');
    expect(rect.getAttribute('fill')).toBe('rgba(128, 0, 0, 1)'); // repeats
  });

  it('places with one-way scale and skew, as the engine does', () => {
    const m = movingSvg(
      {
        ...anim,
        chain: [level, { ...level, scale: 2, scaleX: 1, scaleY: 1, skewX: 0, skewY: 5 }],
        tracks: [
          { id: 'f', run: 'on', at: 1, slot: 'skewX', keys: [[0, 0], [100, 20]] },
          { id: 'g', run: 'on', at: 1, slot: 'scaleY', keys: [[0, 1], [100, 3]] },
        ],
      },
      new Map(),
    )!;
    m.draw(() => 50);
    expect(m.svg.querySelector('g[data-mudart="pos"]')!.getAttribute('transform')).toBe(
      'translate(5 5) skewX(10) skewY(5) scale(2 4) translate(-5 -5)',
    );
  });

  it('never writes an unsafe value', () => {
    const m = movingSvg(
      { ...anim, tracks: [{ id: 'e', run: 'on', at: 1, slot: 'tone', keys: [[0, '#000'], [100, 'url(//evil)']] }] },
      new Map(),
    )!;
    m.draw(() => 100);
    expect(m.svg.outerHTML).not.toContain('evil');
  });

  it('runs a frame loop in the canvas and stops it', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const view = render(canvas([{ ...at, key: 'p', svg: doc(''), anim }]));
    const rect = () => shadow(view.container, 'p').querySelector('rect')!.getAttribute('width');
    expect(rect()).toBe('1');
    frames.shift()!(1050);
    expect(rect()).toBe('5');
    // a change elsewhere does not restart it
    now.mockReturnValue(1060);
    view.rerender(canvas([{ ...at, key: 'p', svg: doc(''), anim: { ...anim, values: { ...anim.values, label: 'x' } } }]));
    expect(rect()).toBe('5.8');
    view.unmount();
    now.mockRestore();
  });

  it('shows the last keys when motion is not wanted', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const view = render(canvas([{ ...at, key: 'p', svg: doc(''), anim }]));
    expect(shadow(view.container, 'p').querySelector('rect')!.getAttribute('width')).toBe('9');
  });
});

const at = { x: 0, y: 0, w: 100, h: 50 };
const activate = vi.fn();

function canvas(layers: object[], more: Record<string, unknown> = {}) {
  const node: Node = { id: 'c', widget: 'canvas', props: { viewBox: [0, 0, 100, 50], layers, ...more } };
  return <NodeView tree="t" window="w" session="s" activate={activate} node={node} />;
}

const shadow = (c: HTMLElement, key: string): ShadowRoot => c.querySelector(`[data-layer="${key}"]`)!.shadowRoot!;

describe('canvas', () => {
  it('redraws only the layers that change', () => {
    const a = { ...at, key: 'a', svg: doc('<rect fill="red"/>') };
    const b = { ...at, key: 'b', svg: doc('<rect fill="blue"/>') };
    const view = render(canvas([a, b]));
    const before = [shadow(view.container, 'a').querySelector('rect'), shadow(view.container, 'b').querySelector('rect')];
    view.rerender(canvas([{ ...a }, { ...b, svg: doc('<rect fill="green"/>') }]));
    expect(shadow(view.container, 'a').querySelector('rect')).toBe(before[0]);
    expect(shadow(view.container, 'b').querySelector('rect')).not.toBe(before[1]);
    expect(shadow(view.container, 'b').querySelector('rect')?.getAttribute('fill')).toBe('green');
  });

  it('clicks a shaped area by mouse and keyboard', () => {
    activate.mockClear();
    const view = render(
      canvas([], {
        hits: [{ ref: 'tag:hull', key: 'h1', x: 1, y: 2, w: 3, h: 4, path: 'M0 0L9 9Z', transform: 'translate(1 0)' }],
      }),
    );
    const path = view.getByRole('button', { name: 'h1' });
    expect(path.tagName).toBe('path');
    expect(path.getAttribute('transform')).toBe('translate(1 0)');
    fireEvent.keyDown(path, { key: 'Enter' });
    expect(activate).toHaveBeenCalledWith('s', expect.objectContaining({
      event: 'hit',
      value: { ref: 'tag:hull', key: 'h1', value: undefined, repeat: undefined, x: 1, y: 2 },
    }));
  });

  it('registers fonts under names of their own', () => {
    const added: string[] = [];
    vi.stubGlobal('FontFace', class {
      constructor(public family: string) {
        added.push(family);
      }
      load = () => Promise.resolve();
    });
    Object.defineProperty(document, 'fonts', { configurable: true, value: { add: () => {} } });
    const fonts = [{ family: 'Antonio', src: 'data:font/woff2;base64,d09GMg==' }];
    const view = render(
      canvas([{ ...at, key: 'a', svg: doc('<text font-family="Antonio, sans-serif" style="font: 12px Antonio">x</text>') }], { fonts }),
    );
    const text = shadow(view.container, 'a').querySelector('text')!;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^mudart-/);
    expect(text.getAttribute('font-family')).toBe(`"${added[0]}", Antonio, sans-serif`);
    expect(text.getAttribute('style')).toContain(added[0]!);
    expect(loadFonts([{ family: 'x', src: 'http://evil/f.woff2' }]).size).toBe(0);
    delete (document as { fonts?: unknown }).fonts;
  });
});

describe('a placed layer', () => {
  const svg = doc('<g data-mudart="pos"><rect/></g>');
  const node = (layers: unknown[]): Node => ({ id: 'c', widget: 'canvas', props: { viewBox: [0, 0, 10, 10], layers } });
  const layer = (extra: object): unknown => ({ key: 'a', x: 0, y: 0, w: 10, h: 10, svg, ...extra });
  const group = (el: Element): Element => el.querySelector('[data-layer="a"]')!.shadowRoot!.querySelector('g')!;

  it('is moved, not built again', () => {
    const view = render(<NodeView node={node([layer({ place: { transform: 'translate(1 2)', opacity: 1 } })])} tree="t" window="w" session="s" activate={() => {}} />);
    const g = group(view.container);
    expect(g.getAttribute('transform')).toBe('translate(1 2)');
    expect(g.hasAttribute('opacity')).toBe(false);
    view.rerender(<NodeView node={node([layer({ place: { transform: 'rotate(5) scale(2)', opacity: 0.5 } })])} tree="t" window="w" session="s" activate={() => {}} />);
    expect(group(view.container)).toBe(g);
    expect([g.getAttribute('transform'), g.getAttribute('opacity')]).toEqual(['rotate(5) scale(2)', '0.5']);
    view.rerender(<NodeView node={node([layer({ place: { opacity: 1 } })])} tree="t" window="w" session="s" activate={() => {}} />);
    expect(group(view.container)).toBe(g);
    expect([g.hasAttribute('transform'), g.hasAttribute('opacity')]).toEqual([false, false]);
  });

  it('is not built again either while it is animated', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true })); // the last key, no clock
    const moving = (x: number, text: string): unknown =>
      layer({
        place: { opacity: 1 },
        anim: {
          svg: doc('<g data-mudart="pos"><text>{{text}}</text></g>'),
          values: { text, x },
          chain: [{ x, y: 0, rotate: 0, scale: 1, origin: [0, 0], opacity: 1, visible: true }],
          tracks: [{ id: 's', run: 'on', at: 0, slot: 'rotate', keys: [[0, 0], [10, 90]] }],
        },
      });
    const view = render(<NodeView node={node([moving(1, 'A')])} tree="t" window="w" session="s" activate={() => {}} />);
    const g = group(view.container);
    view.rerender(<NodeView node={node([moving(7, 'A')])} tree="t" window="w" session="s" activate={() => {}} />);
    expect(group(view.container)).toBe(g);
    expect(g.getAttribute('transform')).toContain('translate(7 0)');
    view.rerender(<NodeView node={node([moving(7, 'B')])} tree="t" window="w" session="s" activate={() => {}} />);
    expect(group(view.container)).not.toBe(g);
    expect(group(view.container).textContent).toBe('B');
  });
});

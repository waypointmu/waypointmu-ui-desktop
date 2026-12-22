import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { a11yTree, describe as describeEl, domHtml, domQuery, installConsoleCapture, resetShellLogs, shellLogs, shellState, visibility } from '../src/remote/probe';
import { probe } from '../src/remote/RemoteControl';
import { useSessions } from '@common/state/stores';
import { useWidgets } from '@common/widgets/store';

function page(html: string): void {
  document.body.innerHTML = html;
}

// jsdom has no layout: give elements the boxes the checks read
function box(el: Element, w: number, h: number, x = 0, y = 0): void {
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
}

describe('dom probes', () => {
  beforeEach(() => page(''));
  afterEach(() => page(''));

  it('queries by selector with geometry, roles, names and why something is not drawn', () => {
    page(`<div id="shell"><aside data-region="right" aria-label="Right dock" class="dock right"><button aria-pressed="true">Chat</button></aside>
      <aside data-region="left" style="display:none"><p>hidden</p></aside><div data-region="bottom"></div></div>`);
    const right = document.querySelector('[data-region=right]')!;
    box(right, 300, 600, 700, 0);
    box(document.querySelector('[data-region=bottom]')!, 0, 0);
    const r = domQuery('[data-region]');
    expect(r.total).toBe(3);
    const by = Object.fromEntries(r.elements.map((e) => [e.data!.region, e]));
    expect(by.right).toMatchObject({ visible: true, role: 'complementary', name: 'Right dock', box: { x: 700, w: 300, h: 600 } });
    expect(by.right.classes).toContain('dock');
    expect(by.left.visible).toBe(false);
    expect(by.left.why).toBe('display: none');
    expect(by.bottom).toMatchObject({ visible: false, why: 'zero size 0x0' });
    expect(domQuery('[data-region]', 30, true).shown).toBe(1);
    expect(domQuery('[data-region]', 1).shown).toBe(1);
  });

  it('says which ancestor hid an element', () => {
    page('<div style="visibility:hidden"><span id="x">t</span></div>');
    const v = visibility(document.getElementById('x')!);
    expect(v.visible).toBe(false);
    expect(v.why).toContain('visibility: hidden');
  });

  it('builds a compact accessibility tree and skips hidden parts', () => {
    page(`<nav aria-label="Main"><button aria-expanded="false">Menu</button></nav><main><h1>Title</h1>
      <div aria-hidden="true"><button>no</button></div><ul><li>one</li></ul><input type="checkbox" aria-label="Dock" checked></main>`);
    const t = a11yTree('body');
    const flat = JSON.stringify(t.tree);
    expect(flat).toContain('"role":"navigation","name":"Main"');
    expect(flat).toContain('"role":"button","name":"Menu","state":{"expanded":false}');
    expect(flat).toContain('"role":"heading","name":"Title"');
    expect(flat).toContain('"role":"checkbox","name":"Dock","state":{"checked":true}');
    expect(flat).not.toContain('"no"');
    expect(a11yTree('#nothing').nodes).toBe(0);
    expect(a11yTree('body', 8, 2).truncated).toBe(true);
  });

  it('returns html without scripts, styles or input values', () => {
    page('<div id="f"><script>secret()</script><style>.a{}</style><input type="password" value="hunter22"><input value="alice"><textarea>my text</textarea><b>ok</b></div>');
    const r = domHtml('#f');
    expect(r.html).toContain('<b>ok</b>');
    expect(r.html).not.toMatch(/hunter22|alice|my text|secret\(\)/);
    expect(domHtml('#f', 20)).toMatchObject({ truncated: true });
    expect(domHtml('#nope').matches).toBe(0);
  });

  it('never describes an input by its value', () => {
    page('<input id="p" type="password" value="hunter22" aria-label="Password">');
    const info = describeEl(document.getElementById('p')!);
    expect(JSON.stringify(info)).not.toContain('hunter22');
    expect(info.name).toBe('Password');
  });

  it('answers a bad selector with an error, not a hang', () => {
    expect(probe('dom.query', { selector: '[[' })).toMatchObject({ error: expect.any(String) });
    expect(probe('nothing', {})).toMatchObject({ error: 'unknown probe nothing' });
  });
});

describe('the shell view and console', () => {
  it('reports each world with the arrangement it holds and a hash, and what is drawn', () => {
    useSessions.setState({ order: ['trek'], fg: 'trek' });
    useWidgets.setState({ by: { trek: { root: { id: 'r', kind: 'split' } } as never } });
    page('<aside data-region="right" aria-label="Right"></aside>');
    box(document.querySelector('aside')!, 0, 0);
    const s = shellState() as { worlds: Record<string, { arrangement: { hash: string; value: unknown } }>; domLayout: { why?: string }[]; viewport: { w: number } };
    expect(s.worlds.trek.arrangement.hash).toMatch(/^[0-9a-f]+$/);
    expect(JSON.stringify(s.worlds.trek.arrangement.value)).toContain('split');
    expect(s.domLayout[0].why).toContain('zero size');
    expect(s.viewport.w).toBeGreaterThan(0);
    // the same value hashes the same
    expect((shellState() as typeof s).worlds.trek.arrangement.hash).toBe(s.worlds.trek.arrangement.hash);
  });

  it('keeps errors, warnings and unhandled rejections in a ring', async () => {
    resetShellLogs();
    installConsoleCapture();
    console.error('React failed', new Error('boom'));
    console.warn('careful');
    window.dispatchEvent(new ErrorEvent('error', { message: 'uncaught thing', error: new Error('uncaught thing') }));
    const rej = new Event('unhandledrejection') as Event & { reason?: unknown };
    rej.reason = new Error('rejected');
    window.dispatchEvent(rej);
    const all = shellLogs();
    expect(all.map((e) => e.kind)).toEqual(['console.error', 'console.warn', 'uncaught', 'unhandledrejection']);
    expect(all[0].text).toContain('boom');
    expect(all[3].text).toContain('rejected');
    expect(shellLogs(all[1].seq).map((e) => e.kind)).toEqual(['uncaught', 'unhandledrejection']);
    expect(shellLogs(0, 100, 'warn')).toHaveLength(1);
    expect(shellLogs(0, 2)).toHaveLength(2);
  });
});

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

describe('acting on the shell', () => {
  it('clicks by selector or by accessible name, and says why it could not', async () => {
    const { actClick, actType, actKey, findTarget } = await import('../src/remote/probe');
    page('<button id="a" aria-label="Widgets">W</button><button id="b" disabled>Off</button><div style="display:none"><button id="c">Hidden</button></div>');
    let n = 0;
    document.getElementById('a')!.addEventListener('click', () => n++);
    const dock = (el: Element): void => box(el, 10, 10);
    document.querySelectorAll('button').forEach(dock);
    expect(actClick({ name: 'widgets' })).toMatchObject({ ok: true, target: { id: 'a' } });
    expect(actClick({ selector: '#a' }).ok).toBe(true);
    expect(n).toBe(2);
    expect(actClick({ selector: '#b' })).toMatchObject({ ok: false, error: 'the control is disabled' });
    expect(actClick({ selector: '#c' }).error).toContain('not drawn');
    expect(actClick({ name: 'nothing here' }).error).toContain('no visible control is named');
    expect(findTarget({ name: 'Hidden' })).toBeNull();
  });

  it('types into a field through the events the page listens to, never into a password', async () => {
    const { actType } = await import('../src/remote/probe');
    page('<input id="t" aria-label="Command"><textarea id="x"></textarea><input id="p" type="password" aria-label="Secret"><p id="para">hi</p>');
    document.querySelectorAll('input, textarea, p').forEach((e) => box(e, 10, 10));
    const seen: string[] = [];
    const t = document.getElementById('t') as HTMLInputElement;
    t.addEventListener('input', () => seen.push(`input:${t.value}`));
    t.addEventListener('keydown', (e) => seen.push(`key:${e.key}`));
    expect(actType({ name: 'command' }, 'look', true, true)).toMatchObject({ ok: true, detail: 'typed 4 characters' });
    expect(t.value).toBe('look');
    expect(seen).toEqual(['input:look', 'key:Enter']);
    actType({ selector: '#t' }, ' north', false);
    expect(t.value).toBe('look north');
    expect(actType({ selector: '#x' }, 'multi').ok).toBe(true);
    const p = actType({ selector: '#p' }, 'hunter22');
    expect(p.ok).toBe(false);
    expect((document.getElementById('p') as HTMLInputElement).value).toBe('');
    expect(JSON.stringify(p)).not.toContain('hunter22');
    expect(actType({ selector: '#para' }, 'x').error).toContain('takes no text');
  });

  it('sends keys with modifiers to the focused element and reports whether the page handled them', async () => {
    const { actKey, parseChord } = await import('../src/remote/probe');
    expect(parseChord('Ctrl+Shift+K')).toEqual({ key: 'K', ctrl: true, shift: true, alt: false, meta: false });
    expect(parseChord('Cmd+Space')).toMatchObject({ key: ' ', meta: true });
    page('<input id="i">');
    const i = document.getElementById('i') as HTMLInputElement;
    i.focus();
    const got: string[] = [];
    i.addEventListener('keydown', (e) => {
      got.push(`${e.ctrlKey ? 'ctrl+' : ''}${e.key}`);
      if (e.key === 'k') e.preventDefault();
    });
    expect(actKey({ chord: 'Ctrl+k' })).toMatchObject({ ok: true, detail: 'the page handled keydown' });
    expect(actKey({ chord: 'Enter' }).detail).toBe('no handler stopped it');
    expect(got).toEqual(['ctrl+k', 'Enter']);
    expect(actKey({ chord: '' }).ok).toBe(false);
  });
});

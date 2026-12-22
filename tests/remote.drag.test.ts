import { afterEach, describe, expect, it } from 'vitest';
import { actDrag, actFocus, actHover, actScroll, resolveWhere } from '../src/remote/probe';
import { dropZones, findZone, registerZones, zonesFor } from '../src/remote/zones';
import { defaultArrangement, solve } from '@common/widgets/tree';

function box(el: Element, w: number, h: number, x = 0, y = 0): void {
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('drag as a hand makes it', () => {
  it('runs a drag that follows the pointer on the window, as the widget space does', async () => {
    document.body.innerHTML = '<header id="title" data-testid="panel-title" data-panel="chat">Chat</header>';
    const title = document.getElementById('title')!;
    box(title, 200, 30, 100, 100);
    const log: string[] = [];
    title.addEventListener('pointerdown', (e) => {
      log.push(`down ${(e as PointerEvent).clientX},${(e as PointerEvent).clientY}`);
      const move = (m: Event): void => void log.push(`move ${(m as PointerEvent).clientX},${(m as PointerEvent).clientY}`);
      const up = (u: Event): void => {
        log.push(`up ${(u as PointerEvent).clientX},${(u as PointerEvent).clientY} alt=${(u as PointerEvent).altKey}`);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
    const r = await actDrag({ from: { selector: '[data-panel=chat]' }, to: { x: 500, y: 300 }, steps: 4, delayMs: 0, alt: true });
    expect(r.ok).toBe(true);
    expect(log[0]).toBe('down 200,115');
    expect(log.filter((l) => l.startsWith('move'))).toHaveLength(4);
    expect(log[4]).toBe('move 500,300');
    expect(log[5]).toBe('up 500,300 alt=true');
  });

  it('can hold the drag, show where it is, and finish or cancel it', async () => {
    document.body.innerHTML = '<div id="g"></div>';
    const g = document.getElementById('g')!;
    box(g, 20, 20, 10, 10);
    const seen: string[] = [];
    g.addEventListener('pointerdown', () => {
      const up = (): void => void seen.push('up');
      const key = (e: Event): void => void seen.push(`key ${(e as KeyboardEvent).key}`);
      window.addEventListener('pointerup', up, { once: true });
      window.addEventListener('keydown', key, { once: true });
    });
    expect((await actDrag({ from: { selector: '#g' }, to: { x: 100, y: 100 }, steps: 2, delayMs: 0, phase: 'start' })).detail).toContain('held');
    expect(seen).toEqual([]);
    expect((await actDrag({ from: {}, to: { x: 150, y: 150 }, steps: 2, delayMs: 0, phase: 'end' })).ok).toBe(true);
    expect(seen).toEqual(['up']);
    expect((await actDrag({ from: {}, to: {}, phase: 'end' })).error).toContain('no drag is held');
    await actDrag({ from: { selector: '#g' }, to: { x: 100, y: 100 }, steps: 1, delayMs: 0, phase: 'start' });
    expect((await actDrag({ from: {}, to: {}, phase: 'cancel' })).detail).toContain('Escape');
    expect(seen[0]).toBe('up');
    expect(seen.slice(1)).toContain('key Escape');
  });

  it('uses HTML5 drag events when the source is draggable', async () => {
    document.body.innerHTML = '<span id="tab" draggable="true">Map</span><div id="zone"></div>';
    box(document.getElementById('tab')!, 40, 20, 0, 0);
    box(document.getElementById('zone')!, 100, 100, 200, 200);
    const log: string[] = [];
    for (const t of ['dragstart', 'dragover', 'drop', 'dragend']) document.addEventListener(t, (e) => log.push(`${t}${(e as unknown as { dataTransfer?: DataTransfer }).dataTransfer ? '+dt' : ''}`), true);
    const r = await actDrag({ from: { selector: '#tab' }, to: { selector: '#zone' }, steps: 2, delayMs: 0 });
    expect(r.ok).toBe(true);
    expect(log[0]).toBe('dragstart+dt');
    expect(log.at(-2)).toBe('drop+dt');
    expect(log.at(-1)).toBe('dragend+dt');
  });

  it('says what is wrong with a source or a zone', async () => {
    expect((await actDrag({ from: { selector: '#none' }, to: { x: 1, y: 1 } })).error).toContain('from: nothing matches');
    document.body.innerHTML = '<div id="g"></div>';
    box(document.getElementById('g')!, 5, 5);
    expect((await actDrag({ from: { selector: '#g' }, to: { zone: 'region:nope:tab' } })).error).toContain('no drop zone');
    document.body.innerHTML = '<div id="h" style="display:none"></div>';
    expect((await actDrag({ from: { selector: '#h' }, to: { x: 1, y: 1 } })).error).toContain('not drawn');
  });

  it('hovers, scrolls and focuses', () => {
    document.body.innerHTML = '<div id="s" style="overflow:auto"><i></i></div><button id="b">B</button><span id="n">n</span>';
    const s = document.getElementById('s')!;
    box(s, 100, 100, 0, 0);
    box(document.getElementById('b')!, 20, 20, 0, 0);
    const seen: string[] = [];
    for (const t of ['pointerover', 'mouseover', 'pointermove', 'wheel']) s.addEventListener(t, (e) => seen.push(e.type));
    expect(actHover({ selector: '#s' }).ok).toBe(true);
    expect(seen).toContain('pointerover');
    expect(seen).toContain('pointermove');
    expect(actScroll({ selector: '#s' }, 0, 40).detail).toContain('scrollTop');
    expect(seen).toContain('wheel');
    expect(actFocus({ selector: '#b' })).toMatchObject({ ok: true, detail: 'focused' });
    expect(document.activeElement?.id).toBe('b');
    expect(actFocus({ selector: '#n' }).ok).toBe(false);
    expect(actHover({ selector: '#none' }).ok).toBe(false);
  });
});

describe('the dock layout zones', () => {
  const arr = defaultArrangement();
  const whole = { x: 0, y: 0, w: 1000, h: 700 };
  const leaves = () => solve(arr.root, whole, () => true, undefined, { h: 60, full: true }).leaves;

  it('lists where a widget dropped at a point would land, in window coordinates', () => {
    const p = zonesFor({ session: 'trek', mode: 'free', locked: false, origin: { x: 10, y: 20 }, space: whole, leaves: leaves(), bars: [{ id: 'bar:full', box: { x: 0, y: 640, w: 1000, h: 60 } }] });
    const ids = p.zones.map((z) => z.id);
    expect(ids.some((i) => i.endsWith(':tab'))).toBe(true);
    expect(ids.some((i) => i.includes(':split-'))).toBe(true);
    expect(ids).toContain('float');
    expect(ids).toContain('bar:full');
    expect(p.zones.find((z) => z.id === 'float')).toMatchObject({ needs: 'alt' });
    const tab = p.zones.find((z) => z.op === 'tab')!;
    expect(tab.point.x).toBeGreaterThanOrEqual(10);
    expect(tab.box!.x).toBeGreaterThanOrEqual(10);
    expect(p.space).toEqual({ x: 10, y: 20, w: 1000, h: 700 });
  });

  it('in snap mode only regions take a drop', () => {
    const p = zonesFor({ session: 'trek', mode: 'snap', locked: false, origin: { x: 0, y: 0 }, space: whole, leaves: leaves(), bars: [] });
    expect(p.zones.some((z) => z.op === 'split')).toBe(false);
    expect(p.zones.some((z) => z.op === 'tab')).toBe(true);
  });

  it('is found by id or label across the registered spaces, and a drag can aim at it', async () => {
    const off = registerZones('trek', () => zonesFor({ session: 'trek', mode: 'free', locked: false, origin: { x: 0, y: 0 }, space: whole, leaves: leaves(), bars: [] }));
    expect(dropZones().map((z) => z.session)).toEqual(['trek']);
    expect(dropZones('other')).toEqual([]);
    const z = dropZones('trek')[0].zones.find((x) => x.op === 'tab')!;
    expect(findZone(z.id)?.point).toEqual(z.point);
    expect(findZone(z.label.toUpperCase())?.id).toBe(z.id);
    expect(resolveWhere({ zone: z.id })).toMatchObject({ at: z.point, note: z.label });
    off();
    expect(dropZones()).toEqual([]);
  });
});

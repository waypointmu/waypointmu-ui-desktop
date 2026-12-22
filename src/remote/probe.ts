// What the remote-control server can ask the web shell: the DOM as a tool for the shell's own
// bugs (dom_query, dom_tree, dom_html), the shell's view of what it was given and what it drew
// (shellState), the front end's console (errors, warnings, unhandled rejections), and boxes for
// element screenshots. Everything here only reads. Input values are never returned for password
// fields, and no value of any input is returned at all: the answers carry names, roles, text,
// geometry and visibility, which is what a layout bug needs.
import { useModel } from '@common/model/store';
import { useSessions, useUi } from '@common/state/stores';
import { useWidgets } from '@common/widgets/store';
import { dropZones, findZone } from './zones';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ElInfo {
  path: string;
  tag: string;
  id?: string;
  classes?: string[];
  role?: string;
  name?: string;
  text?: string;
  data?: Record<string, string>;
  attrs?: Record<string, string>;
  box: Box;
  visible: boolean;
  why?: string;
  children: number;
}

const ATTRS = [
  'type', 'href', 'src', 'alt', 'title', 'placeholder', 'tabindex', 'disabled', 'hidden', 'open', 'draggable', 'for', 'name',
  'aria-expanded', 'aria-pressed', 'aria-selected', 'aria-checked', 'aria-hidden', 'aria-haspopup', 'aria-controls', 'aria-current',
  'aria-disabled', 'aria-orientation', 'aria-live', 'aria-modal',
];

const MAX_TEXT = 200;
const MAX_QUERY = 200;

function clip(s: string, n: number): string {
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** A short selector-like path of an element: tag#id.class > ... (at most 5 levels up). */
export function pathOf(el: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = el; e && e !== document.documentElement && parts.length < 5; e = e.parentElement) {
    let s = e.tagName.toLowerCase();
    if (e.id) s += `#${e.id}`;
    else if (typeof e.className === 'string' && e.className.trim()) s += `.${e.className.trim().split(/\s+/).slice(0, 2).join('.')}`;
    parts.unshift(s);
    if (e.id) break;
  }
  return parts.join(' > ');
}

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
}

/** Whether the element is drawn, and if not why (own and ancestors' styles, zero size, off screen). */
export function visibility(el: Element): { visible: boolean; why?: string } {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const st = getComputedStyle(e);
    const who = e === el ? '' : ` (on ${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''})`;
    if (st.display === 'none') return { visible: false, why: `display: none${who}` };
    if (st.visibility === 'hidden' || st.visibility === 'collapse') return { visible: false, why: `visibility: ${st.visibility}${who}` };
    if (st.opacity === '0') return { visible: false, why: `opacity: 0${who}` };
    if (e.hasAttribute('hidden')) return { visible: false, why: `hidden attribute${who}` };
  }
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return { visible: false, why: `zero size ${Math.round(r.width)}x${Math.round(r.height)}` };
  if (r.right < 0 || r.bottom < 0 || r.left > window.innerWidth || r.top > window.innerHeight) return { visible: false, why: 'outside the window' };
  return { visible: true };
}

const IMPLICIT: Record<string, string> = {
  a: 'link', button: 'button', nav: 'navigation', main: 'main', header: 'banner', footer: 'contentinfo', aside: 'complementary',
  ul: 'list', ol: 'list', li: 'listitem', table: 'table', tr: 'row', td: 'cell', th: 'columnheader', img: 'img', dialog: 'dialog',
  textarea: 'textbox', select: 'combobox', form: 'form', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading',
  h6: 'heading', progress: 'progressbar', summary: 'button', details: 'group', hr: 'separator', section: 'region',
};

export function roleOf(el: Element): string {
  const r = el.getAttribute('role');
  if (r) return r;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input') {
    const t = (el.getAttribute('type') ?? 'text').toLowerCase();
    return { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', range: 'slider', search: 'searchbox', password: 'textbox' }[t] ?? 'textbox';
  }
  if (tag === 'a' && !el.hasAttribute('href')) return '';
  if (tag === 'section' && !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) return '';
  return IMPLICIT[tag] ?? '';
}

/** The accessible name: aria-label, aria-labelledby, label, alt, title, or the text of a control. */
export function nameOf(el: Element): string {
  const al = el.getAttribute('aria-label');
  if (al) return clip(al, 120);
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = by
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    if (t.trim()) return clip(t, 120);
  }
  if (el.id) {
    const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lab?.textContent?.trim()) return clip(lab.textContent, 120);
  }
  const alt = el.getAttribute('alt') ?? el.getAttribute('title');
  if (alt) return clip(alt, 120);
  const role = roleOf(el);
  if (['button', 'link', 'heading', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'listitem', 'cell'].includes(role)) return clip(el.textContent ?? '', 120);
  return '';
}

function dataOf(el: Element): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const a of Array.from(el.attributes)) if (a.name.startsWith('data-')) out[a.name.slice(5)] = clip(a.value, 80);
  return Object.keys(out).length ? out : undefined;
}

function attrsOf(el: Element): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const n of ATTRS) {
    const v = el.getAttribute(n);
    if (v !== null) out[n] = clip(v, 120);
  }
  return Object.keys(out).length ? out : undefined;
}

export function describe(el: Element, withText = true): ElInfo {
  const v = visibility(el);
  const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
  const info: ElInfo = { path: pathOf(el), tag: el.tagName.toLowerCase(), box: boxOf(el), visible: v.visible, children: el.childElementCount };
  if (el.id) info.id = el.id;
  if (cls.length) info.classes = cls.slice(0, 8);
  const role = roleOf(el);
  if (role) info.role = role;
  const name = nameOf(el);
  if (name) info.name = name;
  if (withText && !(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) {
    const t = clip(el.textContent ?? '', MAX_TEXT);
    if (t) info.text = t;
  }
  const d = dataOf(el);
  if (d) info.data = d;
  const a = attrsOf(el);
  if (a) info.attrs = a;
  if (v.why) info.why = v.why;
  return info;
}

/** dom_query: the elements matching a CSS selector, with geometry and visibility. */
export function domQuery(selector: string, limit = 30, visibleOnly = false): { total: number; shown: number; elements: ElInfo[] } {
  const all = Array.from(document.querySelectorAll(selector));
  const out: ElInfo[] = [];
  for (const el of all) {
    const info = describe(el);
    if (visibleOnly && !info.visible) continue;
    out.push(info);
    if (out.length >= Math.min(Math.max(limit, 1), MAX_QUERY)) break;
  }
  return { total: all.length, shown: out.length, elements: out };
}

export interface A11yNode {
  role: string;
  name?: string;
  state?: Record<string, string | boolean>;
  box?: Box;
  children?: A11yNode[];
}

function stateOf(el: Element): Record<string, string | boolean> | undefined {
  const s: Record<string, string | boolean> = {};
  for (const k of ['expanded', 'pressed', 'selected', 'checked', 'current', 'haspopup', 'live', 'modal']) {
    const v = el.getAttribute(`aria-${k}`);
    if (v !== null) s[k] = v === 'true' ? true : v === 'false' ? false : v;
  }
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') s.disabled = true;
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) s.checked = el.checked;
  return Object.keys(s).length ? s : undefined;
}

/** dom_tree: the accessibility tree below a selector (or the page), compact: role, name, state. */
export function a11yTree(selector = 'body', depth = 8, maxNodes = 400): { nodes: number; truncated: boolean; tree: A11yNode[] } {
  const root = document.querySelector(selector);
  if (!root) return { nodes: 0, truncated: false, tree: [] };
  let n = 0;
  let truncated = false;
  const walk = (el: Element, d: number): A11yNode[] => {
    if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden') || getComputedStyle(el).display === 'none') return [];
    if (n >= maxNodes) {
      truncated = true;
      return [];
    }
    const kids = d > 0 ? Array.from(el.children).flatMap((c) => walk(c, d - 1)) : [];
    const role = roleOf(el);
    const name = nameOf(el);
    if (!role && !name) return kids; // plain wrapper: flattened
    n++;
    const node: A11yNode = { role: role || 'generic' };
    if (name) node.name = name;
    const st = stateOf(el);
    if (st) node.state = st;
    if (role === 'region' || role === 'dialog' || role === 'main' || role === 'complementary' || role === 'navigation') node.box = boxOf(el);
    if (kids.length) node.children = kids;
    return [node];
  };
  const tree = walk(root, depth);
  return { nodes: n, truncated, tree };
}

/** dom_html: the outerHTML of the first match, without scripts, styles and input values, size capped. */
export function domHtml(selector: string, maxBytes = 60000): { html: string; truncated: boolean; matches: number } {
  const all = document.querySelectorAll(selector);
  const el = all[0];
  if (!el) return { html: '', truncated: false, matches: 0 };
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('script, style, noscript').forEach((s) => s.replaceWith(document.createComment(`${s.tagName.toLowerCase()} removed`)));
  copy.querySelectorAll('input, textarea').forEach((i) => {
    i.removeAttribute('value');
    if (i instanceof HTMLTextAreaElement) i.textContent = '';
  });
  let html = copy.outerHTML;
  const truncated = html.length > maxBytes;
  if (truncated) html = `${html.slice(0, maxBytes)}…`;
  return { html, truncated, matches: all.length };
}

/** rect: where an element is, for a screenshot of it. */
export function rectOf(selector: string): { found: boolean; box?: Box; dpr: number; innerWidth: number; innerHeight: number } {
  const el = document.querySelector(selector);
  const base = { dpr: window.devicePixelRatio || 1, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
  if (!el) return { found: false, ...base };
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return { found: true, box: boxOf(el), ...base };
}

// ---- the shell's own view ----

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

function plain(v: unknown, maxText = 6000): unknown {
  try {
    const t = JSON.stringify(v);
    if (t === undefined) return null;
    return t.length > maxText ? { truncated: true, bytes: t.length, head: t.slice(0, maxText) } : JSON.parse(t);
  } catch {
    return String(v);
  }
}

function scalars(o: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'function') continue;
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = typeof v === 'string' ? clip(v, 120) : v;
  }
  return out;
}

const LAYOUT_SELECTORS = [
  '[data-region]', '[data-widget]', '[data-zone]', '[data-dock]', '[data-panel]', '[data-window]', '[role="region"]', '[role="complementary"]',
  '[role="toolbar"]', '[role="tablist"]', '[role="dialog"]', '[aria-label="Input bar layout"]', '[aria-label*="idget"]', '[aria-label*="ock"]',
];

/** The shell's view: what stores hold for each world, and what the DOM drew for the layout. */
export function shellState(): Record<string, unknown> {
  const sessions = useSessions.getState();
  const model = useModel.getState();
  const widgets = useWidgets.getState();
  const ui = useUi.getState();
  const worlds: Record<string, unknown> = {};
  for (const id of sessions.order) {
    const arr = widgets.by[id];
    const lay = model.layouts[id];
    const panels = model.panels[id] ?? [];
    worlds[id] = {
      foreground: sessions.fg === id,
      arrangement: { hash: arr ? hash(JSON.stringify(arr)) : null, value: plain(arr) },
      engineLayout: { hash: lay ? hash(JSON.stringify(lay)) : null, value: plain(lay) },
      panels: panels.map((p) => plain(p, 600)),
    };
  }
  const seen = new Set<Element>();
  const dom: ElInfo[] = [];
  for (const sel of LAYOUT_SELECTORS) {
    for (const el of Array.from(document.querySelectorAll(sel))) {
      if (seen.has(el) || dom.length >= 150) continue;
      seen.add(el);
      dom.push(describe(el, false));
    }
  }
  const toggles = Array.from(document.querySelectorAll('button[aria-pressed], button[aria-expanded], [role="switch"], input[type="checkbox"]'))
    .slice(0, 60)
    .map((el) => ({ name: nameOf(el) || pathOf(el), state: stateOf(el) ?? {}, visible: visibility(el).visible }));
  const root = document.documentElement;
  const vars: Record<string, string> = {};
  for (let i = 0; i < root.style.length; i++) {
    const k = root.style.item(i);
    if (k.startsWith('--')) vars[k] = clip(root.style.getPropertyValue(k), 60);
  }
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 },
    theme: { htmlClass: root.className, htmlData: { ...root.dataset }, bodyClass: document.body.className, colorScheme: getComputedStyle(root).colorScheme, vars },
    ui: scalars(ui),
    sessions: { order: sessions.order, fg: sessions.fg },
    worlds,
    domLayout: dom,
    dockZones: dropZones(),
    toggles,
    note: 'arrangement is what the widget space reads for each world; engineLayout is what the engine sent the shell; domLayout is what is drawn (visible and why not)',
  };
}

// ---- the front end's console ----

export interface ShellLog {
  seq: number;
  t: number;
  level: 'error' | 'warn';
  kind: string;
  text: string;
  stack?: string;
}

const ring: ShellLog[] = [];
let seq = 0;
let installed = false;

function push(level: ShellLog['level'], kind: string, text: string, stack?: string): void {
  ring.push({ seq: ++seq, t: Date.now(), level, kind, text: clip(text, 1500), stack: stack ? stack.split('\n').slice(0, 8).join('\n').slice(0, 1500) : undefined });
  if (ring.length > 500) ring.splice(0, ring.length - 500);
}

function fmt(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}`;
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(' ');
}

/** Keeps the web view's errors, warnings and unhandled rejections (500 of them) for the remote console. */
export function installConsoleCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  for (const level of ['error', 'warn'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      push(level, `console.${level}`, fmt(args), args.find((a): a is Error => a instanceof Error)?.stack);
      orig(...args);
    };
  }
  window.addEventListener('error', (e) => push('error', 'uncaught', e.message || String(e.error), e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as unknown;
    push('error', 'unhandledrejection', r instanceof Error ? `${r.name}: ${r.message}` : fmt([r]), r instanceof Error ? r.stack : undefined);
  });
}

/** The captured entries newer than since (a seq), at most limit, oldest first. */
export function shellLogs(since = 0, limit = 100, level = ''): ShellLog[] {
  return ring.filter((e) => e.seq > since && (!level || level === 'all' || e.level === level)).slice(-Math.min(Math.max(limit, 1), 500));
}

/** For tests. */
export function resetShellLogs(): void {
  ring.length = 0;
  seq = 0;
}

// ---- acting on the shell (only while the person at the computer allowed acting) ----

export interface Target {
  selector?: string;
  name?: string;
  role?: string;
}

const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [role="button"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [role="link"], [role="option"], [role="menuitemcheckbox"], [role="menuitemradio"], [tabindex]';

/** The element a call names: the first visible match of a selector, or the interactive element whose accessible name is (or contains) name. */
export function findTarget(t: Target): Element | null {
  if (t.selector) {
    const all = Array.from(document.querySelectorAll(t.selector));
    return all.find((e) => visibility(e).visible) ?? all[0] ?? null;
  }
  if (!t.name) return null;
  const want = t.name.trim().toLowerCase();
  const pool = Array.from(document.querySelectorAll(INTERACTIVE)).filter((e) => visibility(e).visible && (!t.role || roleOf(e) === t.role));
  const names = pool.map((e) => nameOf(e).toLowerCase());
  const exact = names.indexOf(want);
  if (exact >= 0) return pool[exact];
  const part = names.findIndex((n) => n.includes(want));
  return part >= 0 ? pool[part] : null;
}

export interface ActResult {
  ok: boolean;
  error?: string;
  target?: ElInfo;
  detail?: string;
}

function missing(t: Target): ActResult {
  return { ok: false, error: t.selector ? `nothing matches ${t.selector}` : `no visible control is named ${JSON.stringify(t.name ?? '')}${t.role ? ` with role ${t.role}` : ''}` };
}

export function actClick(t: Target): ActResult {
  const el = findTarget(t);
  if (!el) return missing(t);
  const v = visibility(el);
  if (!v.visible) return { ok: false, error: `the element is not drawn (${v.why})`, target: describe(el, false) };
  if (el instanceof HTMLElement && (el as HTMLButtonElement).disabled) return { ok: false, error: 'the control is disabled', target: describe(el, false) };
  const info = describe(el, false);
  if (el instanceof HTMLElement) {
    el.focus?.();
    el.click();
  } else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return { ok: true, target: info };
}

export function actType(t: Target, text: string, clear = true, submit = false): ActResult {
  const el = findTarget(t);
  if (!el) return missing(t);
  if (el instanceof HTMLInputElement && el.type === 'password') {
    return { ok: false, error: 'a password field is never typed into from here', target: describe(el, false) };
  }
  const info = describe(el, false);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.focus();
    const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    const next = (clear ? '' : el.value) + text;
    if (setter) setter.call(el, next);
    else el.value = next;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (el instanceof HTMLElement && el.isContentEditable) {
    el.focus();
    el.textContent = (clear ? '' : (el.textContent ?? '')) + text;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
  } else return { ok: false, error: 'the element takes no text', target: info };
  if (submit) actKey({ key: 'Enter' }, el);
  return { ok: true, target: info, detail: `typed ${text.length} characters` };
}

const KEY_CODES: Record<string, string> = { Enter: 'Enter', Escape: 'Escape', Tab: 'Tab', ' ': 'Space', Backspace: 'Backspace', Delete: 'Delete', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };

/** "Ctrl+Shift+K", "Enter", "Alt+ArrowLeft": the key and its modifiers. */
export function parseChord(chord: string): { key: string; ctrl: boolean; shift: boolean; alt: boolean; meta: boolean } {
  const parts = chord.split('+').map((p) => p.trim()).filter(Boolean);
  const out = { key: parts[parts.length - 1] ?? '', ctrl: false, shift: false, alt: false, meta: false };
  for (const m of parts.slice(0, -1)) {
    const k = m.toLowerCase();
    if (k === 'ctrl' || k === 'control') out.ctrl = true;
    else if (k === 'shift') out.shift = true;
    else if (k === 'alt' || k === 'option') out.alt = true;
    else if (k === 'meta' || k === 'cmd' || k === 'command' || k === 'super') out.meta = true;
  }
  if (/^space$/i.test(out.key)) out.key = ' ';
  return out;
}

/** actKey sends a key (with modifiers) to the focused element, or to a target: keydown, keypress for characters, keyup. */
export function actKey(k: { chord?: string; key?: string } & Target, on?: Element): ActResult {
  const c = parseChord(k.chord ?? k.key ?? '');
  if (!c.key) return { ok: false, error: 'give a key, e.g. Enter or Ctrl+K' };
  const el = on ?? (k.selector || k.name ? findTarget(k) : (document.activeElement ?? document.body));
  if (!el) return missing(k);
  if (el instanceof HTMLElement && el !== document.activeElement) el.focus?.();
  const code = KEY_CODES[c.key] ?? (c.key.length === 1 ? (/[a-z]/i.test(c.key) ? `Key${c.key.toUpperCase()}` : /\d/.test(c.key) ? `Digit${c.key}` : c.key) : c.key);
  const init = { key: c.key, code, ctrlKey: c.ctrl, shiftKey: c.shift, altKey: c.alt, metaKey: c.meta, bubbles: true, cancelable: true };
  const prevented: string[] = [];
  for (const type of ['keydown', ...(c.key.length === 1 && !c.ctrl && !c.meta ? ['keypress'] : []), 'keyup']) {
    if (!el.dispatchEvent(new KeyboardEvent(type, init))) prevented.push(type);
  }
  return { ok: true, target: describe(el, false), detail: prevented.length ? `the page handled ${prevented.join(', ')}` : 'no handler stopped it' };
}

// ---- drag, hover, scroll, focus ----

export interface Point {
  x: number;
  y: number;
}

export interface Where extends Target {
  x?: number;
  y?: number;
  /** a drop zone of the dock layout: see dropZones (e.g. region:right:tab, text:split-left, float, bar:full) */
  zone?: string;
  /** the world whose zones; default: any */
  session?: string;
}

export interface DragArgs {
  from: Where;
  to: Where;
  steps?: number;
  delayMs?: number;
  alt?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  /** all (default): press, move, release. start: press and move, stay down. end: move on from where start left, release. cancel: Escape */
  phase?: 'all' | 'start' | 'end' | 'cancel';
}

let held: { at: Point; source: Element } | null = null;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function centre(el: Element): Point {
  const b = boxOf(el);
  return { x: Math.round(b.x + b.w / 2), y: Math.round(b.y + b.h / 2) };
}

function pointerEvent(type: string, at: Point, o: { alt?: boolean; ctrl?: boolean; shift?: boolean; buttons?: number; related?: Element | null } = {}): Event {
  const init = {
    clientX: at.x, clientY: at.y, screenX: at.x, screenY: at.y, button: 0, buttons: o.buttons ?? 0, bubbles: true, cancelable: true, composed: true,
    altKey: !!o.alt, ctrlKey: !!o.ctrl, shiftKey: !!o.shift, relatedTarget: o.related ?? null,
  };
  if (type.startsWith('pointer') && typeof PointerEvent === 'function') return new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true });
  return new MouseEvent(type, init); // no PointerEvent here (jsdom): a mouse event of the same name carries the same fields
}

function under(at: Point, fallback: Element): Element {
  return document.elementFromPoint?.(at.x, at.y) ?? fallback;
}

/** Resolves a place: an element's middle, a point, or a zone of the dock layout. */
export function resolveWhere(w: Where): { at: Point; el: Element | null; note?: string } | { error: string } {
  if (w.zone) {
    const z = findZone(w.zone, w.session);
    if (!z) return { error: `no drop zone ${JSON.stringify(w.zone)}; drop_zones lists them` };
    return { at: z.point, el: document.elementFromPoint?.(z.point.x, z.point.y) ?? null, note: z.label };
  }
  if (typeof w.x === 'number' && typeof w.y === 'number' && !w.selector && !w.name) return { at: { x: w.x, y: w.y }, el: document.elementFromPoint?.(w.x, w.y) ?? null };
  const el = findTarget(w);
  if (!el) return { error: w.selector ? `nothing matches ${w.selector}` : `no visible control is named ${JSON.stringify(w.name ?? '')}` };
  const c = centre(el);
  return { at: { x: w.x ?? c.x, y: w.y ?? c.y }, el };
}

function dataTransfer(): DataTransfer {
  const store: Record<string, string> = {};
  return {
    dropEffect: 'move', effectAllowed: 'all', files: [] as unknown as FileList, items: [] as unknown as DataTransferItemList,
    get types() { return Object.keys(store); },
    setData: (k: string, v: string) => { store[k] = v; },
    getData: (k: string) => store[k] ?? '',
    clearData: () => { for (const k of Object.keys(store)) delete store[k]; },
    setDragImage: () => undefined,
  } as unknown as DataTransfer;
}

function dragEvent(type: string, at: Point, dt: DataTransfer, o: { alt?: boolean; ctrl?: boolean; shift?: boolean }): Event {
  const e = pointerEvent(type, at, o);
  Object.defineProperty(e, 'dataTransfer', { value: dt });
  return e;
}

/** actDrag: the pointer sequence a hand makes (pointerdown, pointermove steps, pointerup) so the shell's own drag logic runs, or HTML5 drag events when the source is draggable. */
export async function actDrag(a: DragArgs): Promise<ActResult & { moved?: number; over?: string }> {
  const mods = { alt: a.alt, ctrl: a.ctrl, shift: a.shift };
  const phase = a.phase ?? 'all';
  if (phase === 'cancel') {
    if (!held) return { ok: false, error: 'no drag is held' };
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    held = null;
    return { ok: true, detail: 'cancelled with Escape' };
  }
  let start: Point;
  let source: Element;
  if (phase === 'end') {
    if (!held) return { ok: false, error: 'no drag is held: start one with phase start' };
    ({ at: start, source } = held);
  } else {
    const f = resolveWhere(a.from);
    if ('error' in f) return { ok: false, error: `from: ${f.error}` };
    start = f.at;
    source = f.el ?? document.body;
    if (f.el && !visibility(f.el).visible) return { ok: false, error: `the source is not drawn (${visibility(f.el).why})`, target: describe(f.el, false) };
  }
  const t = resolveWhere(a.to);
  if ('error' in t) return { ok: false, error: `to: ${t.error}` };
  const steps = Math.min(Math.max(a.steps ?? 12, 1), 200);
  const delay = Math.min(Math.max(a.delayMs ?? 16, 0), 500);
  const altNeeded = a.to.zone ? findZone(a.to.zone, a.to.session)?.needs === 'alt' : false;
  if (altNeeded) mods.alt = true;
  const html5 = phase !== 'end' && source instanceof HTMLElement && !!source.closest('[draggable="true"]');
  const path = (i: number): Point => ({ x: Math.round(start.x + ((t.at.x - start.x) * i) / steps), y: Math.round(start.y + ((t.at.y - start.y) * i) / steps) });
  let over = '';
  if (html5) {
    const src = source.closest('[draggable="true"]')!;
    const dt = dataTransfer();
    src.dispatchEvent(dragEvent('dragstart', start, dt, mods));
    let last: Element = src;
    for (let i = 1; i <= steps; i++) {
      const p = path(i);
      const el = under(p, last);
      if (el !== last) el.dispatchEvent(dragEvent('dragenter', p, dt, mods));
      el.dispatchEvent(dragEvent('dragover', p, dt, mods));
      last = el;
      if (delay) await sleep(delay);
    }
    last.dispatchEvent(dragEvent('drop', t.at, dt, mods));
    src.dispatchEvent(dragEvent('dragend', t.at, dt, mods));
    over = pathOf(last);
    return { ok: true, moved: steps, over, detail: 'HTML5 drag: dragstart, dragenter and dragover steps, drop, dragend', target: describe(src, false) };
  }
  if (phase !== 'end') {
    source.dispatchEvent(pointerEvent('pointerdown', start, { ...mods, buttons: 1 }));
    source.dispatchEvent(pointerEvent('mousedown', start, { ...mods, buttons: 1 }));
  }
  let last: Element = source;
  for (let i = 1; i <= steps; i++) {
    const p = path(i);
    last = under(p, last);
    last.dispatchEvent(pointerEvent('pointermove', p, { ...mods, buttons: 1 }));
    if (delay) await sleep(delay);
  }
  over = pathOf(last);
  if (phase === 'start') {
    held = { at: t.at, source };
    return { ok: true, moved: steps, over, detail: 'pointer is down and held; drop_zones now shows the zones; finish with phase end (or cancel)' };
  }
  last.dispatchEvent(pointerEvent('pointerup', t.at, { ...mods, buttons: 0 }));
  last.dispatchEvent(pointerEvent('mouseup', t.at, { ...mods, buttons: 0 }));
  held = null;
  return { ok: true, moved: steps, over, detail: t.note ? `released over: ${t.note}` : 'released', target: describe(source, false) };
}

export function actHover(w: Where): ActResult {
  const r = resolveWhere(w);
  if ('error' in r) return { ok: false, error: r.error };
  const el = r.el ?? document.body;
  for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) el.dispatchEvent(pointerEvent(type, r.at));
  return { ok: true, target: describe(el, false), detail: `pointer at ${r.at.x},${r.at.y}` };
}

export function actScroll(t: Target, dx = 0, dy = 0, to?: { top?: number; left?: number }): ActResult {
  const el = t.selector || t.name ? findTarget(t) : (document.scrollingElement ?? document.body);
  if (!el) return missing(t);
  const c = centre(el);
  el.dispatchEvent(Object.assign(new WheelEvent('wheel', { deltaX: dx, deltaY: dy, clientX: c.x, clientY: c.y, bubbles: true, cancelable: true }), {}));
  const before = { top: el.scrollTop, left: el.scrollLeft };
  if (to) {
    if (typeof to.top === 'number') el.scrollTop = to.top;
    if (typeof to.left === 'number') el.scrollLeft = to.left;
  } else {
    el.scrollTop += dy;
    el.scrollLeft += dx;
  }
  return { ok: true, target: describe(el, false), detail: `scrollTop ${before.top} -> ${el.scrollTop}, scrollLeft ${before.left} -> ${el.scrollLeft} (of ${el.scrollHeight} x ${el.scrollWidth})` };
}

export function actFocus(t: Target): ActResult {
  const el = findTarget(t);
  if (!el) return missing(t);
  if (!(el instanceof HTMLElement)) return { ok: false, error: 'the element cannot take focus', target: describe(el, false) };
  el.focus();
  return { ok: document.activeElement === el, target: describe(el, false), detail: document.activeElement === el ? 'focused' : 'focus did not move (not focusable)' };
}

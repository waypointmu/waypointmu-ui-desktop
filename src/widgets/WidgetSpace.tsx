// A world's widget container: the game text and the player's snap regions, with every docked widget
// (a package's window or a GMCP+ widget) in the same frame. Everything is absolutely placed from the
// tree and keyed by what it is, so moving a widget or re-splitting never remounts it or the text.
import { SlotRow } from '@common/slots/SlotRow';
import { WindowItems } from '@common/surfaces/WindowItems';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointer, type ReactNode } from 'react';
import { loadArrangement, useWidgets } from '@common/widgets/store';
import {
  activate as activateTab,
  close,
  defaultArrangement,
  dropAt,
  dropBeside,
  dropInto,
  heldOpen,
  clampInputFloat,
  defaultInputBox,
  INPUT_MODES,
  keepDrawn,
  toggleFill,
  floatAt,
  place,
  regions,
  resizeSplit,
  solve,
  toggleCollapsed,
  undock,
  setLook,
  TEXT,
  type Arrangement,
  type Box,
  type Divider,
  type DropTarget,
  type Region,
} from '@common/widgets/tree';
import { fromScreenView, parseBlock, screenDrop, screenOf, screenPlace, screenView, type ScreenBlock } from '@common/widgets/screenDock';
import { useOfferedWidgets, type OfferedWidget } from '@common/widgets/sources';
import { useModel } from '@common/model/store';
import { RegionEditor } from './RegionEditor';
import { WidgetsOwned } from '@common/widgets/owned';
import { besideScreen } from '@common/widgets/beside';
import { useCrowded } from '@common/widgets/headFit';
import { migrate, toMigrate } from '@common/widgets/migrate';
import { runWidgetCommand } from '@common/widgets/command';
import { followUserWidgets, useUserWidgets } from '@common/widgets/userWidgets';
import { undoRemove, useGplus } from '@common/gplus/store';
import { useUi } from '@common/state/stores';
import { WidgetMenu, widgetMenu, USUAL_TEXT, type Look } from '@common/widgets/WidgetMenu';
import { DockSlot } from '@common/gplus/dockSlot';
import { menuSide, menuStep, type MenuSide } from '@common/widgets/inputMenu';
import '@common/widgets/widgets.css';
import { registerZones, zonesFor, type ZoneProbe } from '../remote/zones';


export const HEAD = 30;

function useSize(el: HTMLElement | null): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    if (!el) return undefined;
    const measure = (): void => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, [el]);
  return size;
}

/** Follows the pointer until it is let go. `end` gets null when Esc cancelled. */
export function track(move: (e: PointerEvent) => void, end: (e: PointerEvent | null) => void): void {
  const done = (e: PointerEvent | null): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    document.body.classList.remove('ws-dragging');
    end(e);
  };
  const up = (e: PointerEvent): void => done(e);
  const cancel = (): void => done(null);
  const key = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    done(null);
  };
  document.body.classList.add('ws-dragging');
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}

const icon = (d: string): ReactNode => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICONS = {
  collapse: icon('M4 6l4 4 4-4'),
  open: icon('M6 4l4 4-4 4'),
  float: icon('M5.5 5.5V3h7.5v7.5h-2.5M3 5.5h7.5V13H3z'),
  popout: icon('M9 3h4v4M13 3L7.5 8.5M11.5 10v3H3V4.5h3'),
  close: icon('M4 4l8 8M12 4l-8 8'),
  more: icon('M3.5 8h.01M8 8h.01M12.5 8h.01'),
};

interface Drag {
  id: string;
  title: string;
  /** pointer, relative to the space */
  x: number;
  y: number;
  /** how far the pointer has gone: what is dragged is drawn that far from its place */
  dx: number;
  dy: number;
}

function DividerHandle({ d, onDown }: { d: Divider; onDown: (e: ReactPointer) => void }) {
  const row = d.dir === 'row';
  const style: CSSProperties = row ? { left: d.box.x - 3, top: d.box.y, width: 7, height: d.box.h } : { left: d.box.x, top: d.box.y - 3, width: d.box.w, height: 7 };
  return <div className={`ws-divider ws-divider-${d.dir}`} data-testid="divider" data-dir={d.dir} style={style} role="separator" aria-orientation={row ? 'vertical' : 'horizontal'} aria-label="Resize" onPointerDown={onDown} />;
}

interface FrameProps {
  box: Box;
  tabs: OfferedWidget[];
  active: OfferedWidget | undefined;
  collapsed: boolean;
  floating: boolean;
  locked: boolean;
  look: Look | undefined;
  onDrag: (w: OfferedWidget, e: ReactPointer) => void;
  onTab: (id: string) => void;
  onFloat: (id: string) => void;
  onClose: (id: string) => void;
  onCollapse: (id: string) => void;
  onMenu: (id: string, x: number, y: number) => void;
  /** double-click on the title bar of a region: fills its column, or goes back */
  onFill: (region: string) => void;
  /** the region this frame draws, when it is one */
  region?: string;
  /** a screen block showing its own face: only the tabs */
  plain?: boolean;
  z: number;
}

/** No title bar: the player's choice, else the package's. A stack keeps its bar, for its tabs. */
const isBare = (look: Look | undefined, tabs: OfferedWidget[], w: OfferedWidget | undefined): boolean => look?.bare ?? (tabs.length === 1 && !!w?.bare);

/** The frame of one region or float: its title bar, and the border round the body. */
function Frame({ box, tabs, active, collapsed, floating, locked: layoutLocked, look, onDrag, onTab, onFloat, onClose, onCollapse, onMenu, onFill, region, plain, z }: FrameProps) {
  const w = active;
  // the x of one of the player's own widgets turns it off in this world: say so
  const byWorld = useUserWidgets((u) => u.by);
  const turnsOff = !!w && Object.values(byWorld).some((u) => u.widgets.some((x) => (x.name || x.id).toLowerCase() === w.title.toLowerCase()));
  const locked = layoutLocked || !!look?.locked;
  const bare = isBare(look, tabs, w);
  const [bar, crowdedBar] = useCrowded();
  const tool = (label: string, ic: ReactNode, run: () => void, spare?: boolean): ReactNode => (
    <button type="button" className={spare ? 'ws-spare' : undefined} aria-label={label} title={label} onClick={run}>
      {ic}
    </button>
  );
  return (
    <div
      className={`ws-frame${floating ? ' ws-floating' : ''}${w ? '' : ' ws-empty'}${locked ? ' ws-locked' : ''}${bare ? ' ws-bare' : ''}`}
      data-testid="frame"
      data-region={region}
      data-panel={w?.id}
      data-floating={floating ? 'true' : undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: z, opacity: floating ? look?.opacity : undefined }}
    >
      {w && (
        <header
          ref={bar}
          className={crowdedBar ? 'ws-title ws-crowded' : 'ws-title'}
          data-testid="panel-title"
          data-panel={w.id}
          style={{ height: HEAD }}
          onContextMenu={(e) => {
            e.preventDefault();
            onMenu(w.id, e.clientX, e.clientY);
          }}
          onDoubleClick={(e) => {
            if (region && !locked && !(e.target as Element).closest('button:not(.ws-tab)')) onFill(region);
          }}
          onPointerDown={(e) => !locked && !(e.target as Element).closest('button:not(.ws-tab)') && onDrag(w, e)}>
          {tabs.length > 1 ? (
            <div className="ws-tabs" role="tablist">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  className="ws-tab"
                  aria-selected={t.id === w.id}
                  data-widget-tab={t.id}
                  data-panel={t.id}
                  data-testid="panel-tab"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onTab(t.id);
                    if (!locked) onDrag(t, e);
                  }}
                  onClick={() => onTab(t.id)}
                >
                  {t.icon}
                  {t.title}
                  {t.mark}
                </button>
              ))}
            </div>
          ) : (
            <span className="ws-name">
              {w.icon}
              {w.title}
              {w.mark}
            </span>
          )}
          {!plain && <span className="ws-tools">
            {tool(collapsed ? `Open ${w.title}` : `Collapse ${w.title}`, collapsed ? ICONS.open : ICONS.collapse, () => onCollapse(w.id), true)}
            {!locked && !floating && tool(`Float ${w.title}`, ICONS.float, () => onFloat(w.id), true)}
            {!locked && w.popOut && tool(`Pop out ${w.title}`, ICONS.popout, w.popOut, true)}
            <button
              type="button"
              aria-label={`${w.title} options`}
              title={`${w.title} options`}
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onMenu(w.id, r.right - 210, r.bottom + 4);
              }}
            >
              {ICONS.more}
            </button>
            {!locked && tool(turnsOff ? `Turn off ${w.title} in this world` : `Close ${w.title}`, ICONS.close, () => onClose(w.id))}
          </span>}
        </header>
      )}
    </div>
  );
}

const BLOCK_TAB = 'screen:';

type Block = ScreenBlock & { box: Box };

const blockAt = (blocks: readonly Block[], x: number, y: number): Block | undefined => blocks.find((b) => x >= b.box.x && x < b.box.x + b.box.w && y >= b.box.y && y < b.box.y + b.box.h);

/** The screen's marked blocks as they are drawn, relative to the space. The game text is never one. */
function useScreenBlocks(el: HTMLElement | null): Block[] {
  const [blocks, setBlocks] = useState<Block[]>([]);
  useLayoutEffect(() => {
    if (!el) {
      setBlocks([]);
      return undefined;
    }
    let was = '';
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      const o = el.getBoundingClientRect();
      const next = [...el.querySelectorAll<HTMLElement>('[data-wpmu-region]')]
        .filter((n) => !n.querySelector('[data-gp-textport]'))
        .map((n) => {
          const r = n.getBoundingClientRect();
          return { ...parseBlock(n.dataset.wpmuRegion ?? ''), box: { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height } };
        })
        .filter((b) => b.name && b.box.w > 0 && b.box.h > 0);
      const text = JSON.stringify(next);
      if (text === was) return;
      was = text;
      setBlocks(next);
    };
    const later = (): void => void (frame ||= requestAnimationFrame(measure));
    measure();
    const changed = new MutationObserver(later);
    changed.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'data-wpmu-region'] });
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    resized?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      changed.disconnect();
      resized?.disconnect();
    };
  }, [el]);
  return blocks;
}

/** `onlyBeside`: the game's screen is the whole console, and only the widgets the player keeps beside
 * it are placed. */
export function WidgetSpace({ session, main, floatsOnly = false, onlyBeside = false }: { session: string; main: ReactNode; floatsOnly?: boolean; onlyBeside?: boolean }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useSize(el);
  const every = useOfferedWidgets(session);
  const immersive = useGplus((s) => s.by[session]?.model.presentation === 'immersive');
  const beside = besideScreen(useUserWidgets((u) => u.by[session]?.widgets));
  const modeOf = (w: OfferedWidget): 'dock' | 'float' | undefined => beside.get(w.id) ?? (w.pkg ? beside.get(w.pkg) : undefined);
  // one kept floating beside the game's screen floats over it while that screen shows
  const shown = (onlyBeside ? every.filter((w) => modeOf(w)) : every).map((w) =>
    immersive && modeOf(w) === 'float' ? { ...w, floatOnly: true, float: w.float ?? { x: 0.68, y: 0.06, w: 0.3, h: 0.4 } } : w,
  );
  // over a screen that is the whole console (floatsOnly) the screen's marked blocks are the only
  // places to dock, and what the player does there is kept per screen (screenDock.ts)
  const whole_screen = useGplus((s) => (floatsOnly ? s.by[session]?.model.screens?.find((sc) => JSON.stringify(sc.nodes?.[0]?.props ?? {}).includes('-wpmu-console:whole')) : undefined));
  const screenKey = floatsOnly ? `${whole_screen?.package ?? ''}/${whole_screen?.id ?? ''}` : '';
  const blocks = useScreenBlocks(floatsOnly ? el : null);
  const stored = useWidgets((s) => s.by[session]);
  const edit = useWidgets((s) => (s.edit?.session === session ? s.edit : null));
  const [drag, setDrag] = useState<Drag | null>(null);
  // the input bar is moved (not made again) into this slot, and takes the height it asks for
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [inputH, setInputH] = useState(0);
  useLayoutEffect(() => {
    if (!slot) return undefined;
    // the bar's whole box: the action bar rows (wpmu.ui.bar, slots input.above and input.below) count
    const box = slot.parentElement ?? slot;
    const measure = (): void => setInputH(box.offsetHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);
    o.observe(box);
    return () => o.disconnect();
  }, [slot]);
  const [wmenu, setWmenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const closeWmenu = useCallback(() => setWmenu(null), []);
  const [barDrag, setBarDrag] = useState<'text' | 'full' | null>(null);
  const [barMenu, setBarMenu] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);
  const barMenuRef = useRef<HTMLDivElement | null>(null);
  const gripRef = useRef<HTMLSpanElement | null>(null);
  const [menuUp, setMenuUp] = useState<MenuSide>('up');
  const closeBarMenu = (): void => {
    setBarMenu(false);
    // keyboard users land back on the icon they opened it from
    if (gripRef.current && barMenuRef.current?.contains(document.activeElement)) gripRef.current.focus();
  };
  // size to its content: pick the side with room (up from the bottom-left icon, down from the floating strip) and focus the current mode
  useLayoutEffect(() => {
    const m = barMenuRef.current;
    const bar = barRef.current;
    if (!barMenu || !m || !bar) return;
    const r = bar.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    setMenuUp(vh > 0 ? menuSide(r, m.offsetHeight, vh, a.input === 'float' ? 'down' : 'up') : a.input === 'float' ? 'down' : 'up');
    const items = [...m.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    (items.find((i) => i.getAttribute('aria-checked') === 'true' && !(i as HTMLButtonElement).disabled) ?? items.find((i) => !(i as HTMLButtonElement).disabled))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barMenu]);
  const menuKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    if (e.key === 'Tab') {
      closeBarMenu();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    const k = menuStep(e.key, cur, items.map((i) => !i.disabled));
    if (k >= 0) items[k]?.focus();
  };
  useEffect(() => {
    if (!barMenu) return undefined;
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!t.closest?.('.ws-input-menu, .ws-input-grip, .ws-input-title button')) setBarMenu(false);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeBarMenu();
      }
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [barMenu]);

  // read the world's arrangement, and again when its layout profile may have changed under us
  const layout = useModel((s) => s.layouts[session]);
  useEffect(() => loadArrangement(session), [session, layout]);
  useEffect(
    () => () => {
      useWidgets.setState({ edit: null, menu: false });
    },
    [session],
  );

  // where the player had a game's widgets before there was one container, taken over once
  const gameWidgets = useGplus((s) => s.by[session]?.model.widgets);
  useEffect(() => {
    if (!stored || !size.w || !size.h || !gameWidgets || !toMigrate(stored, gameWidgets)) return;
    useWidgets.getState().change(session, (x) => migrate(x, gameWidgets, size));
  }, [session, stored, gameWidgets, size]);

  // the window manager's room is the game text, not this space: a float that says its size in pixels is that
  // size here, not that share of the text
  const offered = !size.w ? shown : shown.map((w) => {
    if (!w.float || !w.px) return w;
    const fw = Math.min(1, (w.px.w + 2) / size.w);
    const fh = Math.min(1, (w.px.h + (w.bare ? 2 : HEAD + 2)) / size.h);
    return { ...w, float: { x: (1 - fw) / 2, y: (1 - fh) / 2, w: fw, h: fh } };
  });
  const ids = offered.map((w) => w.id).join('\n');
  const placedOnScreen = floatsOnly ? screenPlace(screenOf(stored ?? defaultArrangement(), screenKey), offered, blocks, whole_screen?.package ?? '') : null;
  const a = useMemo(() => {
    let x = stored ?? defaultArrangement();
    if (placedOnScreen) return screenView(x, screenKey, placedOnScreen.floats);
    // a window a script floats starts floating; once it has a place, the player's wins
    for (const w of offered) {
      const float = w.float;
      if (!float || x.floats[w.id] || x.closed.includes(w.id) || regions(x.root).some((r) => r.tabs.includes(w.id))) continue;
      x = floatAt(x, w.id, float);
    }
    x = place(x, ids ? ids.split('\n') : []);
    return undock(x, Object.fromEntries(offered.filter((w) => w.floatOnly && w.float).map((w) => [w.id, w.float!])));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- offered is new on every change of a panel's content; its ids say when to place
  }, [stored, ids, screenKey, JSON.stringify(placedOnScreen?.floats), offered.map((w) => !!w.floatOnly).join()]);
  const floatOnly = (id: string): boolean => !!offered.find((w) => w.id === id)?.floatOnly;
  /** keeps a changed arrangement: on a screen, as that screen's */
  const commit = (next: Arrangement, keep = true): void => useWidgets.getState().change(session, (base) => (floatsOnly ? fromScreenView(base, next, screenKey) : next), keep);
  const byId = useMemo(() => new Map(offered.map((w) => [w.id, w])), [offered]);
  const change = (f: (x: Arrangement) => Arrangement, keep = true): void => commit(f(a), keep);

  // /widget, typed or from a script
  const engine = useUi((s) => s.engine);
  const commandRef = useRef<(args: string) => void>(() => undefined);
  commandRef.current = (args) => {
    const r = runWidgetCommand(a, offered, args, { w: size.w || 1000, h: size.h || 700 });
    if (r.undo) {
      const gp = useGplus.getState();
      if (gp.removed[session]) void undoRemove(session);
      else if (!useWidgets.getState().undo(session)) useUi.getState().toast('warn', '/widget: nothing to put back');
      return;
    }
    if (r.next) commit(r.next);
    if (r.say) useUi.getState().toast(r.refused ? 'warn' : 'info', r.say);
  };
  useEffect(() => engine?.on?.('widget-command', (p) => commandRef.current(p.args)), [engine]);
  // a window of one of the player's widgets starts in the region its definition names
  const mine = useUserWidgets((s) => s.by[session]);
  useEffect(() => {
    if (!mine || !size.w || !stored || floatsOnly) return;
    for (const u of mine.widgets) {
      if (!u.region) continue;
      for (const win of u.windows ?? []) {
        const id = `win:${win}`;
        const w = offered.find((x) => x.id === id);
        if (!w) continue;
        const was = useWidgets.getState().by[session] ?? defaultArrangement();
        if (regions(was.root).some((r) => r.tabs.includes(id)) || was.floats[id] || was.closed.includes(id)) continue;
        const next = runWidgetCommand(place(was, offered.filter((x) => x.id !== id).map((x) => x.id)), offered, `move "${w.title}" ${u.region}`, size).next;
        if (next) useWidgets.getState().change(session, () => next);
      }
    }
  }, [mine, offered, session, size, stored]);
  useEffect(() => followUserWidgets(session), [session, engine, offered.length]);
  // a saved layout was loaded (Recent, Load Layout, a world's Use Layout)
  useEffect(
    () =>
      engine?.on?.('widget-layout', (p) => {
        if (p.session === session) loadArrangement(session);
      }),
    [engine, session],
  );

  const tabsOf = (r: Region): OfferedWidget[] => r.tabs.filter((t) => !a.closed.includes(t)).map((t) => byId.get(t)).filter((w): w is OfferedWidget => !!w);
  const activeOf = (r: Region, tabs: OfferedWidget[]): OfferedWidget | undefined => tabs.find((w) => w.id === r.active) ?? tabs[0];

  const all = !!drag || !!edit || !!barDrag;
  const root = edit?.root ?? a.root;
  const whole: Box = { x: 0, y: 0, w: size.w, h: size.h };
  const held = heldOpen({ ...a, root }, (r) => tabsOf(r).length > 0);
  const solved = solve(
    root,
    whole,
    (r) => all || tabsOf(r).length > 0 || held.has(r.id),
    (r) => {
      if (all) return undefined;
      const w = activeOf(r, tabsOf(r));
      return w && a.collapsed.includes(w.id) ? HEAD + 2 : undefined;
    },
    { h: a.input === 'float' ? 0 : inputH, full: a.input !== 'text' },
    a.fill,
  );
  const text = solved.leaves.find((p) => p.leaf.kind === 'text')?.box ?? whole;
  const floats = Object.entries(a.floats)
    // kept above the input bar, whatever was saved
    .map(([id, f]) => {
      const room = Math.max(HEAD, size.h - (a.input === 'float' ? 0 : inputH));
      const h = Math.min(f.h * size.h, room);
      return { w: byId.get(id), box: { x: f.x * size.w, y: Math.min(f.y * size.h, room - h), w: f.w * size.w, h } };
    })
    .filter((f): f is { w: OfferedWidget; box: Box } => !!f.w && !a.closed.includes(f.w.id));

  // what the remote-control server asks of the layout: where a drag may land (see remote/zones.ts)
  const zonesRef = useRef<() => ZoneProbe | null>(() => null);
  zonesRef.current = () => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cur = aRef.current;
    const every = solve(cur.root, whole, () => true, undefined, { h: cur.input === 'float' ? 0 : inputH, full: cur.input !== 'text' }, cur.fill);
    const bars = (['text', 'full'] as const).map((k) => ({ id: `bar:${k}`, box: solve(cur.root, whole, () => true, undefined, { h: Math.max(inputH, 60), full: k === 'full' }).input }));
    return zonesFor({ session, mode: cur.mode, locked: cur.locked, origin: { x: r.left, y: r.top }, space: { x: 0, y: 0, w: r.width, h: r.height }, leaves: every.leaves, bars });
  };
  useEffect(() => registerZones(session, () => zonesRef.current()), [session]);

  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const solvedRef = useRef(solved);
  solvedRef.current = solved;
  const aRef = useRef(a);
  aRef.current = a;

  const startDrag = (w: OfferedWidget, e: ReactPointer): void => {
    if (e.button !== 0 || !el || edit || w.id.startsWith(BLOCK_TAB) || aRef.current.look?.[w.id]?.locked) return;
    const r = el.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    const wasFloat = aRef.current.floats[w.id];
    const grab = wasFloat ? { x: e.clientX - r.left - wasFloat.x * r.width, y: e.clientY - r.top - wasFloat.y * r.height } : { x: 60, y: 14 };
    let moved = false;
    track(
      (m) => {
        moved ||= Math.abs(m.clientX - from.x) + Math.abs(m.clientY - from.y) > 5;
        if (moved) setDrag({ id: w.id, title: w.title, x: m.clientX - r.left, y: m.clientY - r.top, dx: m.clientX - from.x, dy: m.clientY - from.y });
      },
      (u) => {
        setDrag(null);
        if (!u || !moved) return;
        const x = u.clientX - r.left;
        const y = u.clientY - r.top;
        if (x < 0 || y < 0 || x > r.width || y > r.height) return;
        const cur = aRef.current;
        // Alt or Ctrl held as it is let go: it floats there, whatever is under it
        const t: DropTarget = u.altKey || u.ctrlKey || floatOnly(w.id) || floatsOnly ? { op: 'float' } : dropAt(solvedRef.current.leaves, cur.mode, x, y);
        const f = cur.floats[w.id];
        const next =
          t.op === 'tab'
            ? dropInto(cur, w.id, t.region)
            : t.op === 'split'
              ? dropBeside(cur, w.id, t.target, t.edge)
              : floatAt(cur, w.id, {
                  x: (x - grab.x) / r.width,
                  y: (y - grab.y) / r.height,
                  w: f?.w ?? Math.min(0.6, 340 / r.width),
                  h: f?.h ?? Math.min(0.7, 300 / r.height),
                });
        if (!floatsOnly) return commit(keepDrawn({ ...next, collapsed: next.collapsed }));
        const block = u.altKey || u.ctrlKey || floatOnly(w.id) ? undefined : blockAt(blocksRef.current, x, y);
        const s = screenOf(cur, screenKey);
        const dropped = screenDrop(s, w.id, block ? { block: block.name } : { float: next.floats[w.id]! });
        commit({ ...cur, floats: dropped.floats, closed: dropped.closed, screens: { ...cur.screens, [screenKey]: dropped } });
      },
    );
  };

  const startDivider = (d: Divider) => (e: ReactPointer): void => {
    if (e.button !== 0 || (a.locked && !edit)) return;
    e.preventDefault();
    e.stopPropagation();
    const start = edit ? edit.root : a.root;
    const from = d.dir === 'row' ? e.clientX : e.clientY;
    const at = (m: PointerEvent): number => ((d.dir === 'row' ? m.clientX : m.clientY) - from) / Math.max(1, d.per);
    const apply = (next: Arrangement['root'], keep: boolean): void => {
      if (edit) useWidgets.getState().draft(() => next);
      else change((x) => ({ ...x, root: next }), keep);
    };
    let last = start;
    track(
      (m) => {
        last = resizeSplit(start, d.path, d.i, d.j, at(m));
        apply(last, false);
      },
      (u) => apply(u ? last : start, true),
    );
  };

  const startSize = (w: OfferedWidget) => (e: ReactPointer): void => {
    if (e.button !== 0 || a.locked) return;
    e.preventDefault();
    e.stopPropagation();
    const f = a.floats[w.id];
    const from = { x: e.clientX, y: e.clientY };
    const at = (m: PointerEvent): Box => ({ ...f, w: Math.max(160 / size.w, f.w + (m.clientX - from.x) / size.w), h: Math.max(90 / size.h, f.h + (m.clientY - from.y) / size.h) });
    let last = f;
    track(
      (m) => {
        last = at(m);
        change((x) => ({ ...x, floats: { ...x.floats, [w.id]: last } }), false);
      },
      (u) => change((x) => ({ ...x, floats: { ...x.floats, [w.id]: u ? last : f } })),
    );
  };

  const startBar = (e: ReactPointer): void => {
    if (e.button !== 0 || !el || a.locked) return;
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const from = { x: e.clientX, y: e.clientY };
    let moved = false;
    let to: 'text' | 'full' | null = null;
    track(
      (m) => {
        moved ||= Math.abs(m.clientX - from.x) + Math.abs(m.clientY - from.y) > 5;
        if (!moved) return;
        // over the game text's column: with the text; out under the widgets: full width
        const t = solvedRef.current.leaves.find((p) => p.leaf.kind === 'text')?.box;
        const x = m.clientX - r.left;
        to = t && x >= t.x && x < t.x + t.w ? 'text' : 'full';
        setBarDrag(to);
      },
      (u) => {
        setBarDrag(null);
        if (u && !moved) {
          setBarMenu((v) => !v);
          return;
        }
        const chosen = to;
        if (u && chosen && chosen !== aRef.current.input) change((x) => ({ ...x, input: chosen }));
      },
    );
  };

  // the floating input bar: its box as fractions of the space, always inside the window
  const floatBox = a.input === 'float' ? clampInputFloat(a.inputBox ?? defaultInputBox(size), size) : null;
  const setMode = (input: Arrangement['input']): void => {
    setBarMenu(false);
    change((x) => ({ ...x, input, ...(input === 'float' ? { inputBox: clampInputFloat(x.inputBox ?? defaultInputBox(size), size) } : {}) }));
  };
  const moveFloat = (kind: 'move' | 'size') => (e: ReactPointer): void => {
    if (e.button !== 0 || !floatBox || (a.locked && kind === 'size') || (e.target as Element).closest('button:not(.ws-input-drag)')) return;
    e.preventDefault();
    e.stopPropagation();
    const f = floatBox;
    const from = { x: e.clientX, y: e.clientY };
    const at = (m: PointerEvent): Arrangement['inputBox'] => {
      const dx = (m.clientX - from.x) / Math.max(1, size.w);
      const dy = (m.clientY - from.y) / Math.max(1, size.h);
      return clampInputFloat(kind === 'move' ? { ...f, x: f.x + dx, y: f.y + dy } : { ...f, w: f.w + dx, h: f.h + dy }, size);
    };
    let last = f;
    track(
      (m) => {
        last = at(m)!;
        change((x) => ({ ...x, inputBox: last }), false);
      },
      (u) => change((x) => ({ ...x, inputBox: u ? last : f })),
    );
  };

  const floatOut = (id: string): void => {
    const h = Math.min(0.6, 300 / Math.max(1, size.h));
    const w = Math.min(0.6, 340 / Math.max(1, size.w));
    const n = Object.keys(a.floats).length;
    const box = { x: Math.max(0, text.x / size.w + (text.w / size.w - w) / 2 + n * 0.02), y: 0.12 + n * 0.03, w, h };
    // off a screen block: the dock is forgotten, or it would be put straight back
    if (floatsOnly) return commit({ ...a, floats: { ...a.floats, [id]: box }, screens: { ...a.screens, [screenKey]: screenDrop(screenOf(a, screenKey), id, { float: box }) } });
    change((x) => floatAt(x, id, box));
  };

  const frameProps = {
    locked: a.locked,
    onDrag: startDrag,
    onTab: (id: string) => change((x) => activateTab(x, id)),
    onFloat: floatOut,
    onClose: (id: string) => {
      const dismiss = byId.get(id)?.dismiss;
      if (dismiss) dismiss();
      else change((x) => close(x, id));
    },
    onCollapse: (id: string) => change((x) => toggleCollapsed(x, id)),
    onMenu: (id: string, x: number, y: number) => setWmenu({ id, x, y }),
    onFill: (region: string) => change((x) => toggleFill(x, region)),
  };

  // where each widget's content is drawn
  const bodies = new Map<string, { box: Box; z: number; bare?: boolean; floating?: boolean }>();
  // without a title bar the content has the whole frame, which is drawn over it for the bar and the border
  const inside = (b: Box, bare: boolean): Box => {
    const head = bare ? 0 : HEAD;
    return { x: b.x + 1, y: b.y + head + 1, w: Math.max(0, b.w - 2), h: Math.max(0, b.h - head - 2) };
  };
  const frames: ReactNode[] = [];
  const GAP = 3;
  for (const p of solved.leaves) {
    if (p.leaf.kind !== 'region') continue;
    const tabs = tabsOf(p.leaf);
    const w = activeOf(p.leaf, tabs);
    const box = { x: p.box.x + GAP, y: p.box.y + GAP, w: Math.max(0, p.box.w - 2 * GAP), h: Math.max(0, p.box.h - 2 * GAP) };
    const collapsed = !!w && a.collapsed.includes(w.id);
    if (collapsed && !all) box.h = HEAD;
    if (!w && !all) continue; // held open, but nothing to see: outlines are for while a widget is dragged
    const bare = !collapsed && isBare(w && a.look?.[w.id], tabs, w);
    frames.push(<Frame key={`r:${p.leaf.id}`} {...frameProps} region={p.leaf.id} look={w && a.look?.[w.id]} box={box} tabs={tabs} active={w} collapsed={collapsed} floating={false} z={bare ? 4 : 2} />);
    if (w && !collapsed) bodies.set(w.id, { box: inside(box, bare), z: 3, bare });
  }
  floats.forEach((f, n) => {
    const collapsed = a.collapsed.includes(f.w.id);
    const box = collapsed ? { ...f.box, h: HEAD } : f.box;
    const bare = !collapsed && isBare(a.look?.[f.w.id], [f.w], f.w);
    frames.push(<Frame key={`f:${f.w.id}`} {...frameProps} look={a.look?.[f.w.id]} box={box} tabs={[f.w]} active={f.w} collapsed={collapsed} floating z={bare ? 12 + n * 2 : 10 + n * 2} />);
    if (!collapsed) bodies.set(f.w.id, { box: inside(box, bare), z: 11 + n * 2, bare, floating: true });
  });

  // widgets docked in the screen's blocks: tabs over the block, whose own face is the first of them
  if (placedOnScreen) {
    const front = placedOnScreen.front;
    const pick = (name: string, id: string): void => {
      const s = screenOf(a, screenKey);
      commit({ ...a, screens: { ...a.screens, [screenKey]: { ...s, front: { ...s.front, [name]: id.startsWith(BLOCK_TAB) ? '' : id } } } });
    };
    for (const block of blocks) {
      const docked = (placedOnScreen.docked[block.name] ?? []).map((id) => byId.get(id)).filter((w): w is OfferedWidget => !!w);
      if (docked.length === 0) continue;
      const face: OfferedWidget = { id: `${BLOCK_TAB}${block.name}`, title: block.name, content: null };
      const active = docked.find((w) => w.id === front[block.name]) ?? face;
      const own = active === face;
      const box = own ? { ...block.box, h: HEAD } : block.box;
      frames.push(<Frame key={`s:${block.name}`} {...frameProps} onTab={(id) => pick(block.name, id)} region={block.name} plain={own} look={a.look?.[active.id]} box={box} tabs={[face, ...docked]} active={active} collapsed={own} floating={false} z={5} />);
      if (!own) bodies.set(active.id, { box: inside(box, false), z: 6 });
    }
  }

  const target = drag && !floatsOnly && !floatOnly(drag.id) ? dropAt(solved.leaves, a.mode, drag.x, drag.y) : null;
  const onBlock = drag && floatsOnly && !floatOnly(drag.id) ? blockAt(blocks, drag.x, drag.y) : undefined;

  return (
    <WidgetsOwned.Provider value>
      <div className="ws" ref={setEl} data-testid="widget-space" data-session={session} data-mode={a.mode} data-locked={a.locked ? 'true' : undefined}>
        <div className="ws-text" key={TEXT} style={{ left: text.x, top: text.y, width: text.w, height: text.h }}>
          <DockSlot.Provider value={slot}>{main}</DockSlot.Provider>
        </div>
        <div
          ref={barRef}
          className={`ws-input${floatBox ? ' ws-input-float' : ''}`}
          style={floatBox ? { left: floatBox.x * size.w, top: floatBox.y * size.h, width: floatBox.w * size.w, height: floatBox.h * size.h } : { left: solved.input.x, width: solved.input.w, bottom: Math.max(0, size.h - solved.input.y - solved.input.h) }}
        >
          {floatBox && (
            <div className="ws-title ws-input-title" data-testid="input-bar-title" style={{ height: HEAD }} onPointerDown={a.locked ? undefined : moveFloat('move')}>
              <span className="ws-input-drag ws-input-grip-i" aria-hidden="true">
                <i />
              </span>
              <span className="ws-name">Input</span>
              <span className="ws-tools">
                <button type="button" aria-label="Input bar layout" title="Input bar layout" aria-haspopup="menu" aria-expanded={barMenu} onClick={() => setBarMenu((v) => !v)}>
                  {ICONS.more}
                </button>
                <button type="button" aria-label="Pin to the bottom" title="Pin to the bottom" disabled={a.locked} onClick={() => setMode('full')}>
                  {ICONS.collapse}
                </button>
              </span>
            </div>
          )}
          <SlotRow session={session} slot="input.above" toolbar className={floatBox ? 'slot-float' : ''} />
          <div ref={setSlot} className="ws-input-slot" />
          <SlotRow session={session} slot="input.below" toolbar />
          {!floatBox && !a.locked && !edit && inputH > 0 && (
            <span
              ref={gripRef}
              className="ws-input-grip"
              data-testid="input-bar-grip"
              role="button"
              tabIndex={0}
              aria-label="Input bar layout"
              aria-haspopup="menu"
              aria-expanded={barMenu}
              title="Click: input bar layout. Drag: beside the text, or full width"
              onPointerDown={startBar}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  setBarMenu(true);
                }
              }}
            >
              <i />
            </span>
          )}
          {floatBox && !a.locked && <span className="ws-grip" data-testid="input-bar-size" aria-hidden="true" style={{ right: 0, bottom: 0 }} onPointerDown={moveFloat('size')} />}
          {barMenu && !edit && (
            <div ref={barMenuRef} className="ws-menu ws-input-menu" role="menu" aria-label="Input bar" data-side={menuUp} onKeyDown={menuKey}>
              {INPUT_MODES.map((m) => (
                <button key={m.mode} type="button" role="menuitemradio" aria-checked={a.input === m.mode} title={m.hint} disabled={a.locked} onClick={() => setMode(m.mode)}>
                  <span className="ws-check" aria-hidden="true">
                    {a.input === m.mode ? '●' : ''}
                  </span>
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {barDrag && (
          <div className="ws-drop-layer" aria-hidden="true">
            {(['text', 'full'] as const).map((k) => {
              const h = Math.max(inputH, 60);
              const t = solve(root, whole, () => true, undefined, { h, full: k === 'full' }).input;
              return (
                <div key={k} className={`ws-target ws-bar-target ws-bar-${k}${barDrag === k ? ' on' : ''}`} data-testid="drop-zone" data-zone={`bar:${k}`} style={{ left: t.x + 3, top: t.y + 3, width: t.w - 6, height: t.h - 6 }}>
                  {barDrag === k && <span>{k === 'text' ? 'Input bar with the game text' : 'Input bar full width'}</span>}
                </div>
              );
            })}
          </div>
        )}
        {frames}
        {/* one body per widget, in a stable order: a widget keeps its element wherever it goes */}
        {offered
          .filter((w) => !a.closed.includes(w.id))
          .map((w) => {
            const b = bodies.get(w.id);
            const look = a.look?.[w.id];
            return (
              <div
                key={w.id}
                className={b?.bare ? `ws-body ws-body-bare${b.floating ? ' ws-body-float' : ''}` : 'ws-body'}
                data-widget-id={w.id}
                role="region"
                aria-label={w.title}
                style={
                  drag?.id === w.id
                    ? { left: (b?.box.x ?? drag.x - 60) + (b ? drag.dx : 0), top: (b?.box.y ?? drag.y + 16) + (b ? drag.dy : 0), width: b?.box.w ?? 340, height: b?.box.h ?? 240, zIndex: 1000, opacity: 0.7, pointerEvents: 'none' }
                    : b ? { left: b.box.x, top: b.box.y, width: b.box.w, height: b.box.h, zIndex: b.z, opacity: a.floats[w.id] ? look?.opacity : undefined } : { display: 'none' }
                }
              >
                {/* text size scales the whole content: a package's parts are sized in pixels */}
                <div className="ws-content" style={look?.text ? { zoom: look.text / USUAL_TEXT } : undefined}>
                  {/* items scripts attach to the windows of this widget's package (wpmu.ui.target), inside the body only */}
                  <WindowItems session={session} windowKey={`pkg:${w.id}`} ownerOnly>
                    {w.content}
                  </WindowItems>
                </div>
              </div>
            );
          })}
        {!edit && !a.locked && solved.dividers.map((d) => <DividerHandle key={`${d.path.join('.')}:${d.i}`} d={d} onDown={startDivider(d)} />)}
        {!edit &&
          !a.locked &&
          floats.map((f, n) =>
            a.collapsed.includes(f.w.id) ? null : (
              <span key={`g:${f.w.id}`} className="ws-grip" data-testid="float-grip" data-panel={f.w.id} style={{ left: f.box.x + f.box.w - 14, top: f.box.y + f.box.h - 14, zIndex: 12 + n * 2 }} aria-hidden="true" onPointerDown={startSize(f.w)} />
            ),
          )}
        {drag && (
          <div className="ws-drop-layer" data-testid="drop-layer" aria-hidden="true">
            {floatsOnly && !floatOnly(drag.id) && blocks.map((b) => (
              <div key={`s:${b.name}`} className={`ws-target${onBlock?.name === b.name ? ' on' : ''}`} data-testid="drop-zone" data-zone="block" data-region={b.name} style={{ left: b.box.x, top: b.box.y, width: b.box.w, height: b.box.h }}>
                <span>{b.name}</span>
              </div>
            ))}
            {!floatsOnly && !floatOnly(drag.id) && solved.leaves.map((p) =>
              p.leaf.kind === 'region' ? (
                <div
                  key={p.leaf.id}
                  className={`ws-target${target?.op === 'tab' && target.region === p.leaf.id ? ' on' : ''}`}
                  data-testid="drop-zone"
                  data-zone="region"
                  data-region={p.leaf.id}
                  style={{ left: p.box.x + GAP, top: p.box.y + GAP, width: p.box.w - 2 * GAP, height: p.box.h - 2 * GAP }}
                >
                  <span>
                    {p.leaf.name}
                    {target?.op === 'tab' && target.region === p.leaf.id && tabsOf(p.leaf).some((t) => t.id !== drag.id) && <small>add as a tab</small>}
                  </span>
                </div>
              ) : null,
            )}
            {target?.op === 'split' && <div className="ws-split" data-testid="drop-split" data-zone="split" data-edge={target.edge} style={{ left: target.box.x, top: target.box.y, width: target.box.w, height: target.box.h }} />}
            <div
              className="ws-chip"
              style={(() => {
                const b = bodies.get(drag.id)?.box;
                return { left: (b?.x ?? drag.x - 60) + (b ? drag.dx : 0), top: (b?.y ?? drag.y + 16) + (b ? drag.dy : 0) - HEAD, width: b?.w ?? 340, height: HEAD, zIndex: 1001, opacity: 0.9, boxSizing: 'border-box' };
              })()}
            >
              {drag.title}
              {(target?.op === 'float' || floatOnly(drag.id) || (floatsOnly && !onBlock)) && <small>float here</small>}
              {target?.op === 'split' && <small>new region {target.edge === 'top' ? 'above' : target.edge === 'bottom' ? 'below' : `on the ${target.edge}`}</small>}
            </div>
          </div>
        )}
        {wmenu && byId.get(wmenu.id) && (
          <WidgetMenu
            key={wmenu.id}
            name={byId.get(wmenu.id)!.title}
            from={byId.get(wmenu.id)!.pkg}
            at={wmenu}
            close={closeWmenu}
            groups={widgetMenu({
              look: { bare: byId.get(wmenu.id)!.bare, ...a.look?.[wmenu.id] },
              setLook: (c) => change((x) => setLook(x, wmenu.id, c)),
              floating: !!a.floats[wmenu.id],
              source: byId.get(wmenu.id)!.actions,
              remove: () => change((x) => close(x, wmenu.id)),
              collapsed: { on: a.collapsed.includes(wmenu.id), toggle: () => change((x) => toggleCollapsed(x, wmenu.id)) },
              place: [
                ...(a.floats[wmenu.id] ? [] : [{ label: 'Float', disabled: a.locked, run: () => floatOut(wmenu.id) }]),
                ...(byId.get(wmenu.id)!.popOut ? [{ label: 'In its own window', disabled: a.locked, run: byId.get(wmenu.id)!.popOut! }] : []),
              ],
            })}
          />
        )}
        {edit && <RegionEditor solved={solved} onDivider={startDivider} names={(id) => (regions(edit.root).find((r) => r.id === id)?.tabs ?? []).map((t) => byId.get(t)?.title).filter((t): t is string => !!t)} />}
      </div>
    </WidgetsOwned.Provider>
  );
}

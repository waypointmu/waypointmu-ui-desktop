// Mudlet's windows (waypointmu front/gui README, "Mudlet's windows"): a world in Mudlet mode shows
// its labels, miniconsoles, gauges (labels), command lines and text edits in a float window
// "mudlet" whose root is a "layer" drawn over the output pane, its user windows as windows
// "mudlet:<name>" (docked beside the output or floating) and its toolbars as
// "mudlet:toolbar:<name>#<id>". Everything sits at its px place; the layer's inset is the margin
// Mudlet's borders keep free around the game text, painted in the layer's bg.
//
// Events go back as activations of the tree's nodes: a label's click (mouse press), dblclick,
// release, move, wheel, hover and leave with {x, y, globalX, globalY, button}; a command line's
// submit with its text; a text edit's change with its text; a toolbar button's click.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { useModel, treeById } from '@common/model/store';
import type { Activation, Layout, Node, Placement } from '@common/model/types';
import { useSessions, useUi } from '@common/state/stores';
import { mudletImage, useMudletImages } from '@common/mudlet/images';
import { asQss, placeStyle, qssStyle, runLines, runStyle } from './style';
import type { Run } from './style';
import './mudlet.css';

/** The main layer's window and the prefix of the others. */
export const MUDLET_WINDOW = 'mudlet';
const TOOLBAR = 'mudlet:toolbar:';

/** A window a Mudlet layer opened (drawn here, never by the generic model renderer). */
export function isMudletWindow(id: string): boolean {
  return id === MUDLET_WINDOW || id.startsWith('mudlet:');
}

/** Nominal cell of the window managers (ui.Nominal): px sizes come back from cells with it. */
const CELL_W = 8;
const CELL_H = 16;

type Fire = (node: Node, event: string, value?: unknown) => void;

function activator(session: string, tree: string, window: string): Fire {
  return (node, event, value) => {
    const engine = useUi.getState().engine;
    if (!engine) return;
    const a: Activation = { tree, node: node.id, event, window, ...(value === undefined ? {} : { value }) };
    void engine.activate(session, a).catch(() => undefined);
  };
}

const BUTTONS = ['LeftButton', 'MidButton', 'RightButton', 'BackButton', 'ForwardButton'];

/** A mouse event as Mudlet's event table: x, y in the label, globalX, globalY in the layer. */
function mouseValue(e: ReactMouseEvent<HTMLElement>, layer: HTMLElement | null): Record<string, unknown> {
  const r = e.currentTarget.getBoundingClientRect();
  const lr = layer?.getBoundingClientRect() ?? { left: 0, top: 0 };
  return {
    x: Math.round(e.clientX - r.left),
    y: Math.round(e.clientY - r.top),
    globalX: Math.round(e.clientX - lr.left),
    globalY: Math.round(e.clientY - lr.top),
    button: BUTTONS[e.button] ?? 'LeftButton',
  };
}

function RunsView({ lines, session }: { lines: Run[][]; session: string }) {
  return (
    <>
      {lines.map((l, i) => (
        <div key={i} className="ml-line">
          {l.length === 0 ? (
            <br />
          ) : (
            l.map((r, j) =>
              r.link ? (
                // eslint-disable-next-line jsx-a11y/anchor-is-valid -- an action link (MXP, Pueblo or widget command) with role=button activated through onClick; there is no URL to navigate to
                <a
                  key={j}
                  href="#"
                  className="ml-link"
                  style={runStyle(r)}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void useUi
                      .getState()
                      .engine?.mudletLink(session, r.link ?? '', 0)
                      .catch(() => undefined);
                  }}
                >
                  {r.t}
                </a>
              ) : (
                <span key={j} style={runStyle(r)}>
                  {r.t}
                </span>
              ),
            )
          )}
        </div>
      ))}
    </>
  );
}

const JUSTIFY: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

function Label({
  node,
  session,
  fire,
  layer,
}: {
  node: Node;
  session: string;
  fire: Fire;
  layer: () => HTMLElement | null;
}) {
  const p = node.props ?? {};
  const [hover, setHover] = useState(false);
  const moving = useRef(0);
  const resolve = (path: string): string | undefined => mudletImage(session, path);
  const base = qssStyle(asQss(p.style), resolve);
  const hov = hover ? qssStyle(asQss(p.hover), resolve) : {};
  const on = node.on ?? {};
  const img = typeof p.image === 'string' ? mudletImage(session, p.image) : undefined;
  const style: CSSProperties = {
    ...placeStyle(node.layout),
    display: 'flex',
    flexDirection: 'column',
    justifyContent: JUSTIFY[String(p.valign ?? 'middle')] ?? 'center',
    textAlign: (['left', 'right', 'center', 'justify'].includes(String(p.align))
      ? p.align
      : undefined) as CSSProperties['textAlign'],
    ...(img ? { backgroundImage: `url("${img}")`, backgroundSize: '100% 100%' } : {}),
    ...base,
    ...hov,
    pointerEvents: Object.keys(on).length > 0 || p.tip ? 'auto' : 'none',
    cursor: on.click ? 'pointer' : undefined,
  };
  const ev = (name: string) => (e: ReactMouseEvent<HTMLElement>) => {
    if (!on[name]) return;
    fire(node, name, mouseValue(e, layer()));
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- pointer or key handling delegated to a container whose focusable children carry the semantics; there is a keyboard route (Esc, arrows) for every action here
    <div
      className="ml-label"
      data-node={node.id}
      style={style}
      title={typeof p.tip === 'string' ? p.tip : undefined}
      onMouseDown={
        on.click
          ? (e) => {
              e.preventDefault();
              ev('click')(e);
            }
          : undefined
      }
      onDoubleClick={on.dblclick ? ev('dblclick') : undefined}
      onMouseUp={on.release ? ev('release') : undefined}
      onMouseMove={
        on.move
          ? (e) => {
              const now = performance.now();
              if (now - moving.current < 50) return;
              moving.current = now;
              ev('move')(e);
            }
          : undefined
      }
      onMouseEnter={(e) => {
        setHover(true);
        if (on.hover) ev('hover')(e);
      }}
      onMouseLeave={(e) => {
        setHover(false);
        if (on.leave) ev('leave')(e);
      }}
      onWheel={
        on.wheel
          ? (e: ReactWheelEvent<HTMLElement>) =>
              fire(node, 'wheel', {
                ...mouseValue(e, layer()),
                angleDeltaX: Math.round(-e.deltaX),
                angleDeltaY: Math.round(-e.deltaY),
              })
          : undefined
      }
    >
      <RunsView lines={runLines(p.runs)} session={session} />
    </div>
  );
}

function Console({ node, session }: { node: Node; session: string }) {
  const p = node.props ?? {};
  const ref = useRef<HTMLDivElement>(null);
  const lines = runLines(p.lines);
  useLayoutEffect(() => {
    if (p.follow !== false && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  });
  const style: CSSProperties = {
    ...placeStyle(node.layout),
    background: typeof p.bg === 'string' ? p.bg : '#000000',
    fontSize: typeof p.size === 'number' ? `${p.size}pt` : undefined,
    fontFamily: typeof p.font === 'string' && p.font ? `${p.font}, var(--font, monospace)` : undefined,
    whiteSpace: p.wrap === false ? 'pre' : 'pre-wrap',
    overflowY: p.scrollbar === false ? 'hidden' : 'auto',
  };
  return (
    <div ref={ref} className="ml-console" data-node={node.id} style={style} role="log">
      <RunsView lines={lines} session={session} />
    </div>
  );
}

function CmdLine({ node, fire }: { node: Node; fire: Fire }) {
  const p = node.props ?? {};
  const [text, setText] = useState(typeof p.value === 'string' ? p.value : '');
  useEffect(() => {
    if (typeof p.value === 'string') setText(p.value);
  }, [p.value]);
  return (
    <input
      className="ml-cmdline"
      data-node={node.id}
      style={{ ...placeStyle(node.layout), ...qssStyle(asQss(p.style)) }}
      value={text}
      disabled={p.enabled === false}
      spellCheck={false}
      aria-label={`Command line ${String(p.target ?? '')}`}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        fire(node, 'submit', text);
        setText('');
      }}
    />
  );
}

function Editor({ node, fire }: { node: Node; fire: Fire }) {
  const p = node.props ?? {};
  const [text, setText] = useState(typeof p.value === 'string' ? p.value : '');
  useEffect(() => {
    if (typeof p.value === 'string') setText(p.value);
  }, [p.value]);
  return (
    <textarea
      className="ml-editor"
      data-node={node.id}
      style={{ ...placeStyle(node.layout), ...qssStyle(asQss(p.style)) }}
      value={text}
      readOnly={p.readonly === true}
      placeholder={typeof p.placeholder === 'string' ? p.placeholder : undefined}
      onChange={(e) => {
        setText(e.target.value);
        fire(node, 'change', e.target.value);
      }}
    />
  );
}

function Child({
  node,
  session,
  fire,
  layer,
}: {
  node: Node;
  session: string;
  fire: Fire;
  layer: () => HTMLElement | null;
}): ReactNode {
  if (node.layout?.hidden) return null;
  switch (node.widget) {
    case 'label':
      return <Label node={node} session={session} fire={fire} layer={layer} />;
    case 'console':
      return <Console node={node} session={session} />;
    case 'cmdline':
      return <CmdLine node={node} fire={fire} />;
    case 'editor':
      return <Editor node={node} fire={fire} />;
    case 'scroll':
      return (
        <div
          className="ml-scroll"
          data-node={node.id}
          style={{ ...placeStyle(node.layout), overflow: 'auto' }}
        >
          {(node.children ?? []).map((c) => (
            <Child key={c.id} node={c} session={session} fire={fire} layer={layer} />
          ))}
        </div>
      );
    default:
      return null;
  }
}

/** A Mudlet layer: its children at their px places. */
export function LayerView({
  root,
  session,
  tree,
  window,
  className,
  style,
}: {
  root: Node;
  session: string;
  tree: string;
  window: string;
  className?: string;
  style?: CSSProperties;
}) {
  useMudletImages();
  const ref = useRef<HTMLDivElement>(null);
  const fire = activator(session, tree, window);
  const layer = (): HTMLElement | null => ref.current;
  return (
    <div ref={ref} className={`ml-layer ${className ?? ''}`.trim()} data-window={window} style={style}>
      {(root.children ?? []).map((c) => (
        <Child key={c.id} node={c} session={session} fire={fire} layer={layer} />
      ))}
    </div>
  );
}

interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);

/** The main layer of a world: its tree, its inset (Mudlet's borders) and their colour. */
export function useMudletMain(
  session: string,
): { root: Node; tree: string; inset: Inset; bg?: string } | null {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const tid = layout?.trees?.[MUDLET_WINDOW];
  if (!tid) return null;
  const placed = (layout?.arrange?.windows ?? []).find((p) => p.window === MUDLET_WINDOW);
  if (placed?.hidden) return null;
  const t = treeById(trees, tid);
  if (!t?.root || t.root.widget !== 'layer') return null;
  const p = t.root.props ?? {};
  const i = (p.inset ?? {}) as Record<string, unknown>;
  return {
    root: t.root,
    tree: tid,
    inset: { top: num(i.top), right: num(i.right), bottom: num(i.bottom), left: num(i.left) },
    bg: typeof p.bg === 'string' ? p.bg : undefined,
  };
}

/** The main layer drawn over the output pane (OutputPane puts it inside its wrapper). */
export function MudletOverlay({ session }: { session: string }) {
  const main = useMudletMain(session);
  if (!main) return null;
  return (
    <LayerView
      root={main.root}
      session={session}
      tree={main.tree}
      window={MUDLET_WINDOW}
      className="ml-main"
    />
  );
}

/** The output pane's padding and background for Mudlet's borders. */
export function useMudletInsetStyle(session: string): CSSProperties | undefined {
  const main = useMudletMain(session);
  if (!main) return undefined;
  const { top, right, bottom, left } = main.inset;
  if (!top && !right && !bottom && !left) return undefined;
  return { padding: `${top}px ${right}px ${bottom}px ${left}px`, background: main.bg };
}

type Side = 'top' | 'bottom' | 'left' | 'right' | 'float';

/** Which side a docked window sits on, from its box in the arrangement. */
function sideOf(p: Placement, l: Layout): Side {
  if (p.surface !== 'dock') return 'float';
  const c = l.arrange?.content ?? { X: 0, Y: 0, W: l.head.w, H: l.head.h };
  const b = p.box;
  const fullH = b.H >= c.H - 1;
  const fullW = b.W >= c.W - 1;
  if (fullH && !fullW) return b.X <= c.X + 0.5 ? 'left' : 'right';
  if (fullW && b.Y <= c.Y + 0.5) return 'top';
  if (fullW) return 'bottom';
  return b.X + b.W >= c.X + c.W - 0.5
    ? 'right'
    : b.X <= c.X + 0.5
      ? 'left'
      : b.Y <= c.Y + 0.5
        ? 'top'
        : 'bottom';
}

function Toolbar({
  session,
  tree,
  window,
  root,
  vertical,
}: {
  session: string;
  tree: string;
  window: string;
  root: Node;
  vertical: boolean;
}) {
  const fire = activator(session, tree, window);
  return (
    <div
      className={`ml-toolbar ${vertical ? 'ml-toolbar-v' : ''}`}
      role="toolbar"
      aria-label={window.slice(TOOLBAR.length).replace(/#\d+$/, '')}
      data-window={window}
    >
      {(root.children ?? [])
        .filter((b) => b.widget === 'button')
        .map((b) => (
          <button
            key={b.id}
            type="button"
            className="ml-button"
            data-node={b.id}
            onClick={() => fire(b, 'click')}
          >
            {String(b.props?.text ?? '')}
          </button>
        ))}
    </div>
  );
}

function UserWindow({
  session,
  tree,
  window,
  root,
  title,
  style,
}: {
  session: string;
  tree: string;
  window: string;
  root: Node;
  title: string;
  style?: CSSProperties;
}) {
  return (
    <section className="ml-userwin" aria-label={title} data-window={window} style={style}>
      <header className="ml-userwin-title">{title}</header>
      <LayerView root={root} session={session} tree={tree} window={window} className="ml-userwin-body" />
    </section>
  );
}

/**
 * The world's main view with its Mudlet user windows and toolbars around it (docked) or over it
 * (floating). Without any it is the main view as it is.
 */
export function MudletFrame({ session, children }: { session: string; children: ReactNode }) {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const mudlet = useSessions((s) => !!s.sessions[session]?.mudlet);
  const wins = (layout?.arrange?.windows ?? []).filter(
    (p) =>
      !p.hidden && p.window !== MUDLET_WINDOW && p.window.startsWith('mudlet:') && layout?.trees?.[p.window],
  );
  if (!layout || wins.length === 0 || !mudlet) return <>{children}</>;
  const sides: Record<Side, ReactNode[]> = { top: [], bottom: [], left: [], right: [], float: [] };
  for (const p of wins.sort((a, b) => a.layer - b.layer || a.z - b.z)) {
    const tid = layout.trees?.[p.window] ?? '';
    const t = treeById(trees, tid);
    if (!t?.root) continue;
    const side = sideOf(p, layout);
    const title = layout.titles?.[p.window] || t.surface.title || p.window.slice('mudlet:'.length);
    if (p.window.startsWith(TOOLBAR)) {
      sides[side === 'float' ? 'top' : side].push(
        <Toolbar
          key={p.window}
          session={session}
          tree={tid}
          window={p.window}
          root={t.root}
          vertical={side === 'left' || side === 'right'}
        />,
      );
      continue;
    }
    const size: CSSProperties =
      side === 'left' || side === 'right'
        ? { width: Math.round(p.box.W * CELL_W) }
        : side === 'float'
          ? {
              position: 'absolute',
              left: Math.round(p.box.X * CELL_W),
              top: Math.round(p.box.Y * CELL_H),
              width: Math.round(p.box.W * CELL_W),
              height: Math.round(p.box.H * CELL_H),
              zIndex: 5 + p.z,
            }
          : { height: Math.round(p.box.H * CELL_H) };
    sides[side].push(
      <UserWindow
        key={p.window}
        session={session}
        tree={tid}
        window={p.window}
        root={t.root}
        title={title}
        style={size}
      />,
    );
  }
  return (
    <div className="ml-frame">
      {sides.top.length > 0 && <div className="ml-dock ml-dock-top">{sides.top}</div>}
      <div className="ml-frame-mid">
        {sides.left.length > 0 && <div className="ml-dock ml-dock-left">{sides.left}</div>}
        <div className="ml-frame-main">{children}</div>
        {sides.right.length > 0 && <div className="ml-dock ml-dock-right">{sides.right}</div>}
      </div>
      {sides.bottom.length > 0 && <div className="ml-dock ml-dock-bottom">{sides.bottom}</div>}
      {sides.float}
    </div>
  );
}

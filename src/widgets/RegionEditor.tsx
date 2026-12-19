// "Show snap regions": the player's regions drawn as yellow dotted outlines over the client, to
// resize, move, split, delete, draw and rename. It edits a draft; Done keeps it, Cancel and Esc drop it.
import { useEffect, useRef, useState, type PointerEvent as ReactPointer, type ReactNode } from 'react';
import { useWidgets } from '@common/widgets/store';
import { track } from './WidgetSpace';
import {
  addRegion,
  defaultArrangement,
  deleteRegion,
  leafKey,
  moveLeaf,
  nearestEdge,
  renameRegion,
  sideBox,
  splitRegion,
  type Box,
  type Divider,
  type Edge,
  type Leaf,
  type Solved,
} from '@common/widgets/tree';

interface Move {
  key: string;
  to?: { target: string; edge: Edge; box: Box };
}
interface Drawn {
  box: Box;
  /** where the region would be made on release */
  lands?: { target: string; edge: Edge; share: number; box: Box };
}

/** The region a rectangle drawn on a leaf makes: on the leaf's side the rectangle is nearest to, as deep as it was drawn. */
export function landing(solved: Solved, r: Box): Drawn['lands'] {
  if (r.w < 24 || r.h < 24) return undefined;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const hit = solved.leaves.find((p) => cx >= p.box.x && cx < p.box.x + p.box.w && cy >= p.box.y && cy < p.box.y + p.box.h);
  if (!hit) return undefined;
  const b = hit.box;
  const fw = Math.min(1, r.w / b.w);
  const fh = Math.min(1, r.h / b.h);
  // a tall rectangle is a column, a wide one a row
  let edge: Edge;
  if (fh > fw) edge = cx < b.x + b.w / 2 ? 'left' : 'right';
  else edge = cy < b.y + b.h / 2 ? 'top' : 'bottom';
  const share = Math.min(0.85, Math.max(0.1, edge === 'left' || edge === 'right' ? fw : fh));
  return { target: leafKey(hit.leaf), edge, share, box: sideBox(b, edge, share) };
}

function Name({ id, name }: { id: string; name: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const commit = (): void => {
    setEditing(false);
    useWidgets.getState().draft((r) => renameRegion(r, id, value));
  };
  if (editing)
    return (
      <input
        className="wse-input"
        aria-label="Region name"
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog opens with focus on its safe or primary control on purpose; the dialog restores focus when it closes
        autoFocus
        value={value}
        maxLength={48}
        onFocus={(e) => e.target.select()}
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
    );
  return (
    <button
      type="button"
      className="wse-name"
      title="Rename"
      onClick={() => {
        setValue(name);
        setEditing(true);
      }}
    >
      {name}
    </button>
  );
}

export function RegionEditor({ solved, onDivider, names }: { solved: Solved; onDivider: (d: Divider) => (e: ReactPointer) => void; names: (id: string) => string[] }) {
  const el = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  const solvedRef = useRef(solved);
  solvedRef.current = solved;
  const { draft, endEdit } = useWidgets.getState();

  useEffect(() => {
    el.current?.focus();
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || (e.target as Element).closest?.('.wse-input') || document.body.classList.contains('ws-dragging')) return;
      e.preventDefault();
      e.stopPropagation();
      endEdit(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [endEdit]);

  const startMove = (leaf: Leaf) => (e: ReactPointer): void => {
    if (e.button !== 0 || drawing || !el.current || (e.target as Element).closest('button,input')) return;
    e.preventDefault();
    const o = el.current.getBoundingClientRect();
    const key = leafKey(leaf);
    const from = { x: e.clientX, y: e.clientY };
    let last: Move | null = null;
    track(
      (m) => {
        if (!last && Math.abs(m.clientX - from.x) + Math.abs(m.clientY - from.y) < 6) return;
        const x = m.clientX - o.left;
        const y = m.clientY - o.top;
        const hit = solvedRef.current.leaves.find((p) => leafKey(p.leaf) !== key && x >= p.box.x && x < p.box.x + p.box.w && y >= p.box.y && y < p.box.y + p.box.h);
        last = { key };
        if (hit) {
          const { edge } = nearestEdge(hit.box, x, y);
          last.to = { target: leafKey(hit.leaf), edge, box: sideBox(hit.box, edge, 0.4) };
        }
        setMove(last);
      },
      (u) => {
        setMove(null);
        const to = last?.to;
        if (u && to) draft((r) => moveLeaf(r, key, to.target, to.edge));
      },
    );
  };

  const startDraw = (e: ReactPointer): void => {
    if (e.button !== 0 || !el.current) return;
    e.preventDefault();
    e.stopPropagation();
    const o = el.current.getBoundingClientRect();
    const a = { x: e.clientX - o.left, y: e.clientY - o.top };
    let last: Drawn | null = null;
    track(
      (m) => {
        const b = { x: m.clientX - o.left, y: m.clientY - o.top };
        const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
        last = { box, lands: landing(solvedRef.current, box) };
        setDrawn(last);
      },
      (u) => {
        setDrawn(null);
        const l = last?.lands;
        if (!u || !l) return;
        draft((r) => addRegion(r, l.target, l.edge, l.share));
        setDrawing(false);
      },
    );
  };

  const at = (b: Box, inset: number): React.CSSProperties => ({ left: b.x + inset, top: b.y + inset, width: Math.max(0, b.w - 2 * inset), height: Math.max(0, b.h - 2 * inset) });
  const tool = (label: string, text: ReactNode, run: () => void): ReactNode => (
    <button type="button" aria-label={label} title={label} onClick={run}>
      {text}
    </button>
  );
  const svg = (d: string): ReactNode => (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- key handling for a composite widget (dialog, region, toolbar, splitter); focus stays on its children and this only implements the pattern keys
    <div className={`wse${drawing ? ' wse-drawing' : ''}`} ref={el} tabIndex={-1} role="dialog" aria-label="Snap regions" onMouseDown={(e) => e.stopPropagation()}>
      {solved.leaves.map((p) => {
        const l = p.leaf;
        const key = leafKey(l);
        const held = l.kind === 'region' ? names(l.id) : [];
        return (
          <div key={key} className={`wse-leaf${l.kind === 'text' ? ' wse-textleaf' : ''}${move?.key === key ? ' wse-moving' : ''}`} data-leaf={key} style={at(p.box, 3)} onPointerDown={startMove(l)}>
            <div className="wse-label">
              {l.kind === 'text' ? <span className="wse-name wse-fixed">Game text</span> : <Name id={l.id} name={l.name} />}
              {held.length > 0 && <span className="wse-held">{held.join(', ')}</span>}
              {l.kind === 'region' && (
                <span className="wse-tools">
                  {tool(`Split ${l.name} side by side`, svg('M2.5 3h11v10h-11zM8 3v10'), () => draft((r) => splitRegion(r, l.id, 'row')))}
                  {tool(`Split ${l.name} top and bottom`, svg('M2.5 3h11v10h-11zM2.5 8h11'), () => draft((r) => splitRegion(r, l.id, 'col')))}
                  {tool(`Delete ${l.name}`, svg('M4 4l8 8M12 4l-8 8'), () => draft((r) => deleteRegion(r, l.id)))}
                </span>
              )}
            </div>
          </div>
        );
      })}
      {!drawing &&
        solved.dividers.map((d) => {
          const row = d.dir === 'row';
          return (
            <div
              key={`${d.path.join('.')}:${d.i}`}
              className={`wse-divider wse-divider-${d.dir}`}
              role="separator"
              aria-label="Resize regions"
              aria-orientation={row ? 'vertical' : 'horizontal'}
              style={row ? { left: d.box.x - 6, top: d.box.y, width: 12, height: d.box.h } : { left: d.box.x, top: d.box.y - 6, width: d.box.w, height: 12 }}
              onPointerDown={onDivider(d)}
            >
              <i />
            </div>
          );
        })}
      {move?.to && <div className="wse-lands" style={at(move.to.box, 3)} />}
      {drawing && <div className="wse-draw" onPointerDown={startDraw} />}
      {drawn?.lands && <div className="wse-lands" style={at(drawn.lands.box, 3)} />}
      {drawn && <div className="wse-rubber" style={at(drawn.box, 0)} />}
      <div className="wse-bar" role="toolbar" aria-label="Snap regions">
        <span className="wse-hint">{drawing ? 'Drag a rectangle where the new region goes' : 'Drag borders or regions · click a name to rename'}</span>
        <span className="wse-buttons">
          <button type="button" aria-pressed={drawing} onClick={() => setDrawing((d) => !d)}>
            New
          </button>
          <button type="button" onClick={() => draft(() => defaultArrangement().root)}>
            Reset
          </button>
          <button type="button" onClick={() => endEdit(false)}>
            Cancel
          </button>
          <button type="button" className="wse-done" onClick={() => endEdit(true)}>
            Done
          </button>
        </span>
      </div>
    </div>
  );
}

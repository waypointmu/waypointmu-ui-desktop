// Where a drag may land in a world's widget space, for the remote-control server: the regions and
// their edges as DropTargets the layout itself would answer (dropAt), in the window's coordinates,
// so a `drag` can be aimed at a named zone. Computed from the layout on request, also while no drag is
// going (the drop layer the player sees exists only during one).
import { dropAt, type Box, type Placed } from '@common/widgets/tree';

export interface Zone {
  /** region:<id>:tab, region:<id>:split-<edge>, text:split-<edge>, float, bar:text, bar:full */
  id: string;
  /** what dropping there does */
  op: 'tab' | 'split' | 'float' | 'input-bar';
  region?: string;
  edge?: string;
  label: string;
  /** a point in the window that lands there (client coordinates) */
  point: { x: number; y: number };
  /** the part of the window it covers, when it has one (client coordinates) */
  box?: Box;
  /** a key held as it is let go */
  needs?: 'alt';
}

export interface ZoneProbe {
  session: string;
  mode: 'snap' | 'free';
  locked: boolean;
  /** the widget space, in client coordinates */
  space: Box;
  zones: Zone[];
}

const spaces = new Map<string, () => ZoneProbe | null>();

/** The widget space of a world says where drags land; returns what undoes it. */
export function registerZones(session: string, fn: () => ZoneProbe | null): () => void {
  spaces.set(session, fn);
  return () => {
    if (spaces.get(session) === fn) spaces.delete(session);
  };
}

/** The zones of every registered space (or one world's). */
export function dropZones(session?: string): ZoneProbe[] {
  const out: ZoneProbe[] = [];
  for (const [k, fn] of spaces) {
    if (session && k !== session) continue;
    const z = fn();
    if (z) out.push(z);
  }
  return out;
}

/** Finds a zone by its id (or label), in the first space that has it. */
export function findZone(id: string, session?: string): Zone | undefined {
  for (const p of dropZones(session)) {
    const z = p.zones.find((x) => x.id === id || x.label.toLowerCase() === id.toLowerCase());
    if (z) return z;
  }
  return undefined;
}

export interface ZonesIn {
  session: string;
  mode: 'snap' | 'free';
  locked: boolean;
  /** the space's top left in the window */
  origin: { x: number; y: number };
  space: Box;
  leaves: readonly Placed[];
  bars: { id: string; box: Box }[];
}

/** The zones of a layout: for each leaf its middle and the middle of each edge band, as dropAt answers there. */
export function zonesFor(i: ZonesIn): ZoneProbe {
  const { origin: o } = i;
  const at = (x: number, y: number): { x: number; y: number } => ({ x: Math.round(o.x + x), y: Math.round(o.y + y) });
  const zones: Zone[] = [];
  const seen = new Set<string>();
  const add = (z: Zone): void => {
    if (seen.has(z.id)) return;
    seen.add(z.id);
    zones.push(z);
  };
  for (const p of i.leaves) {
    const name = p.leaf.kind === 'region' ? p.leaf.name : 'the game text';
    const id = p.leaf.kind === 'region' ? `region:${p.leaf.id}` : 'text';
    const probes: [string, number, number][] = [
      ['mid', p.box.x + p.box.w / 2, p.box.y + p.box.h / 2],
      ['top', p.box.x + p.box.w / 2, p.box.y + Math.min(8, p.box.h * 0.06)],
      ['bottom', p.box.x + p.box.w / 2, p.box.y + p.box.h - Math.min(8, p.box.h * 0.06)],
      ['left', p.box.x + Math.min(8, p.box.w * 0.06), p.box.y + p.box.h / 2],
      ['right', p.box.x + p.box.w - Math.min(8, p.box.w * 0.06), p.box.y + p.box.h / 2],
    ];
    for (const [where, x, y] of probes) {
      const t = dropAt(i.leaves, i.mode, x, y);
      const box = { x: Math.round(o.x + p.box.x), y: Math.round(o.y + p.box.y), w: Math.round(p.box.w), h: Math.round(p.box.h) };
      if (t.op === 'tab') add({ id: `${id}:tab`, op: 'tab', region: t.region, label: `tab into ${name}`, point: at(x, y), box });
      else if (t.op === 'split') add({ id: `${id}:split-${t.edge}`, op: 'split', region: p.leaf.kind === 'region' ? p.leaf.id : 'text', edge: t.edge, label: `new region ${t.edge} of ${name}`, point: at(x, y), box: { x: Math.round(o.x + t.box.x), y: Math.round(o.y + t.box.y), w: Math.round(t.box.w), h: Math.round(t.box.h) } });
      else if (where === 'mid' && t.op === 'float') add({ id: `${id}:float`, op: 'float', label: `float over ${name}`, point: at(x, y), box });
    }
  }
  const text = i.leaves.find((p) => p.leaf.kind === 'text');
  const fp = text ? { x: text.box.x + text.box.w / 2, y: text.box.y + text.box.h / 2 } : { x: i.space.w / 2, y: i.space.h / 2 };
  add({ id: 'float', op: 'float', label: 'float', point: at(fp.x, fp.y), needs: 'alt' });
  for (const b of i.bars) {
    add({ id: b.id, op: 'input-bar', label: b.id === 'bar:text' ? 'input bar with the game text' : 'input bar full width', point: at(b.box.x + b.box.w / 2, b.box.y + b.box.h / 2), box: { x: Math.round(o.x + b.box.x), y: Math.round(o.y + b.box.y), w: Math.round(b.box.w), h: Math.round(b.box.h) } });
  }
  return { session: i.session, mode: i.mode, locked: i.locked, space: { x: Math.round(o.x), y: Math.round(o.y), w: Math.round(i.space.w), h: Math.round(i.space.h) }, zones };
}

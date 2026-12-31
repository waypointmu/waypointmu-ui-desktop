/**
 * A game's last 24 hours and the next four, as the website's directory rows draw them: players counted
 * each hour over what is usual for that hour, a dashed forecast, and the same for players not idle
 * where the game reports idle times. Copied from waypoint-website src/scripts/day-graph.ts and
 * src/data/forecast.mjs (and marks.ts for when there is anything to draw), so the numbers match:
 * change them together. The data is the same `api.catalog_day()`, keyed "host:port".
 */
import { useEffect, useRef, useState } from 'react';
import { rpc } from '@common/catalog/api';

export type Day = { seen: (number | null)[]; usual: (number | null)[]; active?: (number | null)[]; active_usual?: (number | null)[] };

export const AHEAD = 4;

/** The next hours: what is usual for them, moved by how today is running. */
export function forecast(day: { seen: (number | null)[]; usual: (number | null)[] }): (number | null)[] {
  const recent: number[] = [];
  for (let i = 23; i >= 18 && recent.length < 3; i--) {
    const s = day.seen[i];
    const u = day.usual[i];
    if (s !== null && u !== null) recent.push(s - u);
  }
  const lean = recent.length ? recent.reduce((s, n) => s + n, 0) / recent.length : 0;
  return Array.from({ length: AHEAD }, (_, k) => {
    const usual = day.usual[k];
    return usual === null ? null : Math.max(0, Math.round(usual + lean * (1 - (k + 1) / (AHEAD + 1))));
  });
}

/** One counted hour draws nothing but a dot. */
export const drawable = (day: Day): boolean => [day.seen, day.usual].some((hours) => hours.filter((n) => n !== null).length > 1);

const SVG = 'http://www.w3.org/2000/svg';
const SLOTS = 24 + AHEAD;
const STEP = 7;
const W = SLOTS * STEP;
const H = 30;
const x = (i: number) => i * STEP + STEP / 2;
const known = (v: number | null): v is number => v !== null;

function node(tag: string, attrs: Record<string, string | number>) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** Runs of points; a gap of more than two hours breaks the line. */
function runs(values: (number | null)[], y: (n: number) => number) {
  const out: [number, number][][] = [];
  let last = -9;
  values.forEach((v, i) => {
    if (!known(v)) return;
    if (i - last > 3) out.push([]);
    out[out.length - 1].push([x(i), y(v)]);
    last = i;
  });
  return out;
}

const line = (p: [number, number][]) => p.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
const area = (p: [number, number][]) => `${line(p)}L${p[p.length - 1][0].toFixed(1)} ${H}L${p[0][0].toFixed(1)} ${H}Z`;

/** What a screen reader hears: the website's summary, and its words for the hour to come. */
export function summaryOf(day: Day): string {
  const now = day.seen.filter(known);
  const mean = Math.round(now.reduce((s, n) => s + n, 0) / Math.max(1, now.length));
  const next = forecast(day)[0];
  return (now.length ? `Last 24 hours: about ${mean} online, peak ${Math.max(...now)}` : 'No counts in the last 24 hours') + (next === null ? '' : `. Expecting ${next} online next hour`);
}

export function dayGraph(day: Day): HTMLElement {
  const ahead = forecast(day);
  const usual = [...day.usual, ...day.usual.slice(0, AHEAD)];
  const seen = [...day.seen, ...Array<null>(AHEAD).fill(null)];
  const top = Math.max(1, ...[...seen, ...usual, ...ahead].filter(known));
  const y = (n: number) => H - 1 - (n / top) * (H - 3);

  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
  svg.setAttribute('aria-label', summaryOf(day));
  for (const r of runs(usual, y)) if (r.length > 1) svg.append(node('path', { d: area(r), class: 'usual' }));
  svg.append(node('line', { x1: 24 * STEP, x2: 24 * STEP, y1: 0, y2: H, class: 'now' }));
  // the forecast starts from the hour now, so it joins the line when there is one
  const next = Array<number | null>(SLOTS).fill(null);
  next[23] = day.seen[23];
  ahead.forEach((v, k) => (next[24 + k] = v));
  for (const r of runs(next, y)) if (r.length > 1) svg.append(node('path', { d: line(r), class: 'ahead' }));
  for (const r of runs(seen, y)) {
    if (r.length > 1) svg.append(node('path', { d: line(r), class: 'seen' }));
    else svg.append(node('circle', { cx: r[0][0], cy: r[0][1], r: 1.4, class: 'dot' }));
  }
  // the same for the players who were not idle, where the game says
  const busy = day.active ? { seen: day.active, usual: day.active_usual! } : null;
  const busyAhead = busy ? forecast(busy) : [];
  if (busy) {
    for (const r of runs([...busy.usual, ...busy.usual.slice(0, AHEAD)], y)) if (r.length > 1) svg.append(node('path', { d: area(r), class: 'usual' }));
    const soon = Array<number | null>(SLOTS).fill(null);
    soon[23] = busy.seen[23];
    busyAhead.forEach((v, k) => (soon[24 + k] = v));
    for (const r of runs(soon, y)) if (r.length > 1) svg.append(node('path', { d: line(r), class: 'ahead active' }));
    for (const r of runs([...busy.seen, ...Array<null>(AHEAD).fill(null)], y)) {
      if (r.length > 1) svg.append(node('path', { d: line(r), class: 'seen active' }));
      else svg.append(node('circle', { cx: r[0][0], cy: r[0][1], r: 1.4, class: 'dot active' }));
    }
  }
  const cursor = node('line', { y1: -2, y2: H, class: 'cursor' });
  svg.append(cursor);

  const box = Object.assign(document.createElement('span'), { className: 'wpc-graph' });
  const tip = Object.assign(document.createElement('span'), { className: 'wpc-tip', hidden: true });
  box.append(svg, tip);

  const hour = new Date();
  hour.setMinutes(0, 0, 0);
  const point = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    const i = Math.min(SLOTS - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * SLOTS)));
    cursor.setAttribute('x1', String(x(i)));
    cursor.setAttribute('x2', String(x(i)));
    const at = new Date(hour.getTime() + (i - 23) * 3600000);
    const when = at.toLocaleTimeString([], { hour: 'numeric' });
    const dayName = at.toDateString() === new Date().toDateString() ? 'Today' : at < new Date() ? 'Yesterday' : 'Tomorrow';
    const u = usual[i];
    const busyUsual = busy ? [...busy.usual, ...busy.usual.slice(0, AHEAD)][i] : null;
    // the same two numbers on both sides, so they can be compared
    const pair = (online: number, active: number | null) => `${online} online${typeof active === 'number' ? `, ${active} active` : ''}`;
    let words: string;
    if (i < 24) {
      const was = seen[i];
      words = known(was) ? pair(was, busy ? busy.seen[i] : null) : 'Not counted';
      if (known(u)) words += ` · expected ${pair(u, busyUsual)}`;
    } else {
      const coming = ahead[i - 24];
      const active = busy ? busyAhead[i - 24] : null;
      words = known(coming) ? `Expecting ${coming} online${typeof active === 'number' ? ` with ${active} active` : ''}` : 'No forecast yet';
    }
    tip.textContent = `${dayName} ${when} · ${words}`;
    tip.hidden = false;
    box.classList.add('pointed');
    // kept within the graph at both ends
    const share = (x(i) / W) * 100;
    tip.style.left = `${share}%`;
    tip.style.transform = `translateX(-${share}%)`;
  };
  box.addEventListener('pointermove', point);
  box.addEventListener('pointerdown', point);
  box.addEventListener('pointerleave', () => {
    tip.hidden = true;
    box.classList.remove('pointed');
  });
  return box;
}

const KEEP = 5 * 60_000;
let asked: { at: number; all: Promise<Record<string, Day>> } | null = null;
/** One request answers for every game. A failure is not kept. */
function days(): Promise<Record<string, Day>> {
  if (!asked || Date.now() - asked.at > KEEP) {
    const mine = { at: Date.now(), all: rpc<Record<string, Day>>('catalog_day', {}) };
    mine.all.catch(() => asked === mine && (asked = null));
    asked = mine;
  }
  return asked.all;
}

/** The graph for the game at host:port; nothing at all when there is no history to show. */
export function DayGraph({ host, port }: { host: string; port: number }) {
  const [day, setDay] = useState<Day | null>(null);
  const at = useRef<HTMLDivElement>(null);
  const key = `${host.toLowerCase()}:${port}`;
  useEffect(() => {
    let live = true;
    setDay(null);
    void days()
      .then((all) => live && setDay(all?.[key] && drawable(all[key]) ? all[key] : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]);
  useEffect(() => {
    if (day) at.current?.replaceChildren(dayGraph(day));
  }, [day]);
  if (!day) return null;
  return (
    <figure className="wpc-day">
      <div ref={at} />
      <figcaption aria-hidden="true">
        Last 24 hours · dashed: expected
        {day.active && <span className="wpc-day-active"> · active players</span>}
      </figcaption>
    </figure>
  );
}

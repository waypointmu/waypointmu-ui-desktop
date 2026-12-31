/**
 * What the player chose to sync, by cloud name. A key ending in "/" (or "", the whole synced folder) is
 * a folder's choice and counts for new files in it; the closest choice wins. Nothing is chosen until
 * the player says so, and a startup file only ever by name.
 */
import { isStartup } from './scope';

export type Rules = Record<string, boolean>;

/** The folders above a name, closest first, ending with "". */
function above(name: string): string[] {
  const segs = name.replace(/\/$/, '').split('/');
  const out: string[] = [];
  for (let n = segs.length - 1; n > 0; n--) out.push(`${segs.slice(0, n).join('/')}/`);
  if (name !== '') out.push('');
  return out;
}

export function chosen(rules: Rules, name: string): boolean {
  if (Object.hasOwn(rules, name)) return rules[name];
  if (isStartup(name)) return false;
  const up = above(name).find((k) => Object.hasOwn(rules, k));
  return up !== undefined && rules[up];
}

/** Makes `name` (a file, or a folder ending in "/", or "") sync or not. A folder's choice replaces those under it. */
export function setRule(rules: Rules, name: string, on: boolean): void {
  const folder = name === '' || name.endsWith('/');
  if (folder) for (const k of Object.keys(rules)) if (!isStartup(k) && k.startsWith(name)) delete rules[k];
  delete rules[name];
  if (chosen(rules, name) !== on) rules[name] = on;
}

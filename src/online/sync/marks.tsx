/**
 * Sync in the file list: which cloud name a place here has, the icon beside its row and the Sync /
 * Don't sync menu items. The icons are the web client's (webui/src/platform/sync/files/SyncUi.tsx).
 */
import type { ReactNode } from 'react';
import { askSync, useSync, type SyncState } from './service';
import { chosen } from './rules';
import { syncable } from './scope';

const slashes = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '');

/** The cloud name of a file or folder at this place; null: it is outside what can sync. */
export function nameOf(s: Pick<SyncState, 'folder' | 'places'>, disk: string, dir: boolean): string | null {
  const at = slashes(disk);
  if (!dir) {
    const startup = Object.entries(s.places).find(([, p]) => slashes(p) === at);
    if (startup) return startup[0];
  }
  const root = slashes(s.folder);
  if (!root) return null;
  if (dir && at === root) return '';
  if (!at.startsWith(`${root}/`)) return null;
  const rel = at.slice(root.length + 1);
  // a file in the folder may not take a startup file's name
  if (!syncable(rel) || rel.split('/')[0].toLowerCase() === '.wpmu' || Object.hasOwn(s.places, rel)) return null;
  return dir ? `${rel}/` : rel;
}

export type Mark = 'synced' | 'changed' | 'syncing' | 'conflict' | 'failed' | 'excluded';

export function markOf(s: SyncState, disk: string, dir: boolean): { mark: Mark; words: string } | null {
  if (s.phase !== 'ready') return null;
  const name = nameOf(s, disk, dir);
  if (name === null) return null;
  const waiting = s.paused ? 'Sync is paused' : '';
  if (!dir) {
    if (s.conflicts.includes(name)) return { mark: 'conflict', words: 'Conflict copy: this file was changed in two places' };
    const row = s.rows.find((r) => r.path === name);
    if (!chosen(s.rules, name)) return null;
    if (!row) return { mark: 'changed', words: waiting || 'Not uploaded yet' };
    if (row.state === 'blocked') return { mark: 'failed', words: row.why };
    if (row.state === 'kept') return { mark: 'excluded', words: row.why };
    if (row.state === 'pending') return { mark: s.busy ? 'syncing' : 'changed', words: waiting || row.why };
    return { mark: 'synced', words: 'Synced' };
  }
  const under = s.rows.filter((r) => r.path.startsWith(name) && r.local && r.selected && !(name === '' && r.startup));
  if (s.conflicts.some((c) => c.startsWith(name))) return { mark: 'conflict', words: 'A conflict copy in here' };
  if (under.some((r) => r.state === 'blocked')) return { mark: 'failed', words: 'A file in here cannot sync' };
  if (under.some((r) => r.state === 'pending')) return { mark: s.busy ? 'syncing' : 'changed', words: waiting || 'Files in here are waiting to sync' };
  if (chosen(s.rules, name)) return { mark: 'synced', words: 'This folder syncs, new files included' };
  return under.length ? { mark: 'synced', words: 'Some files in here sync' } : null;
}

const DRAW: Record<Mark, ReactNode> = {
  synced: <path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M8 12.2l2.8 2.8 5.2-5.6" />,
  changed: <path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M12 16.5v-9 M8.5 11 12 7.5l3.5 3.5" />,
  syncing: <path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4 M19.5 4v4.5H15" />,
  conflict: <path d="M12 4 21 19.5H3z M12 10v4 M12 17h.01" />,
  failed: <path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M12 7.5v5.5 M12 16.5h.01" />,
  excluded: <path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z M8 12h8" />,
};

export function MarkIcon({ mark }: { mark: Mark }) {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {DRAW[mark]}
    </svg>
  );
}

export function rowMark(disk: string, dir: boolean): ReactNode {
  const m = markOf(useSync.getState(), disk, dir);
  if (!m) return null;
  return (
    <span className="wps-mark" data-sync={m.mark} role="img" aria-label={m.words} title={m.words}>
      <MarkIcon mark={m.mark} />
    </span>
  );
}

/** Sync / Don't sync for these places; none for places outside what can sync. */
export function syncItems(places: { disk: string; dir: boolean }[]): { label: string; onSelect(): void }[] {
  const s = useSync.getState();
  if (s.phase !== 'ready') return [];
  const names = places.map((p) => nameOf(s, p.disk, p.dir)).filter((n): n is string => n !== null);
  const off = names.filter((n) => !chosen(s.rules, n));
  const on = names.filter((n) => chosen(s.rules, n));
  return [...(off.length ? [{ label: 'Sync', onSelect: () => askSync(off, true) }] : []), ...(on.length ? [{ label: "Don't sync", onSelect: () => askSync(on, false) }] : [])];
}

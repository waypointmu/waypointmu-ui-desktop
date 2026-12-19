// SPDX-License-Identifier: GPL-3.0-or-later
//
// Recent and bookmarked folders of the File Manager, kept in this computer's local storage (the
// webview's, as the header preferences are) per granted folder.
import type { QuickPlace } from '@common/files';

const KEY = 'wpmu.files.places';
const MAX_RECENTS = 12;

interface Stored {
  recents: string[];
  bookmarks: string[];
}

function all(): Record<string, Stored> {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Record<string, Stored>;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function save(v: Record<string, Stored>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* not remembered */
  }
}

const of = (root: string): Stored => {
  const s = all()[root];
  return { recents: Array.isArray(s?.recents) ? s.recents : [], bookmarks: Array.isArray(s?.bookmarks) ? s.bookmarks : [] };
};

export function placesOf(root: string): QuickPlace[] {
  const s = of(root);
  return [
    ...s.bookmarks.map((path): QuickPlace => ({ path, kind: 'bookmark' })),
    ...s.recents.filter((p) => !s.bookmarks.includes(p)).map((path): QuickPlace => ({ path, kind: 'recent' })),
  ];
}

export function visit(root: string, path: string): void {
  if (path === '') return; // the root is always one click away
  const v = all();
  const s = of(root);
  s.recents = [path, ...s.recents.filter((p) => p !== path)].slice(0, MAX_RECENTS);
  v[root] = s;
  save(v);
}

export function setBookmark(root: string, path: string, on: boolean): void {
  const v = all();
  const s = of(root);
  s.bookmarks = on ? [...new Set([...s.bookmarks, path])] : s.bookmarks.filter((p) => p !== path);
  v[root] = s;
  save(v);
}

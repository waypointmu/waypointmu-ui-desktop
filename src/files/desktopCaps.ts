// SPDX-License-Identifier: GPL-3.0-or-later
//
// What the desktop shell adds to the shared file manager (see @common/files capabilities.ts):
// a typed path bar with "~", recents and bookmarks, reveal in Finder / Explorer, copy path (the disk
// path), trash, a watcher, the host's policy, and the desktop's extra context-menu items.
// Deferred, because the host has no call for them yet: openWith, dragOutToSystem, zip transfer.
import type { ShellCapabilities } from '@common/files';
import type { DiskBridge, DiskCaps, DiskRoot } from './diskBridge';
import { placesOf, setBookmark, visit } from './places';

const trim = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** "a/./b/../c" for a root-relative path: null when it climbs out of the root. */
function normalize(path: string): string | null {
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

/** The disk path of a root-relative path. */
export const diskPath = (root: DiskRoot, path: string): string => (path ? `${trim(root.path)}/${path}` : root.path);

export interface DesktopCapsInput {
  bridge: DiskBridge;
  root: DiskRoot;
  caps: DiskCaps;
  /** the "home" root of os mode (the player's home folder): what "~" means. Absent: "~" is the root. */
  homeRoot?: DiskRoot;
  /** for tests: where "Copy" puts text */
  copy?: (text: string) => void | Promise<void>;
  /** Start a project from a game in this folder: given when the host has gmpp; the menu item is there only then. */
  startProject?(dir: string): void;
  /** every folder the host has granted, and a way to switch to one: the Places menu lists them as folders and drives */
  roots?: DiskRoot[];
  chooseRoot?(root: DiskRoot): void;
}

export function desktopCapabilities({ bridge, root, caps, homeRoot, copy, startProject, roots, chooseRoot }: DesktopCapsInput): ShellCapabilities {
  const has = (c: string): boolean => caps.capabilities.includes(c);
  const home = homeRoot ? trim(homeRoot.path) : null;
  const base = trim(root.path);
  const clip = copy ?? ((t: string) => navigator.clipboard?.writeText(t));

  /** A path the user typed, as a root-relative path, or null when it is not under the root. */
  const resolve = (typed: string, cwd: string): string | null => {
    let t = typed.trim();
    if (t === '' || t === '.') return cwd;
    if (t === '~' || t.startsWith('~/')) {
      // "~" is the "home" root when the host has one, else the root itself
      t = home ? home + t.slice(1) : t === '~' ? base : `${base}/${t.slice(2)}`;
    }
    if (t.startsWith('/') || /^[A-Za-z]:[\\/]/.test(t)) {
      const abs = trim(t.replace(/\\/g, '/'));
      if (abs === base) return '';
      if (!abs.startsWith(base + '/')) return null;
      return normalize(abs.slice(base.length + 1));
    }
    return normalize(cwd ? `${cwd}/${t}` : t);
  };
  const display = (path: string): string => {
    const abs = diskPath(root, path);
    return home && (abs === home || abs.startsWith(home + '/')) ? `~${abs.slice(home.length)}` : abs;
  };

  const reveal = has('revealFile');
  // the host trashes on every system (the system's trash, or its own where that cannot); Delete uses it
  const trashOk = true;
  return {
    rootLabel: root.name || 'Folder',
    policy: caps.policy,
    gotoPath: { resolve, display },
    // Finder-style: Go to Folder and the folder keys (the panel owns the key handling; the label is the shell's)
    gotoShortcut: /Mac|iP(hone|ad)/.test(navigator.platform) ? '\u21e7\u2318G' : 'Ctrl+Shift+G',
    navKeys: true,
    ...(roots && roots.length > 1 && chooseRoot
      ? { drives: () => roots.map((r) => ({ label: r.name || r.path, current: r.id === root.id, go: () => chooseRoot(r) })) }
      : {}),
    quickGoto: {
      places: () => placesOf(root.id),
      visited: (p) => visit(root.id, p),
      setBookmark: (p, on) => setBookmark(root.id, p, on),
    },
    ...(reveal ? { reveal: (p: string) => bridge.reveal(root.id, p), revealName: /Mac/.test(navigator.platform) ? 'Finder' : 'the file manager' } : {}),
    copyPath: (paths) => paths.map((p) => diskPath(root, p)).join('\n'),
    trash: trashOk,
    watch: true,
    contextMenuItems: (sel) => {
      const names = sel.paths.map((p) => p.slice(p.lastIndexOf('/') + 1));
      const items = [];
      if (sel.paths.length) {
        items.push({ label: sel.paths.length > 1 ? 'Copy names' : 'Copy name', onSelect: () => void clip(names.join('\n')) });
        items.push({ label: sel.paths.length > 1 ? 'Copy relative paths' : 'Copy relative path', onSelect: () => void clip(sel.paths.join('\n')) });
      }
      const dir = sel.entries.length === 1 && sel.entries[0].dir ? sel.entries[0].path : sel.where === 'space' ? sel.cwd : null;
      if (dir !== null && dir !== '') {
        const marked = placesOf(root.id).some((p) => p.kind === 'bookmark' && p.path === dir);
        items.push({ label: marked ? 'Remove bookmark' : 'Bookmark this folder', onSelect: () => setBookmark(root.id, dir, !marked) });
      }
      if (startProject && dir !== null && !caps.policy?.readOnly) items.push({ label: 'Start a project from a game...', onSelect: () => startProject(dir) });
      return items;
    },
  };
}

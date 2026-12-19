// SPDX-License-Identifier: GPL-3.0-or-later
//
// The File Manager's FileBackend for the desktop: one granted folder (a root), reached only through
// a DiskBridge. This file and diskBridge.ts are the only code in the desktop File Manager that
// names the host; the panel sees a FileBackend and nothing else.
import { baseName, type FileBackend, type FileEntry, type TrashBin, type WatchEvent } from '@common/files';
import { DiskError, type DiskBridge, type DiskChange, type DiskEntry } from './diskBridge';

const enc = new TextEncoder();
const utf8 = (b: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return null;
  }
};
const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The panel's entry for the host's: a device, socket or broken link is listed but never read. */
export function toEntry(e: DiskEntry): FileEntry {
  return {
    path: e.path,
    name: e.name || baseName(e.path),
    dir: e.kind === 'dir',
    size: e.kind === 'dir' ? 0 : e.size,
    mtime: e.modTime,
    ...(e.kind === 'other' || e.kind === 'link' ? { private: true } : {}),
  };
}

export interface DiskBackend extends FileBackend {
  readonly root: string;
  /** Stops the watch (the screen is closing). */
  close(): void;
}

/** A FileBackend over `root`. Trash and watch exist because the bridge has them; the shell's capabilities decide whether they are used. */
/**
 * The host's app trash as the panel's TrashBin: the items that were trashed from under this root (their
 * original ABSOLUTE path is made root-relative), and the orphans. Items the system trash took are not
 * listed by the host, so they are not here either.
 */
function trashBinOf(bridge: DiskBridge, root: string, rootPath: string): TrashBin {
  const base = rootPath.replace(/\/+$/, '');
  const within = (abs: string): string | null => (abs === base ? '' : abs.startsWith(base + '/') ? abs.slice(base.length + 1) : null);
  return {
    list: async () =>
      (await bridge.trashList()).flatMap((t) => {
        const from = t.orphan ? '' : within(t.originalPath);
        if (from === null) return [];
        return [{ id: t.id, name: t.name, from, deletedAt: t.deletedAt, size: t.size, dir: t.kind === 'dir', ...(t.orphan ? { orphan: true } : {}) }];
      }),
    restore: async (id, opts) => {
      await bridge.trashRestore(id, { ...(opts?.asCopy ? { rename: true } : {}), ...(opts?.to !== undefined ? { to: { root, path: opts.to } } : {}) });
    },
    purge: (id) => bridge.trashPurge(id),
    empty: async (days) => void (await bridge.trashEmpty(days)),
  };
}

export function diskBackend(bridge: DiskBridge, root: string, o: { trashBin?: boolean; rootPath?: string } = {}): DiskBackend {
  const listeners = new Set<(e: WatchEvent) => void>();
  let off: (() => void) | null = null;
  let watching = false;

  const dispatch = (c: DiskChange): void => {
    if (c.root !== root) return;
    if (c.gone || c.overflow) for (const l of listeners) l({ kind: 'overflow', path: '' });
    for (const ch of c.changes ?? []) {
      const kind = ch.op === 'create' ? 'create' : ch.op === 'remove' ? 'remove' : 'change';
      for (const l of listeners) l({ kind, path: ch.path });
    }
  };

  return {
    root,
    ...(o.trashBin ? { trashBin: trashBinOf(bridge, root, o.rootPath ?? '') } : {}),
    list: async (dir) => (await bridge.list(root, dir)).map(toEntry),
    async stat(path) {
      try {
        return toEntry(await bridge.stat(root, path));
      } catch (e) {
        if (e instanceof DiskError && e.code === 'not-found') return null;
        throw e;
      }
    },
    async read(path) {
      const r = await bridge.read(root, path);
      return r.encoding === 'base64' ? fromBase64(r.content) : enc.encode(r.content);
    },
    async write(path, data) {
      const text = utf8(data);
      await bridge.write(
        text === null ? { root, path, content: toBase64(data), encoding: 'base64' } : { root, path, content: text, encoding: 'utf8' },
      );
    },
    async mkdir(path) {
      await bridge.mkdir(root, path, true);
    },
    async rename(from, to) {
      await bridge.rename(root, from, to);
    },
    async remove(path) {
      await bridge.remove(root, path, true);
    },
    async trash(path) {
      // where it went ('system' or 'app') only matters to the Trash view, which lists the app's own
      await bridge.trash(root, path);
    },
    watch(_dir, on) {
      listeners.add(on);
      if (!off) off = bridge.onChange(dispatch);
      if (!watching) {
        watching = true;
        void bridge.watch(root).catch(() => {
          watching = false;
        });
      }
      return () => {
        listeners.delete(on);
        if (!listeners.size) {
          off?.();
          off = null;
          if (watching) void bridge.unwatch(root).catch(() => {});
          watching = false;
        }
      };
    },
    close() {
      listeners.clear();
      off?.();
      off = null;
      if (watching) void bridge.unwatch(root).catch(() => {});
      watching = false;
    },
  };
}

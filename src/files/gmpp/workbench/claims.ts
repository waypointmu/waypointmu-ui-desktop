// SPDX-License-Identifier: GPL-3.0-or-later
// Which project folders an active workbench looks after. While a workbench holds a folder it is the one source of
// the editor's findings there (it keeps one debounced updateFile and one lint per edit); the findings extension of
// gmppExtensions.tsx steps aside for such a folder, so the project is never asked twice.
const held = new Map<string, number>();
const key = (root: string, dir: string): string => `${root}|${dir === '' ? '.' : dir}`;

/** Holds the folder; returns what lets go of it. */
export function claimFindings(root: string, dir: string): () => void {
  const k = key(root, dir);
  held.set(k, (held.get(k) ?? 0) + 1);
  return () => {
    const n = (held.get(k) ?? 1) - 1;
    if (n <= 0) held.delete(k);
    else held.set(k, n);
  };
}
export const findingsClaimed = (root: string, dir: string): boolean => held.has(key(root, dir));

/** The project folder an active workbench holds that contains `path` (the longest), or null. */
export function claimedDirFor(root: string, path: string): string | null {
  let best: string | null = null;
  for (const k of held.keys()) {
    if (!k.startsWith(`${root}|`)) continue;
    const dir = k.slice(root.length + 1);
    const inside = dir === '.' || path.startsWith(dir + '/');
    if (inside && (best === null || dir.length > best.length)) best = dir;
  }
  return best;
}

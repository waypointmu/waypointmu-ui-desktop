// SPDX-License-Identifier: GPL-3.0-or-later
//
// The desktop File Manager screen (dialog id 'files'): finds the folder to show (a granted root, or
// the one the host's policy opens), builds the backend and the desktop's capabilities, and renders the
// shared FilesPanel. The panel itself knows nothing of the host.
import { useEffect, useMemo, useState } from 'react';
import { FilesPanel, registerFilesExtensions, type ShellCapabilities } from '@common/files';
import { mushLanguage } from './mushLanguage';
import { createDiskBridge, hasDiskBinding, type DiskBridge, type DiskCaps, type DiskRoot } from './diskBridge';
import { diskBackend } from './diskBackend';
import { desktopCapabilities } from './desktopCaps';

registerFilesExtensions({ mushLanguage });

const LAST_ROOT = 'wpmu.files.root';

export interface FileManagerScreenProps {
  onClose(): void;
  /** for tests: another bridge than the host's */
  bridge?: DiskBridge;
  /** for tests: where Copy puts text */
  copy?: (text: string) => void | Promise<void>;
}

type State =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; caps: DiskCaps; roots: DiskRoot[]; root: DiskRoot | null };

const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function FileManagerScreen({ onClose, bridge: given, copy }: FileManagerScreenProps) {
  const bridge = useMemo(() => given ?? createDiskBridge(), [given]);
  const [state, setState] = useState<State>({ phase: 'loading' });

  useEffect(() => {
    let live = true;
    if (!given && !hasDiskBinding()) {
      setState({ phase: 'error', message: 'This build of the app has no File Manager backend yet.' });
      return;
    }
    void (async () => {
      try {
        const [caps, roots] = await Promise.all([bridge.caps(), bridge.rootsList()]);
        if (!live) return;
        const last = window.localStorage.getItem(LAST_ROOT);
        // os mode: the player's home first, else where they were last
        setState({ phase: 'ready', caps, roots, root: roots.find((r) => r.id === last) ?? roots.find((r) => r.id === 'home') ?? roots[0] ?? null });
      } catch (e) {
        if (live) setState({ phase: 'error', message: say(e) });
      }
    })();
    return () => {
      live = false;
    };
  }, [bridge, given]);

  const choose = (root: DiskRoot | null): void =>
    setState((s) => {
      if (s.phase !== 'ready') return s;
      if (root) window.localStorage.setItem(LAST_ROOT, root.id);
      return { ...s, root, roots: root && !s.roots.some((r) => r.id === root.id) ? [...s.roots, root] : s.roots };
    });
  const pick = (): void =>
    void bridge
      .rootsPick()
      .then((r) => r && choose(r))
      .catch((e: unknown) => setState({ phase: 'error', message: say(e) }));

  const ready = state.phase === 'ready' ? state : null;
  const root = ready?.root ?? null;
  // the Trash view only when the host lists trash items (caps.trash.methods)
  const virtualTrash = !!ready && (ready.caps.trash?.methods.length ?? 0) > 0;
  const backend = useMemo(
    () => (root ? diskBackend(bridge, root.id, { trashBin: virtualTrash, rootPath: root.path }) : null),
    [bridge, root?.id, root?.path, virtualTrash],
  );
  useEffect(() => () => backend?.close(), [backend]);
  const capabilities: ShellCapabilities | undefined = useMemo(
    () => (ready && root ? desktopCapabilities({ bridge, root, caps: ready.caps, homeRoot: ready.roots.find((r) => r.id === 'home'), copy }) : undefined),
    [bridge, root, ready?.caps, ready?.roots, copy],
  );

  if (!ready || !root || !backend) {
    return (
      <div className="wpf wpf-l-desktop" role="dialog" aria-modal="true" aria-label="File Manager">
        <div className="wpf-card">
          <header className="wpf-head">
            <div className="wpf-heading">
              <h2>File Manager</h2>
            </div>
            <button type="button" aria-label="Close" onClick={onClose}>
              Close
            </button>
          </header>
          {state.phase === 'loading' && <p role="status">Loading...</p>}
          {state.phase === 'error' && <p role="alert">{state.message}</p>}
          {ready && (
            <div className="wpf-note">
              <p>Choose a folder to work in. The File Manager only sees folders you choose.</p>
              <button type="button" onClick={pick}>
                Choose a folder...
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    // keys typed in the panel reach neither the app's shortcuts nor the command palette
    <div onKeyDown={(e) => e.stopPropagation()}>
      <FilesPanel
        backend={backend}
        onClose={onClose}
        capabilities={capabilities}
        title="File Manager"
        blurb={`${root.path}${ready.roots.length > 1 ? ' (more folders in the list)' : ''}`}
      />
      {(ready.roots.length > 1 || ready.caps.policy?.mode !== 'os') && (
        <div className="wpf-rootbar" role="group" aria-label="Folders" style={{ position: 'fixed', right: 12, bottom: 12, zIndex: 10000, display: 'flex', gap: 8 }}>
          {ready.roots.length > 1 && (
            <select aria-label="Folder" value={root.id} onChange={(e) => choose(ready.roots.find((r) => r.id === e.target.value) ?? null)}>
              {ready.roots.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          {ready.caps.policy?.mode !== 'os' && (
            <button type="button" onClick={pick}>
              Add a folder...
            </button>
          )}
        </div>
      )}
    </div>
  );
}

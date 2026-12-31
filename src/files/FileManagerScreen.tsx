// SPDX-License-Identifier: GPL-3.0-or-later
//
// The desktop File Manager screen (dialog id 'files'): finds the folder to show (a granted root, or
// the one the host's policy opens), builds the backend and the desktop's capabilities, and renders the
// shared FilesPanel. The panel itself knows nothing of the host.
import { useEffect, useMemo, useState } from 'react';
import { FilesPanel, registerFilesExtensions, type ShellCapabilities } from '@common/files';
import { useSettings, useUi } from '@common/state/stores';
import { saveDialogSize } from '@common/components/dialogs/Dialog';
import { mushLanguage } from './mushLanguage';
import { createGmppBridge, hasGmppBinding, probeGmpp, type GmppAvailability, type GmppBridge } from './gmppBridge';
import { gmppExtensions } from './gmppExtensions';
import { InitDialog } from './gmpp/InitDialog';
import { setNameGameHandler } from './gmpp/nameGame';
import type { GmppSession } from './gmppTypes';
import { createDiskBridge, hasDiskBinding, type DiskBridge, type DiskCaps, type DiskRoot } from './diskBridge';
import { diskBackend } from './diskBackend';
import { desktopCapabilities } from './desktopCaps';
import { syncBindings } from '../online/sync/controller';
import { useSync } from '../online/sync/service';
import { MarkIcon, rowMark, syncItems } from '../online/sync/marks';
import { StartupWarning, summary, SyncPanel } from '../online/sync/SyncPanel';

registerFilesExtensions({ mushLanguage });

// what the file list needs of sync
const SYNC = { subscribe: (changed: () => void) => useSync.subscribe(changed), version: () => useSync.getState(), mark: rowMark, items: syncItems };
const LAST_ROOT = 'wpmu.files.root';
// the size the user gives the window is kept with the dialogs' (client.json)
const FRAME = {
  get: () => useSettings.getState().settings.dialogSizes?.['File Manager'],
  set: (w: number, h: number) => saveDialogSize('File Manager', w, h),
};

export interface FileManagerScreenProps {
  onClose(): void;
  /** for tests: another bridge than the host's */
  bridge?: DiskBridge;
  /** for tests: where Copy puts text */
  copy?: (text: string) => void | Promise<void>;
  /** for tests: a gmpp bridge. Without one the host's binding is used when it has gmpp; null: none (nothing of gmpp shows). */
  gmpp?: GmppBridge | null;
}

type State =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; caps: DiskCaps; roots: DiskRoot[]; root: DiskRoot | null; avail: GmppAvailability };

const NO_GMPP: GmppAvailability = { text: false, live: false };

const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function FileManagerScreen({ onClose, bridge: given, copy, gmpp: givenGmpp }: FileManagerScreenProps) {
  // the Game chip's "Name this game..." opens the app's rename dialog for the open connection
  useEffect(() => setNameGameHandler((id) => useUi.getState().openRename(id)), []);
  const bridge = useMemo(() => given ?? createDiskBridge(), [given]);
  // gmpp is part of the File Manager only where the host has it; elsewhere the screen is exactly what it was
  const gmpp = useMemo(() => (givenGmpp !== undefined ? givenGmpp : !given && hasGmppBinding() ? createGmppBridge() : null), [givenGmpp, given]);
  const [state, setState] = useState<State>({ phase: 'loading' });
  // only where the app has Waypoint Online
  const sync = useMemo(() => syncBindings(), []);
  const [syncing, setSyncing] = useState(false);
  const status = useSync();

  useEffect(() => {
    let live = true;
    if (!given && !hasDiskBinding()) {
      setState({ phase: 'error', message: 'This build of the app has no File Manager backend yet.' });
      return;
    }
    void (async () => {
      try {
        const [caps, roots, avail] = await Promise.all([bridge.caps(), bridge.rootsList(), gmpp ? probeGmpp(gmpp) : Promise.resolve(NO_GMPP)]);
        if (!live) return;
        const last = window.localStorage.getItem(LAST_ROOT);
        // where they were last, else the app's own folder (~/.wpmu), else the player's home
        setState({ phase: 'ready', caps, roots, root: roots.find((r) => r.id === last) ?? roots.find((r) => r.id === 'data') ?? roots.find((r) => r.id === 'home') ?? roots[0] ?? null, avail });
      } catch (e) {
        if (live) setState({ phase: 'error', message: say(e) });
      }
    })();
    return () => {
      live = false;
    };
  }, [bridge, given, gmpp]);

  // a place to show once the panel for its root is there
  const [jump, setJump] = useState<{ root: string; path: string; file: boolean } | null>(null);
  const change = (root: DiskRoot | null): void =>
    setState((s) => (s.phase !== 'ready' ? s : { ...s, root, roots: root && !s.roots.some((r) => r.id === root.id) ? [...s.roots, root] : s.roots }));
  // a root the player picked is where the File Manager opens next time; a place they only went to is not
  const choose = (root: DiskRoot | null): void => {
    if (root) window.localStorage.setItem(LAST_ROOT, root.id);
    setOpenFolder(undefined);
    change(root);
  };
  const show = (to: DiskRoot, path: string, file: boolean): void => {
    if (to.id !== root?.id) {
      setOpenFolder(undefined);
      change(to);
    }
    setJump({ root: to.id, path, file });
  };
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

  // what gmpp adds to the panel, registered before the panel renders (it reads the registry as it goes)
  const avail = ready?.avail ?? NO_GMPP;
  const [initDir, setInitDir] = useState<string | null>(null);
  const [initSession, setInitSession] = useState<GmppSession | null>(null);
  const [openFolder, setOpenFolder] = useState<{ path: string; n: number; file?: boolean } | undefined>();
  useMemo(() => {
    registerFilesExtensions(gmpp && root && avail.text ? { mushLanguage, ...gmppExtensions({ bridge: gmpp, root: root.id, avail, connect: () => useUi.getState().openDialog('worlds') }) } : { mushLanguage });
  }, [gmpp, root?.id, avail.text, avail.live]); // eslint-disable-line react-hooks/exhaustive-deps
  const startProject = useMemo(
    () =>
      gmpp && avail.text
        ? (dir: string): void => {
            setInitSession(null);
            setInitDir(dir);
            if (avail.live) void gmpp.sessionCurrent().then(setInitSession).catch(() => setInitSession(null));
          }
        : undefined,
    [gmpp, avail.text, avail.live],
  );
  // the panel is new for each root (its own tabs and place), so the request follows it
  useEffect(() => {
    if (!jump || jump.root !== root?.id) return;
    setOpenFolder((o) => ({ path: jump.path, n: (o?.n ?? 0) + 1, file: jump.file }));
    setJump(null);
  }, [jump, root?.id]);
  // ~/.wpmurc is in the home folder, one up from the app's: a Places entry takes the player to it
  const openStartup = useMemo(() => {
    const home = ready?.roots.find((r) => r.id === 'home');
    return home && ready?.roots.some((r) => r.id === 'data') ? (): void => show(home, '.wpmurc', true) : undefined;
  }, [ready?.roots, root?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const capabilities: ShellCapabilities | undefined = useMemo(
    () => (ready && root ? desktopCapabilities({ bridge, root, caps: ready.caps, homeRoot: ready.roots.find((r) => r.id === 'home'), copy, startProject, roots: ready.roots, chooseRoot: choose, openStartup, show, sync: sync ? SYNC : undefined }) : undefined),
    [bridge, root, ready?.caps, ready?.roots, copy, startProject, openStartup],
  );

  if (!ready || !root || !backend) {
    return (
      <div className="wpf wpf-l-desktop wpf-small" role="dialog" aria-modal="true" aria-label="File Manager">
        <div className="wpf-card">
          <div className="wpf-head">
            <div className="wpf-heading">
              <h2>File Manager</h2>
            </div>
            <button type="button" aria-label="Close" onClick={onClose}>
              Close
            </button>
          </div>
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
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- not a control: a wrapper that stops key events reaching the app's shortcuts; every control is inside the panel
    <div onKeyDown={(e) => e.stopPropagation()}>
      <FilesPanel
        key={root.id}
        backend={backend}
        onClose={onClose}
        capabilities={capabilities}
        title="File Manager"
        blurb={`${root.path}${ready.roots.length > 1 ? ' (more folders in the list)' : ''}`}
        openFolder={openFolder}
        stateKey={root.id}
        windowed={FRAME}
        footer={
          (sync || ready.roots.length > 1 || ready.caps.policy?.mode !== 'os') && (
            <div className="wpf-rootbar" role="group" aria-label="Folders" style={{ display: 'contents' }}>
              {sync && (
                <button type="button" className="sync-status" onClick={() => setSyncing(true)}>
                  <MarkIcon mark={status.error || status.conflicts.length ? 'conflict' : status.paused || status.phase !== 'ready' ? 'excluded' : status.busy ? 'syncing' : 'synced'} />
                  Cloud sync: {summary(status)}
                </button>
              )}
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
          )
        }
      />
      {gmpp && initDir !== null && (
        <InitDialog
          bridge={gmpp}
          root={root.id}
          dir={initDir}
          backend={backend}
          session={initSession}
          live={avail.live}
          onClose={() => setInitDir(null)}
          onOpenProject={(d) => {
            setInitDir(null);
            setOpenFolder((o) => ({ path: d, n: (o?.n ?? 0) + 1 }));
          }}
        />
      )}
      {sync && syncing && <SyncPanel onClose={() => setSyncing(false)} />}
      {sync && <StartupWarning />}
    </div>
  );
}

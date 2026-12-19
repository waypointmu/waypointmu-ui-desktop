// SPDX-License-Identifier: GPL-3.0-or-later
//
// The pane the File Manager shows beside the editor when the folder is a gmpp project (the workspace
// extension, see @common/files): a Game tab and a Files tab. The upload box opens from the Game tab.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { joinPath, shown, type WorkspaceProps } from '@common/files';
import type { GmppBridge } from '../gmppBridge';
import type { GmppProjectRef } from '../gmppTypes';
import { GamePanel, dirPath } from './GamePanel';
import { GmppEnvProvider, sayError, type GmppEnv } from './shared';
import { UploadDialog } from './UploadDialog';
import { BaselineNotice } from './BaselineNotice';

/** What probe() hands the pane. */
export interface GmppWorkspaceInfo {
  project: GmppProjectRef;
  /** the live calls (game connection) exist in this build */
  live: boolean;
}

export interface GmppWorkspaceProps extends WorkspaceProps {
  bridge: GmppBridge;
  root: string;
  /** opens a world (the Worlds dialog) */
  connect?: () => void;
}

/** What a tab of the project pane is given. */
export interface WorkspaceTabContext extends GmppWorkspaceProps {
  project: GmppProjectRef;
  live: boolean;
  env: GmppEnv;
  openUpload(): void;
  /** the workbench's context, for tabs of scope "workbench" (a WbContext) */
  wb?: unknown;
}

/** A tab of the project pane. Later tabs (Output, Defines, Include, Problems, Dry run) register here; nothing in this file changes. */
export interface WorkspaceTab {
  id: string;
  label: string;
  /** lower first */
  order: number;
  render(c: WorkspaceTabContext): ReactNode;
  /** "workbench": shown in the workbench's results, not in the plain project pane */
  scope?: 'workbench';
  /** the label with its count, when it has one */
  title?(c: WorkspaceTabContext): string;
}

const registry = new Map<string, WorkspaceTab>();
/** Adds (or replaces, by id) a tab. Returns what removes it. */
export function registerWorkspaceTab(t: WorkspaceTab): () => void {
  registry.set(t.id, t);
  return () => void (registry.get(t.id) === t && registry.delete(t.id));
}
export const workspaceTabs = (): WorkspaceTab[] => [...registry.values()].filter((t) => t.scope !== 'workbench').sort((a, b) => a.order - b.order);
/** The tabs of the workbench's results: its own first, then the project pane's when there is a project file. */
export const workbenchTabs = (withProject: boolean): WorkspaceTab[] =>
  [...registry.values()].filter((t) => t.scope === 'workbench' || withProject).sort((a, b) => a.order - b.order);

registerWorkspaceTab({
  id: 'game',
  label: 'Game',
  order: 10,
  render: (c) => <GamePanel backend={c.backend} project={c.project} live={c.live} readOnly={c.readOnly} onOpen={c.onOpen} onFilesChanged={c.onFilesChanged} onUpload={c.openUpload} />,
});
registerWorkspaceTab({ id: 'files', label: 'Project files', order: 90, render: (c) => <ProjectFiles project={c.project} openPath={c.openPath} onOpen={c.onOpen} /> });

export function GmppWorkspace(props: GmppWorkspaceProps) {
  const { bridge, root, info, backend, openPath, readOnly, onOpen, onFilesChanged, cwd, unsavedText } = props;
  const { project, live } = info as GmppWorkspaceInfo;
  const dir = project.dir ?? '.';
  const env: GmppEnv = { bridge, root, dir, connect: props.connect };
  const TABS = workspaceTabs();
  const [tab, setTab] = useState<string>('game');
  const [upload, setUpload] = useState(false);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent): void => {
    const at = TABS.findIndex((t) => t.id === tab);
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = TABS[(next + TABS.length) % TABS.length];
    setTab(t.id);
    refs.current[t.id]?.focus();
  };
  return (
    <GmppEnvProvider value={env}>
      <div className="wpg-pane wpp-results">
        <BaselineNotice live={live} readOnly={readOnly} onFilesChanged={onFilesChanged} />
        {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- focus is managed by the owner (roving tabindex or aria-activedescendant); the element is a composite container */}
        <div className="wpp-tabs" role="tablist" aria-label="Project" onKeyDown={onKey}>
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => void (refs.current[t.id] = el)}
              type="button"
              role="tab"
              id={`wpg-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`wpg-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="wpp-scroll" role="tabpanel" id={`wpg-panel-${tab}`} aria-labelledby={`wpg-tab-${tab}`}>
          {TABS.find((t) => t.id === tab)?.render({ bridge, root, info, backend, openPath, readOnly, onOpen, onFilesChanged, cwd, unsavedText, project, live, env, openUpload: () => setUpload(true) })}
        </div>
        {upload && <UploadDialog project={project} onClose={() => setUpload(false)} />}
      </div>
    </GmppEnvProvider>
  );
}

/** The files of the project, as gmpp counts them (what it compiles or can include). */
export function ProjectFiles({ project, openPath, onOpen }: { project: GmppProjectRef; openPath: string | null; onOpen(path: string, line?: number): void }) {
  const { bridge, root, dir } = useEnv();
  const [files, setFiles] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let late = false;
    setError(null);
    bridge
      .files(root, dir)
      .then((f) => !late && setFiles([...f].sort()))
      .catch((e: unknown) => !late && (setFiles([]), setError(sayError(e))));
    return () => {
      late = true;
    };
  }, [bridge, root, dir, tick]);
  const protect = project.config?.protect ?? [];
  const isProtected = (f: string): boolean => protect.some((p) => f === p.replace(/\/$/, '') || f.startsWith(p.endsWith('/') ? p : p + '/'));
  return (
    <div className="wpg-files">
      <div className="wpg-row">
        <h4>Project files {files ? `(${files.length})` : ''}</h4>
        <button type="button" onClick={() => setTick((n) => n + 1)}>
          Refresh
        </button>
      </div>
      {project.config?.roots && project.config.roots.length > 0 && <p className="wpg-dim">Starts from {project.config.roots.map(shown).join(', ')}.</p>}
      {files === null && <p role="status">Reading the project...</p>}
      {error && <p role="alert">{error}</p>}
      {files && files.length === 0 && !error && <p className="wpg-dim">The project has no files yet.</p>}
      <ul className="wpp-tree" aria-label="Project files">
        {(files ?? []).map((f) => {
          const path = joinPath(dirPath(project.dir), f);
          return (
            <li key={f}>
              <button type="button" className="wpp-row" aria-current={path === openPath ? 'true' : undefined} onClick={() => onOpen(path)}>
                <span className="wpp-name">{shown(f)}</span>
                {isProtected(f) && <span className="wpp-mark">protected</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { useGmppEnv as useEnv } from './shared';

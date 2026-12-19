import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach } from 'vitest';
import { registerFilesExtensions } from '@common/files';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockDiskBridge } from '../../src/files/mockDiskBridge';
import type { MockGmppHost } from '../../src/files/mockGmppHost';
import { PROJECT_FILES } from './workbenchFixtures';

export const disk = (files: Record<string, string> = PROJECT_FILES, o: ConstructorParameters<typeof MockDiskBridge>[0] = {}) =>
  new MockDiskBridge({ roots: { r: { path: '/Users/me/work', files } }, ...o });

export function useCleanState(): void {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    // the app starts with the Workbench panel closed and its Output in a tab; these tests look at the parts side by side
    window.localStorage.setItem('wpmu.files.layout.v2', JSON.stringify({ desktop: { files: true, results: true, output: true } }));
    window.localStorage.setItem('wpmu.workbench.prefs.v2', JSON.stringify({ outputMode: 'side' }));
  });
  afterEach(() => {
    cleanup();
    registerFilesExtensions({});
  });
}

export const rowOf = async (path: string): Promise<HTMLElement> =>
  waitFor(() => {
    const r = document.querySelector<HTMLElement>(`[data-path="${path}"]`);
    if (!r) throw new Error(`no row ${path}`);
    return r;
  });
export const enter = async (path: string): Promise<void> => void fireEvent.doubleClick(await rowOf(path));

/** Opens the screen on the project folder with a file open in the editor. */
export async function openFile(host: MockGmppHost, path = 'proj/space.mush', bridge = disk()): Promise<void> {
  render(<FileManagerScreen bridge={bridge} gmpp={host.bridge()} onClose={() => {}} />);
  const parts = path.split('/').slice(0, -1);
  for (let i = 1; i <= parts.length; i++) await enter(parts.slice(0, i).join('/'));
  fireEvent.click(await rowOf(path));
  await act(async () => void fireEvent.keyDown(await rowOf(path), { key: 'Enter' }));
  // the include tree is the sidebar's Project tab (the file list shows first)
  const project = screen.queryByRole('tab', { name: 'Project' });
  if (project) await act(async () => void fireEvent.click(project));
}

/** The Workbench bar's "..." popover (Game, Dry run, Save to project, Help) and the Define Manager dialog. */
export const openMore = async (): Promise<void> => void (await act(async () => void fireEvent.click(await screen.findByRole('button', { name: 'More Workbench actions' }))));
export const openManager = async (): Promise<HTMLElement> => {
  await act(async () => void fireEvent.click(await screen.findByRole('button', { name: /^Define Manager/ })));
  return screen.findByRole('dialog', { name: 'Define Manager' });
};

/** A tab of the Workbench drawer: Output, Commands and Problems are tabs; the rest are items of the "More" tab. */
export const drawerTab = async (name: string | RegExp): Promise<HTMLElement> => {
  const direct = screen.queryByRole('tab', { name });
  if (direct) return direct;
  await act(async () => void fireEvent.click(await screen.findByRole('tab', { name: 'More tabs' })));
  return screen.findByRole('menuitem', { name });
};

export const tab = (name: string | RegExp) => screen.findByRole('tab', { name });
export const tick = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

/** Switches a define on in the Define Manager (the flags are there, not in the bar), and closes it again. */
export const switchOn = async (name: string): Promise<void> => {
  const dlg = await openManager();
  await userEvent.click(await within(dlg).findByRole('switch', { name }));
  fireEvent.keyDown(dlg, { key: 'Escape' });
};

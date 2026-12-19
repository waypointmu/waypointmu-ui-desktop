import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
}

export const tab = (name: string | RegExp) => screen.findByRole('tab', { name });
export const tick = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

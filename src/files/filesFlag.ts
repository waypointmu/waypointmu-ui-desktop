// SPDX-License-Identifier: GPL-3.0-or-later
//
// The File Manager is off by default. Turn it on with either
//   - the build flag  VITE_WPMU_FILES=1  (vite build / dev), or
//   - this computer's setting  localStorage['wpmu.files.enabled'] = '1'  (from the developer tools console:
//     localStorage.setItem('wpmu.files.enabled','1'), then reload; '0' forces it off even when built on).
// While off, the menu entry is hidden and the 'files' action does nothing: the app looks as it did.
import { create } from 'zustand';

export const FILES_FLAG_KEY = 'wpmu.files.enabled';

function read(): boolean {
  try {
    const v = window.localStorage.getItem(FILES_FLAG_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    /* storage refused: the build flag decides */
  }
  return (import.meta.env?.VITE_WPMU_FILES as string | undefined) === '1';
}

export const useFilesFlag = create<{ enabled: boolean; set(on: boolean): void; reload(): void }>((set) => ({
  enabled: read(),
  set: (on) => {
    try {
      window.localStorage.setItem(FILES_FLAG_KEY, on ? '1' : '0');
    } catch {
      /* not remembered */
    }
    set({ enabled: on });
  },
  reload: () => set({ enabled: read() }),
}));

export const filesEnabled = (): boolean => useFilesFlag.getState().enabled;

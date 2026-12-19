// SPDX-License-Identifier: GPL-3.0-or-later
//
// The File Manager is ON by default. Turn it off with either
//   - the build flag  VITE_WPMU_FILES=0  (vite build / dev), or
//   - this computer's setting  localStorage['wpmu.files.enabled'] = '0'  (from the developer tools console:
//     localStorage.setItem('wpmu.files.enabled','0'), then reload; '1' forces it on even when built off).
// While off, the menu entry is hidden and the 'files' action does nothing.
import { create } from 'zustand';

export const FILES_FLAG_KEY = 'wpmu.files.enabled';

function read(): boolean {
  try {
    const v = window.localStorage.getItem(FILES_FLAG_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    /* storage refused: the build flag decides (on unless built with VITE_WPMU_FILES=0) */
  }
  return (import.meta.env?.VITE_WPMU_FILES as string | undefined) !== '0';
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

// SPDX-License-Identifier: GPL-3.0-or-later
// What the workbench remembers in the app's storage: the main file chosen for a folder, the recent main files, the
// pane choices. Names and switches only; nothing secret ever goes here.
export const PREFS_KEY = 'wpmu.workbench.prefs.v2';
export const mainKey = (root: string, dir: string): string => `wpmu.workbench.main:${root}:${dir}`;
export const recentKey = (root: string): string => `wpmu.workbench.recents:${root}`;

export const read = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
};
export const write = (key: string, v: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode: remembered for as long as the window lives */
  }
};

/** The Workbench drawer's tab, kept for the session: the panel comes back on the same one. */
const TAB_KEY = 'wpmu.workbench.tab';
export const readDrawerTab = (): string => {
  try {
    return sessionStorage.getItem(TAB_KEY) ?? 'commands';
  } catch {
    return 'commands';
  }
};
export const writeDrawerTab = (t: string): void => {
  try {
    sessionStorage.setItem(TAB_KEY, t);
  } catch {
    /* not remembered */
  }
};

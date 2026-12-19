// SPDX-License-Identifier: GPL-3.0-or-later
// What the workbench's parts share: the store, its state, and the panel's host.
import { createContext, useContext } from 'react';
import type { WorkbenchHost } from '@common/files';
import type { GmppBridge } from '../../gmppBridge';
import type { GmppGameProfile, GmppRootCandidate } from '../../gmppTypes';
import type { WbState, WorkbenchStore } from './store';
import type { GameBinding } from '../binding';

/** Where the output viewer should show: the lines made from the cursor's source line. */
export interface SyncTarget {
  line: number;
  endLine: number;
  n: number;
}

export interface Prefs {
  /** the output follows the editor's cursor */
  sync: boolean;
  /** side: its own pane; tab: a tab of the results; hidden */
  outputMode: 'side' | 'tab';
  /** the overrides box is shown (off by default: it is an editor extension) */
  overrides: boolean;
}

export interface WbContext {
  /** the game connection this project is bound to, and the open ones it can be moved to */
  binding: GameBinding;
  /** opens a world (the Worlds dialog) */
  connect?: () => void;
  store: WorkbenchStore;
  state: WbState;
  host: WorkbenchHost;
  bridge: GmppBridge;
  root: string;
  dir: string;
  prefs: Prefs;
  setPrefs(p: Partial<Prefs>): void;
  syncTarget: SyncTarget | null;
  /** open a file named relative to the project dir */
  openFile(file: string, line?: number): void;
  /** write text to a root-relative file (a Save as) */
  saveText(path: string, text: string): Promise<void>;
  /** the cursor of the editor (the file relative to the project dir) */
  cursor: { file: string; line: number; col: number } | null;
  /** the tab to show (a click on a count) */
  showTab(id: string): void;
  /** what the Upload button does */
  upload(): void;
  /** the Upload dialog is not offered (no live calls) */
  canUpload: boolean;
  /** why "Verify against the game" is not available (one line), or null */
  verifyWhy: string | null;
  /** reads the game and checks it holds what the last upload sent (the Game tab runs it and shows the result) */
  verify(): void;
  /** the project file is to be written with the current options */
  saveProject(): void;
  openHelp(): void;
  /** the Define Manager */
  openDefines(): void;
  /** open the Workbench panel (the status bar's counts) */
  openPanel(): void;
  /** close the Workbench drawer */
  closePanel(): void;
  /** the main file chooser */
  roots: GmppRootCandidate[];
  recents: string[];
  chooseMain(file: string): void;
  /** gmpp-project.json is made with a preview (null: not offered) */
  createProject: (() => void) | null;
  games: GmppGameProfile[];
  gameId: string;
  setGameId(id: string): void;
  tab: string;
  /** the id of the last finished upload run (for extracting created.minc from its replies) */
  lastUpload: string | null;
  /** the writes to the project and its options are not allowed here */
  readOnly: boolean;
  /** the uses found by Shift-F12 */
  uses: { name: string; list: { file: string; line: number; kind: string }[] } | null;
}

const Ctx = createContext<WbContext | null>(null);
export const WbProvider = Ctx.Provider;
export function useWb(): WbContext {
  const c = useContext(Ctx);
  if (!c) throw new Error('no workbench');
  return c;
}
export const useWbOptional = (): WbContext | null => useContext(Ctx);

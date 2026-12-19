// SPDX-License-Identifier: GPL-3.0-or-later
//
// "Name this game...": a connection opened by address ("localhost:4201") can be given a name, which also saves it as a world.
// The app owns the rename (engine.renameSession renames the open connection without dropping it, and the tab, the status
// bar, the Game chip and the Upload "Send to" list follow the session's name); the File Manager only asks for it.
let handler: ((sessionId: string) => void) | null = null;

/** The shell registers what opens its rename dialog for a connection (null: it has none). Returns what removes it. */
export function setNameGameHandler(h: ((sessionId: string) => void) | null): () => void {
  handler = h;
  return () => void (handler === h && (handler = null));
}
export const nameGameHandler = (): ((sessionId: string) => void) | null => handler;

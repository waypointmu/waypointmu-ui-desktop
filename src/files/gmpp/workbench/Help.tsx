// SPDX-License-Identifier: GPL-3.0-or-later
import { Modal } from '../shared';

export const SHORTCUTS: { keys: string; what: string }[] = [
  { keys: 'F12', what: 'Go to the definition of the name under the cursor (a #define, an include, an attribute)' },
  { keys: 'Shift+F12', what: 'Find the uses of the name under the cursor' },
  { keys: 'Ctrl/Cmd+Alt+O', what: 'Show or hide the Output pane (when it is a pane of its own)' },
  { keys: 'Ctrl/Cmd+R', what: 'Build again' },
  { keys: 'Ctrl/Cmd+Shift+D', what: 'Open the Define Manager: every define of the project, to switch, edit, add or find' },
  { keys: 'Arrow keys on a splitter', what: 'Resize a pane' },
  { keys: 'Arrow keys, Home, End on the results tabs', what: 'Move between the tabs' },
];

export function Help({ onClose }: { onClose(): void }) {
  return (
    <Modal title="Workbench shortcuts" onClose={onClose}>
      <table aria-label="Shortcuts">
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.keys}><th scope="row"><kbd>{s.keys}</kbd></th><td>{s.what}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="wpg-dim">The defines in the toolbar change this build only; Save to project writes them to gmpp-project.json after a preview.</p>
    </Modal>
  );
}

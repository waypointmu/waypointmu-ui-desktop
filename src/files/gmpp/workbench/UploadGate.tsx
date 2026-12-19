// SPDX-License-Identifier: GPL-3.0-or-later
//
// What "Upload..." says before there is anything to upload: that it is looking for the game, that none is connected (with a
// way to pick one), that the host has no live connection, that the build does not compile, or why the question failed.
// Upload is never a silent no-op: every outcome of pressing it is on the screen.
import { Modal } from '../shared';

export type Gate =
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'not-connected'; name: string; state: string }
  | { kind: 'no-live' }
  | { kind: 'build' }
  | { kind: 'error'; message: string };

export function UploadGate({ gate, onClose, connect, showProblems }: { gate: Gate; onClose(): void; connect?: () => void; showProblems?: () => void }) {
  if (gate.kind === 'checking')
    return (
      <Modal title="Upload" onClose={onClose}>
        <p role="status">Looking for the game you are connected to...</p>
      </Modal>
    );
  const text =
    gate.kind === 'none'
      ? 'No game is connected. Upload sends this project to the game you are connected to, and no connection is open right now. Connect to a game (the world you want to upload to must be the one in front), then press Upload again.'
      : gate.kind === 'not-connected'
        ? `The game ${gate.name} is not connected yet (it is ${gate.state}). Wait until it is connected, then press Upload again.`
        : gate.kind === 'no-live'
          ? 'This build of the app has no live game connection, so it cannot upload. You can still read the build, the output and the dry run here.'
          : gate.kind === 'build'
            ? 'The project does not build, so there is nothing to upload. Fix what the Problems tab lists, then press Upload again.'
            : `Upload could not find out which game you are connected to: ${gate.message}`;
  return (
    <Modal title="Upload" onClose={onClose}>
      <p role="alert">{text}</p>
      <div className="wpg-row">
        {(gate.kind === 'none' || gate.kind === 'not-connected' || gate.kind === 'error') && connect && (
          <button type="button" className="primary" onClick={() => (onClose(), connect())}>
            Choose a game...
          </button>
        )}
        {gate.kind === 'build' && showProblems && (
          <button type="button" className="primary" onClick={() => (onClose(), showProblems())}>
            Show the problems
          </button>
        )}
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

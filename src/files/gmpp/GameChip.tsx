// SPDX-License-Identifier: GPL-3.0-or-later
//
// The game chip: shows which open connection the project is bound to ("Game: Space"), and its menu changes it: the
// connections the player has open (a connection that cannot be sent to is there but disabled, with the reason), "None",
// and "Open a world...". Used in the status bar and, larger, at the top of the Game tab.
import { shown } from '@common/files';
import { Popover } from './workbench/Popover';
import { hostPort, whyNot, worldName, type GameBinding } from './binding';
import { nameGameHandler } from './nameGame';
import { recogFor, recogWords, useRecognition } from './recogniseStore';

const dotClass: Record<GameBinding['status'], string> = { bound: 'on', connecting: 'wait', gone: 'off', none: 'off' };

/** The words of the chip: the state is told in words, never by the dot alone. */
export function chipText(b: Pick<GameBinding, 'status' | 'session'>): string {
  if (b.status === 'none' || !b.session) return b.status === 'gone' ? 'Game: disconnected' : 'Game: none';
  const n = shown(worldName(b.session));
  return b.status === 'connecting' ? `Game: ${n} (connecting)` : `Game: ${n}`;
}

/** where the project is, for the tooltip's word on whether the game matches existing/ (without it the tooltip is the label) */
export function GameChip({ binding, connect, variant = 'chip', root = '', dir = '' }: { binding: GameBinding; connect?: () => void; variant?: 'chip' | 'field'; root?: string; dir?: string }) {
  const rec = recogFor(useRecognition(root, dir), binding.status === 'bound' ? binding.session : null);
  const said = rec ? recogWords(rec) : null;
  const label = binding.status === 'gone' && binding.boundId ? 'Game: disconnected' : chipText(binding);
  return (
    <Popover
      label="Game connection"
      buttonLabel={label}
      tip={said ? `${label}. ${said.tip}` : undefined}
      className={`wgc wgc-${variant}`}
      button={
        <>
          <span className={`wgc-dot wgc-${dotClass[binding.status]}`} aria-hidden="true" />
          <span>{binding.status === 'gone' ? 'Game: disconnected' : chipText(binding)}</span>
          {variant === 'field' && <span aria-hidden="true">{'\u25be'}</span>}
        </>
      }
    >
      <p className="wgc-head">Send this project&apos;s game actions to</p>
      {(binding.sessions ?? []).map((s) => {
        const why = whyNot(s);
        return (
          <button key={s.id} type="button" data-close disabled={why !== null} className={binding.boundId === s.id ? 'on' : undefined} aria-pressed={binding.boundId === s.id} onClick={() => binding.bind(s.id)}>
            <span className={`wgc-dot wgc-${s.state === 'connected' ? 'on' : s.state === 'connecting' ? 'wait' : 'off'}`} aria-hidden="true" />
            <span className="wgc-name">
              {shown(worldName(s))}
              <small>{[hostPort(s), why ?? (s.account ? `account ${s.account}` : '')].filter(Boolean).join(' - ')}</small>
            </span>
          </button>
        );
      })}
      {binding.sessions && binding.sessions.length === 0 && <p className="wgc-empty">No game is open in your world view.</p>}
      <button type="button" data-close disabled={binding.boundId === null} onClick={() => binding.bind(null)}>
        None
      </button>
      {nameGameHandler() && binding.session && !binding.session.worldId && (
        <button type="button" data-close onClick={() => nameGameHandler()?.(binding.session!.id)}>
          Name this game...
        </button>
      )}
      {connect && (
        <button type="button" data-close onClick={connect}>
          Open a world...
        </button>
      )}
    </Popover>
  );
}

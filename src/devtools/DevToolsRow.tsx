// The world's output with the Developer Tools docked on its right: the focus ring's places, their
// focus marks and number badges, and the window events that move DevTools in and out of its own
// window or move the focus (wpmu.ui.focus from scripts).
import { useEffect, type ReactNode } from 'react';
import { dtApi } from '@common/devtools/api';
import { DevToolsDock } from './DevTools';
import { useDevTools } from '@common/devtools/store';
import { devtoolsCommand, winnav, type DevtoolsCmd } from '@common/devtools/winnav';

export function DevToolsRow({ children }: { children: ReactNode }) {
  const { open, popped, focus, focusMode, hints } = useDevTools();
  useEffect(() => {
    const offs = [
      dtApi.on('devtools-popped', () => useDevTools.getState().setPopped(true)),
      dtApi.on('devtools-docked', () => useDevTools.getState().setPopped(false)),
      // /devtools typed in a world (the engine's relays.go): open, close or toggle the docked panel, as wpmu's does
      dtApi.on('devtools-cmd', (p) => devtoolsCommand(p as DevtoolsCmd)),
      dtApi.on('winnav', (p) => {
        const { op, arg } = (p as { op?: string; arg?: string }) ?? {};
        if (op) winnav(op, arg ?? '');
      }),
    ];
    return () => offs.forEach((f) => f());
  }, []);
  const docked = open && !popped;
  const worldFocused = docked && focus === 'world';
  return (
    <div className="dt-row">
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- pointer or key handling delegated to a container whose focusable children carry the semantics; there is a keyboard route (Esc, arrows) for every action here */}
      <div
        className={`dt-main${worldFocused ? ' dt-focused-world' : ''}${worldFocused && focusMode ? ' dt-glow-world' : ''}`}
        onMouseDown={() => docked && focus !== 'world' && useDevTools.getState().setFocus('world')}
      >
        {hints && <span className="dt-badge">1</span>}
        {children}
      </div>
      <DevToolsDock />
    </div>
  );
}

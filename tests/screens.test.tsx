// Packages' screens (waypointmu docs/adr/0006): how they are framed, what the window takes from a
// frame, and the object editor's entry points. The editor itself is the package's, tested with it.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { handleMenuAction } from '@common/state/controller';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { FRAME_CSP, FRAME_SANDBOX, frameDocument } from '@common/screens/frame';
import { NOT_A_MUSH, NOT_INSTALLED } from '@common/screens/objectEditor';
import { resetScreens } from '@common/screens/store';
import { stubLayout } from './helpers';

const PKG = 'c/waypointmu/object-editor';
let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  resetScreens();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
});

const fg = (): string => useSessions.getState().fg ?? '';
const toasts = (): string[] => useUi.getState().toasts.map((t) => t.text);

async function boot(): Promise<void> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await screen.findByLabelText('Command input');
  act(() => useUi.getState().openDialog(null));
}
const offer = (session: string): void =>
  act(() =>
    engine.offerScreen({ session, package: PKG, id: 'object-editor', title: 'Object Editor', command: 'objedit', families: ['mush'] }),
  );
const key = (k: string, mods: Partial<KeyboardEventInit>): void => {
  act(() => {
    (document.activeElement ?? window).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
};

/** Opens the editor and plays the frame: what it posts, and what was posted to it. */
async function openFrame() {
  await boot();
  offer(fg());
  key('e', { metaKey: true });
  const frame = (await screen.findByTitle('Object Editor')) as HTMLIFrameElement;
  const got: Record<string, unknown>[] = [];
  const win = frame.contentWindow as Window;
  win.postMessage = ((m: Record<string, unknown>) => got.push(m)) as typeof win.postMessage;
  const say = (m: Record<string, unknown>, source: Window = win): void => {
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { wpmu: 1, ...m }, source }));
    });
  };
  say({ type: 'ready' });
  return { frame, got, say };
}

describe('the frame', () => {
  it('has no origin of the app, no popups, navigation or downloads, and no network', () => {
    expect(FRAME_SANDBOX.split(' ').sort()).toEqual(['allow-forms', 'allow-scripts']);
    for (const d of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'"]) {
      expect(FRAME_CSP).toContain(d);
    }
    // no JS eval, network or wildcard; 'wasm-unsafe-eval' is deliberate: extension UIs may compile
    // WebAssembly, and the frame has no origin, network or reach into the app either way.
    expect(FRAME_CSP).not.toMatch(/https?:|\*|'unsafe-eval'/);
    // the policy comes before anything of the package's
    const doc = frameDocument('<script>evil()</script>');
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<script>'));
    // and the app's own page lets no frame load an address
    expect(readFileSync('index.html', 'utf8')).toContain(`content="frame-src 'none'"`);
  });

  it('is rendered with those restrictions, and the terminal gives way to it', async () => {
    const { frame } = await openFrame();
    expect(frame.getAttribute('sandbox')).toBe(FRAME_SANDBOX);
    expect(frame.getAttribute('srcdoc')).toBe(frameDocument(engine.screenHtml));
    expect(frame.getAttribute('src')).toBeNull();
    expect(useUi.getState().view).toBe('screen');
    expect(screen.queryByLabelText('Command input')).toBeNull();
  });
});

describe('a screen of a client-level extension', () => {
  it('belongs to every world of its game family: each may send, and what comes back names the world', async () => {
    await boot();
    offer(''); // session "": offered by the one client-level realm
    key('e', { metaKey: true });
    const frame = (await screen.findByTitle('Object Editor')) as HTMLIFrameElement;
    const got: Record<string, unknown>[] = [];
    const win = frame.contentWindow as Window;
    win.postMessage = ((m: Record<string, unknown>) => got.push(m)) as typeof win.postMessage;
    const say = (m: Record<string, unknown>): void => {
      act(() => {
        window.dispatchEvent(new MessageEvent('message', { data: { wpmu: 1, ...m }, source: win }));
      });
    };
    say({ type: 'ready' });
    const state = got.find((m) => m.type === 'state') as { worlds: { id: string }[] };
    const mush = Object.values(useSessions.getState().sessions).filter((s) => s.state !== 'ended' && s.gameFamily === 'mush');
    expect(state.worlds.map((w) => w.id).sort()).toEqual(mush.map((s) => s.id).sort());
    expect(state.worlds.map((w) => w.id)).toContain(fg());
    // the frame says which world a message is for; the engine gets that world, and a made-up one is refused
    say({ type: 'send', world: fg(), data: { t: 'hello' } });
    expect(engine.screenCalls.at(-1)).toEqual(['message', fg(), PKG, 'object-editor', '{"t":"hello"}']);
    const calls = engine.screenCalls.length;
    say({ type: 'send', world: 'nowhere', data: {} });
    expect(engine.screenCalls.length).toBe(calls);
    // a message to the world "" of the client is shown without switching worlds
    const before = fg();
    act(() => engine.screenEvent('screen-show', { session: '', package: PKG, id: 'object-editor' }));
    expect(fg()).toBe(before);
    act(() => engine.screenEvent('screen-message', { session: fg(), package: PKG, id: 'object-editor', data: { t: 'result' } }));
    expect(got.at(-1)).toEqual({ wpmu: 1, type: 'message', world: fg(), data: { t: 'result' } });
  });
});

describe('the message bridge', () => {
  it('tells the frame its worlds and theme, and carries messages both ways', async () => {
    const { got, say } = await openFrame();
    const state = got.find((m) => m.type === 'state') as { worlds: { id: string }[]; theme: { id: string }; visible: boolean };
    expect(state.worlds.map((w) => w.id)).toEqual([fg()]); // only the world that offers it
    expect(state.theme.id).toBe('waypointmu');
    expect(state.visible).toBe(true);
    say({ type: 'send', world: fg(), data: { t: 'hello' } });
    expect(engine.screenCalls.at(-1)).toEqual(['message', fg(), PKG, 'object-editor', '{"t":"hello"}']);
    act(() => engine.screenEvent('screen-message', { session: fg(), package: PKG, id: 'object-editor', data: { t: 'result' } }));
    expect(got.at(-1)).toEqual({ wpmu: 1, type: 'message', world: fg(), data: { t: 'result' } });
  });

  it('refuses a world that does not offer the screen, and anyone who is not the frame', async () => {
    const { say } = await openFrame();
    const calls = engine.screenCalls.length;
    const other = useSessions.getState().order.find((id) => id !== fg()) as string;
    say({ type: 'send', world: other, data: { t: 'hello' } });
    say({ type: 'send', world: 'nowhere', data: {} });
    say({ type: 'send', world: fg(), data: {} }, window);
    say({ type: 'close' }, window);
    expect(engine.screenCalls.length).toBe(calls);
    expect(useUi.getState().view).toBe('screen');
    say({ type: 'toast', level: 'shout', text: 'x' });
    expect(toasts()).not.toContain('x');
  });

  it('closes, toasts and opens the app dialogs it is asked for; Cmd-W goes to the screen', async () => {
    const { got, say } = await openFrame();
    say({ type: 'toast', level: 'info', text: 'Copied the examine text.' });
    expect(toasts()).toContain('Copied the examine text.');
    act(() => handleMenuAction('close-session', null as never));
    expect(got.at(-1)).toEqual({ wpmu: 1, type: 'command', name: 'close-tab' });
    say({ type: 'action', name: 'worlds' });
    expect(useUi.getState().dialog).toBe('worlds');
    act(() => useUi.getState().openDialog(null));
    say({ type: 'action', name: 'toggle' });
    await screen.findByLabelText('Command input');
    expect(got.filter((m) => m.type === 'state').at(-1)).toMatchObject({ visible: false });
    // hidden, not thrown away; and while hidden it cannot act on the window
    expect(screen.getByTitle('Object Editor')).toBeTruthy();
    say({ type: 'action', name: 'worlds' });
    expect(useUi.getState().dialog).toBeNull();
  });

  it('goes when the package stops offering it', async () => {
    await openFrame();
    act(() => engine.withdrawScreens());
    await screen.findByLabelText('Command input');
    expect(screen.queryByTitle('Object Editor')).toBeNull();
  });
});

describe('object editor entry points', () => {
  it('says it is not installed on a MU* world, and what it is for on another game', async () => {
    await boot();
    // not installed: no button; Cmd-E still says why
    expect(screen.queryByRole('button', { name: 'Object Editor' })).toBeNull();
    key('e', { metaKey: true });
    await waitFor(() => expect(toasts()).toContain(NOT_INSTALLED));
    // installed and on for this world: the button is there
    offer(fg());
    await screen.findByRole('button', { name: 'Object Editor' });
    await act(async () => engine.setGameType(fg(), 'other'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Object Editor' })).toBeNull());
    key('e', { metaKey: true });
    expect(toasts()).toContain(NOT_A_MUSH);
    expect(useUi.getState().view).toBe('terminal');
  });

  it('Cmd-E, the button and the menu ask the package; /edit is no longer taken from TinyFugue', async () => {
    await boot();
    offer(fg());
    act(() => handleMenuAction('editor', null as never));
    await screen.findByTitle('Object Editor');
    expect(engine.screenCalls[0]).toEqual(['open', fg(), 'object-editor', '']);
    key('e', { metaKey: true });
    const input = await screen.findByLabelText('Command input');
    await userEvent.type(input, '/edit foo{Enter}');
    await waitFor(() => expect(engine.sent.map((s) => s.text)).toContain('/edit foo'));
    expect(useUi.getState().view).toBe('terminal');
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { setKeyboardPref } from '@common/lib/keyboardStyle';
import { stubLayout } from './helpers';
const rgbOf = (hex: string): string =>
  `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;

let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  clearHistories();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
});

async function boot(scenario: 'demo' | 'empty' = 'demo'): Promise<MockEngine> {
  engine = new MockEngine({ scenario });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  return engine;
}

describe('App smoke (mock mode)', () => {
  it('loads and renders a coloured line', async () => {
    await boot();
    if (useUi.getState().dialog) act(() => useUi.getState().openDialog(null)); // the dialog would make the page behind it inert
    await waitFor(() => expect(document.querySelectorAll('.row').length).toBeGreaterThan(0));
    // the grand atrium room is rendered with ANSI 14 bold ("cyan")
    const el = (await screen.findAllByText('The Grand Atrium'))[0];
    expect(el.style.color).toBe(rgbOf('#00ffff')); // standard palette: a theme does not recolour game output
    expect(el.className).toContain('b');
    expect(screen.getByRole('tablist', { name: 'Sessions' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo', { name: 'Status' })).toBeInTheDocument();
  });

  it('has landmarks: header/main/footer and a labelled input', async () => {
    await boot();
    if (useUi.getState().dialog) act(() => useUi.getState().openDialog(null)); // the dialog would make the page behind it inert
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByLabelText('Command input')).toBeInTheDocument();
  });

  it('shows Home when there are no sessions: the start-up output, and the Worlds buttons', async () => {
    await boot('empty');
    expect(screen.getByTestId('console')).toBeInTheDocument();
    expect(await screen.findByText(/Loading commands from stdlib.tf/)).toBeInTheDocument();
    expect(within(screen.getByTestId('console')).getByRole('button', { name: 'Worlds' })).toBeInTheDocument();
    expect(screen.getByTestId('console-tab')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Home is the first tab: a world in front hides it, picking it brings it back, and a command typed there runs with no world', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByTestId('console')).toBeNull(); // a world is in front at start
    await userEvent.click(screen.getByTestId('console-tab'));
    expect(await screen.findByTestId('console')).toBeInTheDocument();
    expect(await screen.findByText(/Loading commands from stdlib.tf/)).toBeInTheDocument();
    expect(screen.getByTestId('console-tab')).toHaveAttribute('aria-selected', 'true');
    const input = within(screen.getByTestId('console')).getByLabelText('Command input');
    await userEvent.type(input, '/version{Enter}');
    await waitFor(() => expect(e.consoleInputs).toEqual(['/version']));
    expect(await screen.findByText(/version: demo console/)).toBeInTheDocument(); // the engine's answer arrives as a console event
    // a world tab leaves the console
    const worldTab = screen.getAllByRole('tab')[1];
    await userEvent.click(worldTab);
    await waitFor(() => expect(screen.queryByTestId('console')).toBeNull());
    expect(worldTab).toHaveAttribute('aria-selected', 'true');
  });

  // Home and a world have the same command window: squatClient's InputLine with History, Multi-line and
  // the drag-resize handle above it (its height saved). Phase 1 gave Home a bare <input>, so this checks both.
  it('Home and a world have the same bottom bar, resizable', async () => {
    await boot();
    await userEvent.keyboard('{Escape}');
    const bar = (root: HTMLElement) => ({
      input: within(root).getByLabelText('Command input'),
      history: within(root).getByRole('button', { name: 'Open history' }),
      multi: within(root).getByRole('button', { name: 'Multi-line mode' }),
      handle: root.querySelector('.inputdock .resize-handle'),
    });
    // the widget container pins the input bar, beside the world's <main>
    const world = bar(document.querySelector<HTMLElement>('.ws-input')!);
    expect(world.handle).not.toBeNull();
    await userEvent.click(screen.getByTestId('console-tab'));
    const home = bar(await screen.findByTestId('console'));
    expect(home.handle).not.toBeNull();
    expect(home.input.tagName).toBe(world.input.tagName);
    // dragging the handle up makes the input taller and saves the height
    const h = home.handle as HTMLElement;
    fireEvent.mouseDown(h, { button: 0, clientY: 500 });
    fireEvent.mouseMove(window, { clientY: 400 });
    fireEvent.mouseUp(window, { clientY: 400 });
    await waitFor(() => expect(useSettings.getState().settings.inputHeight).toBeGreaterThan(0));
  });

  it('opens the "While you were away" summary at startup with unread and ended sessions', async () => {
    await boot();
    const dlg = await screen.findByRole('dialog', { name: 'While you were away' });
    expect(within(dlg).getByText('Old Realm')).toBeInTheDocument();
    expect(within(dlg).getByText(/ended: The server closed the connection/)).toBeInTheDocument();
    expect(within(dlg).getByText('Moon Base Alpha')).toBeInTheDocument();
    expect(within(dlg).getAllByText(/\d+ new/).length).toBeGreaterThan(0);
    expect(within(dlg).queryByText('Hogwarts MUSH')).toBeNull(); // caught up
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not show the summary when nothing needs attention', async () => {
    await boot('empty');
    await engine.connect({ host: 'h', port: 1, tls: false });
    expect(screen.queryByRole('dialog', { name: 'While you were away' })).toBeNull();
  });

  it('switches sessions with Alt-N and shows unread/ended markers on tabs', async () => {
    await boot();
    await userEvent.keyboard('{Escape}');
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(5); // Home, then the four worlds
    expect(within(tabs[2]).getByLabelText(/\d+ unread/)).toBeInTheDocument();
    expect(within(tabs[3]).getByText('ended')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true });
    await waitFor(() => expect(useSessions.getState().fg).toBe(useSessions.getState().order[1]));
    expect(screen.getAllByRole('tab')[2]).toHaveAttribute('aria-selected', 'true');
    // switching acks: unread clears
    await waitFor(() =>
      expect(useSessions.getState().sessions[useSessions.getState().order[1]].unread).toBe(0),
    );
  });

  it('cycles with Ctrl-Tab', async () => {
    await boot();
    await userEvent.keyboard('{Escape}');
    const first = useSessions.getState().fg;
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    expect(useSessions.getState().fg).not.toBe(first);
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
    expect(useSessions.getState().fg).toBe(first);
  });
});

describe('ended session view', () => {
  it('shows a slim strip with the humanised reason, time, Reconnect / Close tab, and keeps the command window', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const ended = Object.values(useSessions.getState().sessions).find((s) => s.state === 'ended');
    expect(ended).toBeDefined();
    act(() => useSessions.getState().setFg(ended?.id ?? null));
    const banner = await screen.findByTestId('ended-banner');
    expect(banner).toHaveTextContent('The server closed the connection');
    expect(banner).toHaveTextContent(/· (\d|[A-Z][a-z]{2} \d)/);
    expect(screen.getByLabelText('Command input')).toBeInTheDocument(); // type /connect there, as in TF
    expect(document.querySelector('.lay-output.ended')).not.toBeNull(); // the output is faded

    // Reconnect: opens a new connection to the same world and drops the ended one
    await userEvent.click(within(banner).getByRole('button', { name: 'Reconnect' }));
    await waitFor(async () => {
      const list = await e.listSessions();
      expect(list.filter((s) => s.host === ended?.host).length).toBe(1);
      expect(list.find((s) => s.host === ended?.host)?.state).not.toBe('ended');
    });
    expect(useSessions.getState().sessions[ended?.id ?? '']).toBeUndefined();
  });

  it('Close tab removes the session', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const ended = Object.values(useSessions.getState().sessions).find((s) => s.state === 'ended');
    act(() => useSessions.getState().setFg(ended?.id ?? null));
    await userEvent.click(await screen.findByRole('button', { name: 'Close tab' }));
    await waitFor(() => expect(useSessions.getState().sessions[ended?.id ?? '']).toBeUndefined());
    expect((await e.listSessions()).some((s) => s.id === ended?.id)).toBe(false);
  });

  it('a live session going ended shows the strip and keeps the input', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const id = useSessions.getState().fg as string;
    expect(screen.getByLabelText('Command input')).toBeInTheDocument();
    act(() => e.endSession(id, 'timeout', 'read timeout'));
    expect(await screen.findByTestId('ended-banner')).toHaveTextContent('The connection timed out');
    expect(screen.getByLabelText('Command input')).toBeInTheDocument();
  });
});

describe('input line', () => {
  it('sends text through engine.input (never parsing commands), Enter clears', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const box = screen.getByLabelText('Command input');
    await userEvent.type(box, '/def foo = bar{Enter}');
    expect(e.sent.at(-1)).toMatchObject({ text: '/def foo = bar' });
    expect(box).toHaveValue('');
  });

  it('Up recalls history; Shift+Enter inserts a newline and sends line by line', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const box = screen.getByLabelText('Command input');
    await userEvent.type(box, 'north{Enter}');
    await userEvent.keyboard('{ArrowUp}');
    expect(box).toHaveValue('north');
    await userEvent.clear(box);
    await userEvent.type(box, 'one{Shift>}{Enter}{/Shift}two{Enter}');
    const texts = e.sent.map((s) => s.text);
    expect(texts.slice(-2)).toEqual(['one', 'two']);
  });

  it('multi-line paste sends each line', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const box = screen.getByLabelText('Command input');
    box.focus();
    await userEvent.paste('a\nb\nc\n');
    expect(e.sent.slice(-3).map((s) => s.text)).toEqual(['a', 'b', 'c']);
  });

  it('applies emacs keys: Ctrl-A, Ctrl-K, Ctrl-Y (Classic TinyFugue keyboard: on a PC Ctrl-A selects all)', async () => {
    setKeyboardPref('tf');
    await boot();
    await userEvent.keyboard('{Escape}');
    const box = screen.getByLabelText('Command input') as HTMLTextAreaElement;
    await userEvent.type(box, 'hello world');
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(box).toHaveValue('');
    await userEvent.keyboard('{Control>}y{/Control}');
    expect(box).toHaveValue('hello world');
    setKeyboardPref('auto');
  });

  it('masks input for remote echo (password) and keeps it out of history', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const pw = Object.values(useSessions.getState().sessions).find((s) => s.remoteEcho);
    act(() => useSessions.getState().setFg(pw?.id ?? null));
    const box = await screen.findByLabelText('Password input');
    expect(box).toHaveAttribute('type', 'password');
    await userEvent.type(box, 'hunter2{Enter}');
    expect(e.sent.at(-1)).toMatchObject({ text: 'hunter2' });
    await waitFor(() => expect(screen.getByLabelText('Command input')).toBeInTheDocument());
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByLabelText('Command input')).toHaveValue('');
  });
});

describe('search', () => {
  it('opens with Ctrl-Shift-F, highlights matches, navigates, closes with Escape', async () => {
    await boot();
    await userEvent.keyboard('{Escape}');
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true });
    const box = await screen.findByRole('searchbox', { name: 'Search text' });
    await userEvent.type(box, 'stained');
    await waitFor(() => expect(document.querySelectorAll('.hl, .hl-cur').length).toBeGreaterThan(0));
    expect(screen.getByText(/1 \/ \d+/)).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('search')).toBeNull();
  });
});

describe('dialogs', () => {
  it('world manager: search, add, edit, connect via squatter option, delete', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    act(() => useUi.getState().openDialog('worlds'));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    await userEvent.type(within(dlg).getByLabelText('Search worlds'), 'moon');
    expect(within(dlg).getByText(/Moon Base Alpha/)).toBeInTheDocument();
    expect(within(dlg).queryByText(/Hogwarts/)).toBeNull();
    await userEvent.clear(within(dlg).getByLabelText('Search worlds'));
    await userEvent.click(within(dlg).getByRole('button', { name: '+ Add world' }));
    const form = within(dlg).getByRole('form', { name: 'Edit world' });
    await userEvent.type(within(form).getByLabelText('Name'), 'Test World');
    await userEvent.type(within(form).getByLabelText('Host'), 'test.example');
    await userEvent.selectOptions(within(form).getByLabelText('Connect via'), 'sq-home');
    await userEvent.type(within(form).getByLabelText(/^Password/), 'pw');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const w = (await e.listWorlds()).find((x) => x.name === 'Test World');
      expect(w).toMatchObject({
        host: 'test.example',
        via: 'sq-home',
        encoding: 'auto',
        tlsVerify: 'strict',
      });
      expect(w?.login?.hasPassword).toBe(true);
    });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete' }));
    // Delete asks first
    const ask = within(dlg).getByRole('alertdialog', { name: 'Delete' });
    expect(ask).toHaveTextContent('Delete Test World from your worlds?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
    await waitFor(async () =>
      expect((await e.listWorlds()).some((x) => x.name === 'Test World')).toBe(false),
    );
  });

  it('quick connect validates and connects', async () => {
    const e = await boot('empty');
    act(() => useUi.getState().openDialog('quick'));
    const dlg = await screen.findByRole('dialog', { name: 'Quick connect' });
    const go = within(dlg).getByRole('button', { name: 'Connect' });
    expect(go).toBeDisabled();
    await userEvent.type(within(dlg).getByLabelText('Host'), 'quick.example');
    expect(go).toBeEnabled();
    await userEvent.click(go);
    await waitFor(async () =>
      expect((await e.listSessions()).some((s) => s.host === 'quick.example')).toBe(true),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('settings apply live: theme variables and persisted via engine', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    act(() => useUi.getState().openDialog('settings'));
    const dlg = await screen.findByRole('dialog', { name: 'Preferences' });
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Appearance' }));
    await userEvent.selectOptions(within(dlg).getByLabelText('Theme'), 'light');
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#fbfbfa');
    await userEvent.click(within(dlg).getByLabelText('Show timestamps'));
    expect(await e.getSettings()).toMatchObject({ theme: 'light', timestamps: true });
    await waitFor(() => expect(document.querySelector('.ts')).not.toBeNull());
  });

  it('a tab of an ordinary (non-TinyFugue) connection can be renamed too, and its saved world follows', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    const id = useSessions.getState().order[0];
    const before = useSessions.getState().sessions[id];
    expect(before.worldId).toBeTruthy();
    fireEvent.contextMenu(screen.getAllByRole('tab')[1]); // [0] is Home
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename...' }));
    const d = await screen.findByRole('dialog', { name: 'Rename' });
    expect(within(d).getByText(/Renames the saved world and this connection/)).toBeInTheDocument();
    const input = within(d).getByLabelText('Name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Renamed Hall'); // spaces are fine outside TinyFugue
    await userEvent.click(within(d).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(useSessions.getState().sessions[id].name).toBe('Renamed Hall'));
    expect((await e.listWorlds()).find((w) => w.id === before.worldId)?.name).toBe('Renamed Hall');
  });

  it('relays: New group... > Relay pairs one, with the fingerprint to confirm, and it becomes a group', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    act(() => useUi.getState().openDialog('worlds'));
    const dlg = await screen.findByRole('dialog', { name: 'Worlds' });
    await userEvent.click(within(dlg).getByRole('button', { name: '+ New group...' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Relay' }));
    const form = within(dlg).getByRole('group', { name: 'Pair a relay' });
    await userEvent.type(within(form).getByLabelText('Name'), 'Office');
    await userEvent.type(within(form).getByLabelText('Host'), 'office.example');
    await userEvent.type(within(form).getByLabelText('Pair code'), 'AAAA-1111');
    await userEvent.click(within(form).getByRole('button', { name: 'Pair' }));
    expect(await within(dlg).findByTestId('fingerprint')).toHaveTextContent(/^SHA256:/);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Trust and pair' }));
    await waitFor(async () =>
      expect((await e.listSquatters()).some((s) => s.name === 'Office' && s.paired)).toBe(true),
    );
    // the new relay's group is open on the right: forget it from there
    expect(await within(dlg).findByRole('group', { name: 'Relay Office' })).toBeInTheDocument(); // in the tree
    const grp = await within(dlg).findByRole('group', { name: 'Office settings' });
    await userEvent.click(within(grp).getByRole('button', { name: 'Forget Office' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Forget' }));
    await waitFor(async () => expect((await e.listSquatters()).some((s) => s.name === 'Office')).toBe(false));
  });

  it('dialogs trap focus, are labelled, and close with Escape', async () => {
    await boot();
    await userEvent.keyboard('{Escape}');
    act(() => useUi.getState().openDialog('help'));
    // the help browser is lazy-loaded: give a busy machine (parallel test runs) more than the default 1s
    const dlg = await screen.findByRole('dialog', { name: 'WaypointMU Help' }, { timeout: 5000 });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    const close = within(dlg).getByRole('button', { name: 'Close dialog' });
    close.focus();
    await userEvent.tab();
    expect(dlg.contains(document.activeElement)).toBe(true);
    await userEvent.tab({ shift: true });
    expect(dlg.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('accessibility', () => {
  it('mirrors new lines into an aria-live region in screen-reader mode, batched', async () => {
    const e = await boot();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByTestId('live-region')).toBeNull();
    act(() => useSettings.getState().set({ ...useSettings.getState().settings, screenReader: true }));
    const region = await screen.findByTestId('live-region');
    expect(region).toHaveAttribute('aria-live', 'polite');
    const id = useSessions.getState().fg as string;
    await waitFor(() => expect(region).toHaveTextContent(''));
    await act(async () => {
      e.pushLine(id, [{ s: 'first announcement' }]);
      e.pushLine(id, [{ s: 'second announcement' }]);
      await new Promise((r) => setTimeout(r, 600));
    });
    await waitFor(() => expect(region.textContent).toContain('first announcement'));
    expect(region.textContent).toContain('second announcement'); // one batched update
  });

  it('status bar shows built-in segments and engine status fields', async () => {
    await boot();
    await userEvent.keyboard('{Escape}');
    const bar = screen.getByRole('contentinfo', { name: 'Status' });
    expect(bar).toHaveTextContent('Hogwarts MUSH');
    expect(bar).toHaveTextContent('Connected');
    expect(bar).toHaveTextContent(/Active: \d/);
    const id = useSessions.getState().fg as string;
    act(() => useSessions.getState().setStatus(id, [{ name: 'hp', text: 'HP 12/20' }]));
    expect(bar).toHaveTextContent('HP 12/20');
  });
});

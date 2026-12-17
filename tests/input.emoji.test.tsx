import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { clearDrafts } from '@common/lib/drafts';
import { resetEmojiCache } from '@common/lib/emoji';
import { useSpeech } from '@common/state/speech';
import type { Settings } from '@common/api/types';
import { stubLayout } from './helpers';

let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  clearHistories();
  clearDrafts();
  resetEmojiCache();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
});

async function boot(setup?: (e: MockEngine) => void): Promise<MockEngine> {
  engine = new MockEngine({ scenario: 'demo' });
  setup?.(engine);
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await screen.findByLabelText('Command input');
  act(() => useUi.getState().openDialog(null)); // the demo opens "While you were away"
  return engine;
}
const sent = (e: MockEngine): string[] => e.sent.map((s) => s.text);
const fg = (): string => useSessions.getState().fg ?? '';
const input = (): HTMLTextAreaElement => screen.getByLabelText('Command input');
const setSettings = (p: Partial<Settings>): void =>
  act(() => useSettings.getState().set({ ...useSettings.getState().settings, ...p }));
/** Wait until the emoji table has arrived (the Emoji button works once it is in). */
const tableIn = async (): Promise<void> => {
  await userEvent.click(input());
  await userEvent.type(input(), 'x :ta');
  await screen.findByRole('listbox', { name: 'Emoji shortcodes' });
  await userEvent.clear(input());
};

describe('emoji shortcodes in the input bar', () => {
  it('a colon and two letters open the list; arrows choose, Enter puts the emoji in and sends nothing', async () => {
    const e = await boot();
    await userEvent.click(input());
    await userEvent.type(input(), 'hi :sm');
    const list = await screen.findByRole('listbox', { name: 'Emoji shortcodes' });
    const opts = within(list).getAllByRole('option');
    expect(opts.length).toBeGreaterThan(1);
    expect(opts.length).toBeLessThanOrEqual(8);
    expect(opts[0]).toHaveAttribute('aria-selected', 'true');
    expect(opts[0]).toHaveTextContent(':smiley:');
    await userEvent.keyboard('{ArrowDown}');
    expect(within(list).getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    expect(input()).toHaveValue('hi 😄');
    expect(screen.queryByRole('listbox', { name: 'Emoji shortcodes' })).toBeNull();
    expect(sent(e)).toEqual([]);
  });

  it('Tab inserts too; Escape and a non-shortcode character close the list', async () => {
    await boot();
    await userEvent.click(input());
    await userEvent.type(input(), 'a :tad');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Tab}');
    expect(input()).toHaveValue('a 🎉');
    await userEvent.type(input(), ' :ta');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input()).toHaveValue('a 🎉 :ta'); // Escape closed the list, it did not clear the line
    await userEvent.type(input(), 'd');
    await screen.findByRole('listbox');
    await userEvent.type(input(), '!');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('a colon at the start of the line never opens the list (the pose), and Enter sends it', async () => {
    const e = await boot();
    await userEvent.click(input());
    await userEvent.type(input(), ':waves');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(sent(e)).toEqual([':waves']);
  });

  it('the colon must start a word: code is left alone', async () => {
    await boot();
    await userEvent.click(input());
    await userEvent.type(input(), '&cmd me=$foo:bar');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('the closing colon converts at once, also at the start of the line; Ctrl+Z gives the text back', async () => {
    await boot();
    await tableIn();
    await userEvent.type(input(), 'yay :tada:');
    expect(input()).toHaveValue('yay 🎉');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(input()).toHaveValue('yay :tada:');
    await userEvent.clear(input());
    await userEvent.type(input(), ':smile:');
    expect(input()).toHaveValue('😄');
    await userEvent.type(input(), ' :nosuchcode:');
    expect(input()).toHaveValue('😄 :nosuchcode:');
  });

  it('nothing is converted when a line is sent, pasted or set by history', async () => {
    const e = await boot();
    await tableIn();
    fireEvent.change(input(), { target: { value: 'hello :smile: :) there', selectionStart: 22 } });
    await userEvent.type(input(), '{Enter}');
    expect(sent(e)).toEqual(['hello :smile: :) there']);
  });

  it('a world that is not UTF-8: the button is disabled with the reason and the list never opens', async () => {
    const e = await boot();
    act(() => e.setCharset(fg(), 'latin1'));
    const btn = screen.getByRole('button', { name: 'Emoji' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('title', "This world's text is not UTF-8 (latin1): emoji would arrive as ?");
    await userEvent.click(input());
    await userEvent.type(input(), 'hi :sm');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.type(input(), 'ile:');
    expect(input()).toHaveValue('hi :smile:');
    // the game negotiates UTF-8 later: the button turns on
    act(() => e.setCharset(fg(), 'UTF-8'));
    expect(screen.getByRole('button', { name: 'Emoji' })).toBeEnabled();
  });

  it('switched off: no button, no list, no conversion', async () => {
    await boot();
    setSettings({ emoji: false });
    expect(screen.queryByRole('button', { name: 'Emoji' })).toBeNull();
    await userEvent.click(input());
    await userEvent.type(input(), 'hi :tada:');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input()).toHaveValue('hi :tada:');
  });
});

describe('typed emoticons', () => {
  it('are on by default, and can be turned off', async () => {
    await boot();
    await userEvent.click(input());
    await userEvent.type(input(), 'hi :) ');
    expect(input()).toHaveValue('hi 🙂 ');
    setSettings({ emojiType: false });
    await userEvent.type(input(), ':( ');
    expect(input()).toHaveValue('hi 🙂 :( ');
  });

  it('convert on the space after them; Backspace gives the face and the space back', async () => {
    await boot();
    setSettings({ emojiType: true });
    await userEvent.click(input());
    await userEvent.type(input(), 'hi :) ');
    expect(input()).toHaveValue('hi 🙂 ');
    await userEvent.keyboard('{Backspace}');
    expect(input()).toHaveValue('hi :) ');
    await userEvent.keyboard('{Backspace}');
    expect(input()).toHaveValue('hi :)');
  });

  it('never at the start of the line, never in a / command, never on Enter', async () => {
    const e = await boot();
    setSettings({ emojiType: true });
    await userEvent.click(input());
    await userEvent.type(input(), ';) x');
    expect(input()).toHaveValue(';) x');
    await userEvent.clear(input());
    await userEvent.type(input(), '/echo :) x');
    expect(input()).toHaveValue('/echo :) x');
    await userEvent.clear(input());
    await userEvent.type(input(), 'bye <3{Enter}');
    expect(sent(e)).toContain('bye <3');
  });
});

describe('the emoji picker', () => {
  it('opens from the button, searches, inserts at the cursor and closes; Shift+click keeps it open', async () => {
    await boot();
    await tableIn();
    await userEvent.type(input(), 'ab');
    act(() => input().setSelectionRange(1, 1));
    fireEvent.select(input());
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    const dlg = await screen.findByRole('dialog', { name: 'Emoji picker' });
    const search = within(dlg).getByRole('searchbox', { name: 'Search emoji' });
    await waitFor(() => expect(search).toHaveFocus());
    await userEvent.type(search, 'party');
    const tada = within(dlg).getByRole('button', { name: /:tada: party popper/ });
    await userEvent.click(tada, { skipHover: true });
    expect(input()).toHaveValue('a🎉b');
    expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).toBeNull();
    // Recent remembers it
    expect(JSON.parse(window.localStorage.getItem('wpmu-emoji-recent') ?? '[]')).toEqual(['🎉']);
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    const again = await screen.findByRole('dialog', { name: 'Emoji picker' });
    expect(within(again).getByRole('tab', { name: 'Recent' })).toHaveAttribute('aria-selected', 'true');
    const user = userEvent.setup();
    await user.keyboard('{Shift>}');
    await user.click(within(again).getByRole('button', { name: /:tada:/ }));
    await user.keyboard('{/Shift}');
    expect(screen.getByRole('dialog', { name: 'Emoji picker' })).toBeInTheDocument();
    expect(input()).toHaveValue('a🎉🎉b');
  });

  it('is keyboard accessible: categories, arrow keys in the grid, Enter, Escape; skin tone is remembered', async () => {
    await boot();
    await tableIn();
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    const dlg = await screen.findByRole('dialog', { name: 'Emoji picker' });
    await userEvent.click(within(dlg).getByRole('tab', { name: 'People & Body' }));
    await userEvent.selectOptions(within(dlg).getByRole('combobox', { name: 'Skin tone' }), '2');
    expect(window.localStorage.getItem('wpmu-emoji-tone')).toBe('2');
    const search = within(dlg).getByRole('searchbox');
    search.focus();
    await userEvent.keyboard('{ArrowDown}');
    const first = within(dlg).getByRole('group');
    expect(first.querySelector('[data-idx="0"]')).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(first.querySelector('[data-idx="1"]')).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(input().value).toBe('👎\u{1F3FC}'); // thumbs down, medium-light
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    await screen.findByRole('dialog', { name: 'Emoji picker' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).toBeNull();
  });
});

describe('the emoji picker (roomy, Auto tab, grid hygiene)', () => {
  const openPicker = async (): Promise<HTMLElement> => {
    await tableIn();
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    return screen.findByRole('dialog', { name: 'Emoji picker' });
  };

  it('the header says whether typed emoticons are on in this world', async () => {
    await boot();
    let dlg = await openPicker();
    expect(dlg).toHaveTextContent('Typed emoticons: on');
    await userEvent.keyboard('{Escape}');
    setSettings({ emojiType: false });
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    dlg = await screen.findByRole('dialog', { name: 'Emoji picker' });
    expect(dlg).toHaveTextContent('Typed emoticons: off');
  });

  it('the Auto tab lists every typed emoticon with its emoji and name, and explains the closing colon', async () => {
    await boot();
    const dlg = await openPicker();
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Auto' }));
    const auto = within(dlg).getByRole('group', { name: 'Typed emoticons' });
    const rows = within(auto).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(19);
    expect(rows[0]).toHaveTextContent(':)');
    expect(rows[0]).toHaveTextContent('🙂');
    expect(rows[0]).toHaveTextContent('slightly smiling face');
    expect(within(auto).getByText('</3').closest('tr')).toHaveTextContent('broken heart');
    expect(auto).toHaveTextContent('closing colon');
    await userEvent.click(within(auto).getByRole('button', { name: 'Insert red heart (<3)' }));
    expect(input()).toHaveValue('❤️');
  });

  it('category grids leave out flags made of regional indicators; search still finds them', async () => {
    await boot();
    const dlg = await openPicker();
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Flags' }));
    const grid = within(dlg).getByRole('group', { name: 'Flags' });
    expect(within(grid).getByRole('button', { name: /:checkered_flag:/ })).toBeInTheDocument();
    expect(within(grid).queryByRole('button', { name: /:us:/ })).toBeNull();
    await userEvent.type(within(dlg).getByRole('searchbox'), 'japan');
    expect(within(dlg).getByRole('button', { name: /:jp:/ })).toBeInTheDocument();
  });

  it('PgDn and PgUp move a page in the grid', async () => {
    await boot();
    const dlg = await openPicker();
    await userEvent.click(within(dlg).getByRole('tab', { name: 'Smileys & Emotion' }));
    within(dlg).getByRole('searchbox').focus();
    await userEvent.keyboard('{ArrowDown}');
    const grid = within(dlg).getByRole('group', { name: 'Smileys & Emotion' });
    const n = grid.querySelectorAll('[data-idx]').length;
    await userEvent.keyboard('{PageDown}');
    const at = Number((document.activeElement as HTMLElement).dataset.idx);
    // a whole number of rows further down (8 columns when the layout is not measured)
    expect(at).toBeGreaterThan(0);
    expect(at === n - 1 || at % 8 === 0).toBe(true);
    await userEvent.keyboard('{PageUp}');
    expect(grid.querySelector('[data-idx="0"]')).toHaveFocus();
  });

  it('Escape gives the focus back to the input; a click elsewhere leaves it where it went', async () => {
    await boot();
    await openPicker();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(input()).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Emoji' }));
    await screen.findByRole('dialog', { name: 'Emoji picker' });
    const history = screen.getByRole('button', { name: 'Open history' });
    fireEvent.mouseDown(history);
    history.focus();
    expect(screen.queryByRole('dialog', { name: 'Emoji picker' })).toBeNull();
    await new Promise((r) => setTimeout(r, 10));
    expect(history).toHaveFocus();
  });
});

describe('speech to text in the input bar', () => {
  const available = (e: MockEngine): void => {
    e.speech = {
      ...e.speech,
      available: true,
      compiled: true,
      backend: 'apple',
      onDevice: true,
      why: '',
      state: 'ready',
    };
  };

  it('without a recogniser there is no microphone button and /speech says why, never sent', async () => {
    const e = await boot();
    expect(screen.queryByRole('button', { name: 'Speak a command' })).toBeNull();
    await userEvent.click(input());
    await userEvent.type(input(), '/speech{Enter}');
    expect(sent(e)).toEqual([]);
    expect(useUi.getState().toasts.at(-1)?.text).toMatch(/not available in this build/);
  });

  it('a click toggles listening: red button, Listening, the tab mark and the window title', async () => {
    const e = await boot(available);
    const mic = await screen.findByRole('button', { name: 'Speak a command' });
    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(mic, { button: 0, pointerId: 1 });
    await waitFor(() =>
      expect(e.speechCalls).toContainEqual({
        op: 'start',
        session: fg(),
        route: 'input',
        mode: 'continuous',
      }),
    );
    const stop = await screen.findByRole('button', { name: 'Stop listening' });
    expect(stop).toHaveClass('on');
    expect(stop).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Listening', { selector: '.listening' })).toHaveAttribute('role', 'status');
    expect(screen.getByRole('img', { name: 'listening' })).toBeInTheDocument();
    expect(document.title).toMatch(/ \(listening\)$/);
    fireEvent.pointerDown(stop, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(stop, { button: 0, pointerId: 1 });
    await waitFor(() => expect(e.speechCalls.at(-1)).toEqual({ op: 'stop', session: fg() }));
    await screen.findByRole('button', { name: 'Speak a command' });
    expect(document.title).not.toMatch(/listening/);
  });

  it('the talk key: hold is push to talk, a tap toggles', async () => {
    const e = await boot(available);
    await screen.findByRole('button', { name: 'Speak a command' });
    fireEvent.keyDown(window, { key: 'F8' });
    await new Promise((r) => setTimeout(r, 350));
    fireEvent.keyUp(window, { key: 'F8' });
    await waitFor(() =>
      expect(e.speechCalls.map((c) => `${c.op}:${c.mode ?? ''}`)).toEqual(['start:ptt', 'stop:']),
    );
    fireEvent.keyDown(window, { key: 'F8' });
    fireEvent.keyUp(window, { key: 'F8' });
    await waitFor(() => expect(e.speechCalls.at(-1)).toMatchObject({ op: 'start', mode: 'continuous' }));
  });

  it('partial text shows greyed; a result goes in at the cursor and is never sent; route send only clears it', async () => {
    const e = await boot(available);
    await screen.findByRole('button', { name: 'Speak a command' });
    act(() => e.emitSpeech({ kind: 'partial', session: fg(), text: 'go nor', user: true }));
    expect(input()).toHaveAttribute('placeholder', 'go nor');
    act(() => e.emitSpeech({ kind: 'result', session: fg(), text: 'go north', route: 'input', user: true }));
    expect(input()).toHaveValue('go north');
    expect(input()).not.toHaveAttribute('placeholder');
    expect(sent(e)).toEqual([]);
    act(() => e.emitSpeech({ kind: 'partial', session: fg(), text: 'look', user: true }));
    expect(screen.getByTitle('What you are saying')).toHaveTextContent('look');
    act(() => e.emitSpeech({ kind: 'result', session: fg(), text: 'look', route: 'send', user: true }));
    expect(screen.queryByTitle('What you are saying')).toBeNull();
    expect(input()).toHaveValue('go north');
    // a script's own capture is not the input bar's
    act(() => e.emitSpeech({ kind: 'result', session: fg(), text: 'secret', route: 'input', user: false }));
    expect(input()).toHaveValue('go north');
  });

  it('/speech on, off and cancel drive the microphone and are never sent', async () => {
    const e = await boot(available);
    await userEvent.click(input());
    await userEvent.type(input(), '/speech on{Enter}');
    await waitFor(() => expect(e.speechCalls.at(-1)).toMatchObject({ op: 'start', mode: 'continuous' }));
    await userEvent.type(input(), '/speech cancel{Enter}');
    await waitFor(() => expect(e.speechCalls.at(-1)).toMatchObject({ op: 'cancel' }));
    await userEvent.type(input(), '/speech off{Enter}');
    await waitFor(() => expect(e.speechCalls.at(-1)).toMatchObject({ op: 'stop' }));
    await userEvent.type(input(), '/speech{Enter}');
    expect(useUi.getState().toasts.at(-1)?.text).toMatch(/^Speech to text \(apple, on this computer\)/);
    expect(sent(e)).toEqual([]);
  });

  it('the consent question: Allow tells the engine and the settings', async () => {
    const e = await boot(available);
    act(() => e.emitSpeech({ kind: 'consent', session: fg() }));
    const dlg = await screen.findByRole('dialog', { name: 'Use the microphone?' });
    expect(dlg).toHaveTextContent(
      'WaypointMU will listen to your microphone and turn what you say into text on this computer. Nothing you say is sent anywhere.',
    );
    await userEvent.click(within(dlg).getByRole('button', { name: 'Allow' }));
    expect(e.speechCalls).toContainEqual({ op: 'consent', allow: true });
    expect(useSettings.getState().settings.speechConsent).toBe(true);
    expect(useSpeech.getState().asking).toBe(false);
  });

  it('errors show a toast', async () => {
    const e = await boot(available);
    act(() => e.emitSpeech({ kind: 'error', session: fg(), text: 'no on-device model for this language' }));
    expect(useUi.getState().toasts.at(-1)).toMatchObject({
      level: 'error',
      text: 'Speech to text: no on-device model for this language',
    });
  });
});

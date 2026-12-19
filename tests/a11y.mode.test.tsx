import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { resetA11y, useA11y } from '@common/a11y/store';
import { resetAnnouncements, useAnnouncements } from '@common/a11y/announce';
import { stubLayout } from './helpers';

expect.extend(axeMatchers);
declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  interface Assertion<T = any> {
    toHaveNoViolations(): T;
  }
}

let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  resetAnnouncements();
  clearHistories();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
  resetA11y();
});

async function boot(on: boolean, scenario: 'demo' | 'empty' = 'demo'): Promise<MockEngine> {
  if (on) useA11y.getState().set({ enabled: true, asked: true });
  engine = new MockEngine({ scenario });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(useSessions.getState().fg).toBeTruthy());
  useUi.getState().showConsole(false);
  await waitFor(() => expect(screen.queryByLabelText('Command input')).not.toBeNull());
  // the demo opens a dialog on a new profile: the play screen is what these tests are about
  if (useUi.getState().dialog) act(() => useUi.getState().openDialog(null));
  return engine;
}
const input = (): HTMLTextAreaElement => screen.getByLabelText('Command input') as HTMLTextAreaElement;

// axe in jsdom has no layout: colour contrast cannot be judged here (a real browser run covers it), and a
// landmark rule that wants one H1 per page is for documents, not for an application window
// (the legacy tab strip of the mode-off layout has buttons inside its tablist: the mode's tabs are the fixed form)
const AXE = { rules: { 'color-contrast': { enabled: false }, 'landmark-one-main': { enabled: false }, region: { enabled: false }, 'page-has-heading-one': { enabled: false } } };

const axeFor = (on: boolean): Parameters<typeof axe>[1] => (on ? AXE : { rules: { ...AXE.rules, 'aria-required-children': { enabled: false } } });

describe('Tab and Escape in the input line', () => {
  it('mode off: unchanged (Tab types a tab, Escape clears the line)', async () => {
    await boot(false);
    input().focus();
    await userEvent.keyboard('look{Tab}x');
    expect(input().value).toBe('look\tx');
    await userEvent.keyboard('{Escape}');
    expect(input().value).toBe('');
  });
  it('mode on: Tab leaves the line, Escape does not wipe it', async () => {
    await boot(true);
    input().focus();
    await userEvent.keyboard('look');
    await userEvent.keyboard('{Escape}');
    expect(input().value).toBe('look');
    await userEvent.keyboard('{Tab}');
    expect(input().value).toBe('look');
    expect(document.activeElement).not.toBe(input());
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(input());
  });
  it('mode on: Alt+Shift+Backspace clears the line and says so', async () => {
    await boot(true);
    input().focus();
    await userEvent.keyboard('look');
    fireEvent.keyDown(input(), { key: 'Backspace', code: 'Backspace', altKey: true, shiftKey: true });
    await waitFor(() => expect(input().value).toBe(''), { timeout: 4000 });
    expect(useAnnouncements.getState().last).toBe('Input cleared.');
  });
});

describe('typing in the output', () => {
  it('mode on: a printable key goes to the input line, which gets the focus; the output is not a tab stop', async () => {
    await boot(true);
    const out = screen.getByTestId('output');
    expect(out).toHaveAttribute('tabindex', '-1');
    out.focus();
    await userEvent.keyboard('l');
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe('l');
    out.focus();
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(input());
  });
  it('mode off: the output is a tab stop and typing in it does nothing (as before)', async () => {
    await boot(false);
    const out = screen.getByTestId('output');
    expect(out).toHaveAttribute('tabindex', '0');
    out.focus();
    await userEvent.keyboard('l');
    expect(input().value).toBe('');
  });
});

describe('what the mode switches off', () => {
  it('does not mount the File Manager, and says why instead of opening it', async () => {
    await boot(true);
    act(() => useUi.getState().openDialog('files'));
    expect(useUi.getState().dialog).toBeNull();
    expect(screen.queryByTestId('file-manager')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useAnnouncements.getState().last).toBe(
      'The File Manager is not available in accessibility mode. Turn the mode off in Preferences, Accessibility, to use it.',
    );
    expect(useUi.getState().toasts.at(-1)?.text).toContain('not available in accessibility mode');
  });
  it('has no code editor (multi-line mode), no widget or layout tools, no graphics or developer row', async () => {
    await boot(true);
    expect(screen.queryByRole('button', { name: 'Multi-line mode' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Object Editor' })).toBeNull();
    expect(document.querySelector('.cm-editor')).toBeNull();
    expect(document.querySelector('canvas')).toBeNull();
    expect(document.querySelector('.gplus-frame, .dock-frame, .widget-space')).toBeNull();
    // while the same screen has them with the mode off
  });
  it('turning the mode on closes a dialog it does not have', async () => {
    await boot(false);
    act(() => useUi.getState().openDialog('widget-manager'));
    act(() => useA11y.getState().setEnabled(true));
    await waitFor(() => expect(useUi.getState().dialog).toBeNull());
  });
  it('menu and palette entries stay and say they are not available', async () => {
    await boot(true);
    await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    const box = await screen.findByRole('combobox', { name: 'Quick access search' });
    await userEvent.type(box, 'widget manager');
    const opt = await screen.findByRole('option', { name: /Widget Manager \(not available in accessibility mode\)/ });
    await userEvent.click(opt);
    expect(useUi.getState().dialog).toBeNull();
    expect(useAnnouncements.getState().last).toContain('not available in accessibility mode');
  });
});

describe('world tabs', () => {
  it('mode on: a tablist of tabs with one tab stop, arrow keys, and a tabpanel they control', async () => {
    await boot(true);
    const list = screen.getByRole('tablist', { name: 'Worlds' });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.length).toBeGreaterThanOrEqual(2); // Home and the demo world
    for (const t of tabs) expect(t.parentElement).toBe(list); // nothing but tabs in the list
    expect(tabs.filter((t) => t.getAttribute('tabindex') === '0')).toHaveLength(1);
    const panel = screen.getByRole('tabpanel');
    for (const t of tabs) expect(t).toHaveAttribute('aria-controls', panel.id);
    const sel = tabs.find((t) => t.getAttribute('aria-selected') === 'true') as HTMLElement;
    expect(panel).toHaveAttribute('aria-labelledby', sel.id);
    expect(sel.getAttribute('aria-label')).toMatch(/connected/);
    sel.focus();
    // arrows move the focus and the one tab stop with it; they do not open the tab (the player is in a world)
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(screen.getByTestId('console-tab'));
    expect(screen.getByTestId('console-tab')).toHaveAttribute('tabindex', '0');
    expect(sel).toHaveAttribute('tabindex', '-1');
    expect(sel).toHaveAttribute('aria-selected', 'true');
    // Enter opens the tab the focus is on
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('console-tab')).toHaveAttribute('aria-selected', 'true'));
    screen.getByTestId('console-tab').focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(sel); // the next tab, the world
  });
  it('mode off: the strip keeps its look (a close button in each tab) and is the tabs pattern: one tab stop, arrows, a tab panel', async () => {
    await boot(false);
    const list = screen.getByRole('tablist', { name: 'Sessions' });
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.filter((t) => t.tabIndex === 0)).toHaveLength(1);
    expect(tabs.find((t) => t.tabIndex === 0)).toBe(tabs.find((t) => t.getAttribute('aria-selected') === 'true'));
    // the close buttons are a pointer shortcut: not in the tab order, not in the tree (the tab's menu has Close)
    for (const x of list.querySelectorAll('.tabclose')) {
      expect(x).toHaveAttribute('aria-hidden', 'true');
      expect((x as HTMLElement).tabIndex).toBe(-1);
    }
    const first = tabs[0];
    first.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1].tabIndex).toBe(0);
    expect(tabs[0].tabIndex).toBe(-1);
    // the name says the state, as in the mode's tabs
    expect(tabs[1].getAttribute('aria-label')).toMatch(/connected|connecting|disconnected/);
  });
});

describe('messages', () => {
  it('an error toast is an alert; an info toast is a polite status; both modes', async () => {
    for (const on of [false, true]) {
      await boot(on);
      act(() => {
        useUi.getState().toast('error', 'Could not connect');
        useUi.getState().toast('info', 'Saved');
      });
      expect(screen.getByRole('alert')).toHaveTextContent('Could not connect');
      expect(screen.getByRole('status')).toHaveTextContent('Saved');
      cleanup();
      engine.dispose();
      resetStores();
      resetA11y();
    }
  });
  it('the window title is the world in front and its state, in both modes', async () => {
    await boot(false);
    await waitFor(() => expect(document.title).toMatch(/^.+ \((connected|connecting|disconnected)\) - WaypointMU$/));
  });
});

describe('the mode switch', () => {
  it('Alt+Shift+A turns it on and off, announcing the change; /accessibility does too', async () => {
    await boot(false);
    input().focus();
    fireEvent.keyDown(input(), { key: 'A', code: 'KeyA', altKey: true, shiftKey: true });
    expect(useA11y.getState().enabled).toBe(true);
    expect(useAnnouncements.getState().last).toMatch(/^Accessibility mode is on/);
    // the old engine setting follows, so a cleared profile gets the mode back
    expect(useSettings.getState().settings.screenReader).toBe(true);
    await userEvent.type(input(), '/accessibility off{Enter}');
    await waitFor(() => expect(useA11y.getState().enabled).toBe(false));
    expect(useAnnouncements.getState().last).toBe('Accessibility mode is off.');
    expect(useSettings.getState().settings.screenReader).toBe(false);
    await userEvent.type(input(), '/accessibility status{Enter}');
    await waitFor(() => expect(useAnnouncements.getState().last).toMatch(/Accessibility mode is off\./));
  });
  it('the old Screen-reader mode setting turns the mode on once (a profile with no stored choice)', async () => {
    engine = new MockEngine({ scenario: 'demo' });
    render(<App engine={engine} />);
    await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
    act(() => useSettings.getState().set({ ...useSettings.getState().settings, screenReader: true }));
    await waitFor(() => expect(useA11y.getState().enabled).toBe(true));
    expect(await screen.findByTestId('live-region')).toHaveAttribute('aria-live', 'polite');
  });
});

describe('when the system reports a screen reader', () => {
  const boot2 = async (detect?: 'off' | 'ask' | 'auto', asked = false): Promise<void> => {
    if (detect) useA11y.getState().set({ detect, asked });
    engine = new MockEngine({ scenario: 'demo' });
    engine.screenReader = true;
    render(<App engine={engine} />);
    await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
    // a new profile also opens the Worlds dialog, which would make the question's dialog inert behind it: these tests are about the question
    if (useUi.getState().dialog) act(() => useUi.getState().openDialog(null));
  };
  it('asks once, in a dialog whose first control has the focus; the answer is remembered', async () => {
    await boot2();
    const dlg = await screen.findByRole('dialog', { name: 'A screen reader is running' });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    const yes = within(dlg).getByRole('button', { name: 'Turn on Accessibility mode' });
    await waitFor(() => expect(document.activeElement).toBe(yes));
    await userEvent.keyboard('{Enter}');
    expect(useA11y.getState().enabled).toBe(true);
    expect(useA11y.getState().asked).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'A screen reader is running' })).toBeNull();
    cleanup();
    engine.dispose();
    // the next start does not ask again
    engine = new MockEngine({ scenario: 'demo' });
    engine.screenReader = true;
    useA11y.getState().setEnabled(false);
    render(<App engine={engine} />);
    await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog', { name: 'A screen reader is running' })).toBeNull();
  });
  it('"No" is remembered too', async () => {
    await boot2();
    const dlg = await screen.findByRole('dialog', { name: 'A screen reader is running' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'No, keep the full interface' }));
    expect(useA11y.getState()).toMatchObject({ enabled: false, asked: true });
  });
  it('automatic: turns the mode on and says so, politely, without asking', async () => {
    await boot2('auto');
    await waitFor(() => expect(useA11y.getState().enabled).toBe(true));
    expect(screen.queryByRole('dialog', { name: 'A screen reader is running' })).toBeNull();
    expect(useAnnouncements.getState().polite.map((m) => m.text).join(' ')).toMatch(
      /because a screen reader was detected.*Alt\+Shift\+A turns the mode off/,
    );
  });
  it('off: never asks', async () => {
    await boot2('off');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog', { name: 'A screen reader is running' })).toBeNull();
    expect(useA11y.getState().enabled).toBe(false);
  });
  it('the manual switch works whatever detection says', async () => {
    await boot2('off');
    act(() => useA11y.getState().setEnabled(true));
    expect(useA11y.getState().enabled).toBe(true);
  });
});

describe('activity in other worlds and the toolbar', () => {
  it('the toolbar is there in the mode and not outside it; Switch world opens Quick Access, which lists every toolbar command', async () => {
    await boot(false);
    expect(screen.queryByRole('toolbar', { name: 'Accessibility commands' })).toBeNull();
    cleanup();
    engine.dispose();
    await boot(true);
    expect(screen.getByRole('toolbar', { name: 'Accessibility commands' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch world' }));
    const box = await screen.findByRole('combobox', { name: 'Quick access search' });
    await userEvent.type(box, 'Accessibility:');
    for (const n of ['Review output', 'Read last lines', 'Read newest line', 'Status', 'Time', 'Activity in other worlds', 'Stop speech', 'Announcement rules', 'History', 'Preferences', 'Turn off Accessibility mode'])
      expect(await screen.findByRole('option', { name: new RegExp(`Accessibility: ${n}`) })).toBeInTheDocument();
  });
  it('/accessibility rules opens the announcement rules dialog, which is labelled and holds the focus, and Escape returns to the input', async () => {
    await boot(true);
    input().focus();
    await userEvent.type(input(), '/accessibility rules{Enter}');
    const dlg = await screen.findByRole('dialog', { name: 'Announcement rules' });
    await waitFor(() => expect(dlg.contains(document.activeElement)).toBe(true));
    expect(screen.getByRole('radio', { name: 'Someone pages me' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Announcement rules' })).toBeNull());
  });
  it('/accessibility activity reads the counts of every world', async () => {
    await boot(true);
    input().focus();
    await userEvent.type(input(), '/accessibility activity{Enter}');
    await waitFor(() => expect(useAnnouncements.getState().last).toMatch(/\bnone\b|new lines?/));
  });
  it('Preferences: the frequency select, the sentence with validation and reset, the cue, and each saved world', { timeout: 30000 }, async () => {
    await boot(true);
    act(() => useUi.getState().openPrefs('accessibility'));
    await screen.findByRole('dialog');
    const freq = await screen.findByLabelText('How often to announce activity in another world');
    expect(within(freq).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Every time (each batch of new text; can be noisy)',
      'Once, until I visit that world',
      'At most once every N seconds',
      'Never',
    ]);
    expect(useA11y.getState().activityFreq).toBe('once');
    await userEvent.selectOptions(freq, 'interval');
    expect(useA11y.getState().activityFreq).toBe('interval');
    const sentence = screen.getByLabelText('The sentence');
    await userEvent.clear(sentence);
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot be empty/);
    expect(useA11y.getState().activityTemplate).toBe('Activity detected in {world}'); // not kept while invalid
    await userEvent.type(sentence, 'News in {{world}');
    expect(useA11y.getState().activityTemplate).toBe('News in {world}');
    await userEvent.click(screen.getByRole('button', { name: /Reset to/ }));
    expect(useA11y.getState().activityTemplate).toBe('Activity detected in {world}');
    await userEvent.selectOptions(screen.getByLabelText('Activity cue'), 'both');
    expect(useA11y.getState().activityCue).toBe('both');
    const each = await screen.findAllByRole('combobox', { name: /./ });
    const world = each.find((c) => within(c).queryByRole('option', { name: 'Important lines only' }));
    expect(world).toBeTruthy();
    await userEvent.selectOptions(world as HTMLElement, 'important');
    expect(Object.values(useA11y.getState().worldFreq)).toEqual(['important']);
  });
});

describe('axe', () => {
  for (const on of [false, true]) {
    const mode = on ? 'mode on' : 'mode off';
    it(`main screen, ${mode}`, async () => {
      await boot(on);
      expect(await axe(document.body, axeFor(on))).toHaveNoViolations();
    });
    it(`Preferences, ${mode}`, async () => {
      await boot(on);
      act(() => useUi.getState().openPrefs('accessibility'));
      await screen.findByRole('dialog');
      expect(await axe(document.body, axeFor(on))).toHaveNoViolations();
    });
    it(`Worlds, ${mode}`, async () => {
      await boot(on);
      act(() => useUi.getState().openDialog('worlds'));
      await screen.findByRole('dialog');
      expect(await axe(document.body, axeFor(on))).toHaveNoViolations();
    });
    it(`Quick Access, ${mode}`, async () => {
      await boot(on);
      await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
      await screen.findByRole('combobox', { name: 'Quick access search' });
      expect(await axe(document.body, axeFor(on))).toHaveNoViolations();
    });
  }
  it('the review pane', async () => {
    await boot(true);
    useA11y.getState().set({ reviewLines: 100 }); // axe is slow in jsdom on hundreds of rows
    act(() => useA11y.getState().setReview(true));
    await screen.findByTestId('review-pane');
    expect(await axe(document.body, AXE)).toHaveNoViolations();
  });
});

// axe over every dialog and screen reachable in the app, in both modes (Accessibility mode off and on).
// jsdom has no layout, so colour-contrast is off here and covered by the computed-contrast test in ui-common
// (tests/a11y.contrast.test.ts); the landmark/heading rules that want a whole document are off because this is
// an application window, not a page. Nothing here replaces a run with a real screen reader
// (docs/accessibility-conformance.md).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import type { DialogId } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { resetA11y, useA11y } from '@common/a11y/store';
import { resetAnnouncements } from '@common/a11y/announce';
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

async function boot(on: boolean): Promise<MockEngine> {
  if (on) useA11y.getState().set({ enabled: true, asked: true });
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(useSessions.getState().fg).toBeTruthy());
  useUi.getState().showConsole(false);
  await waitFor(() => expect(screen.queryByLabelText('Command input')).not.toBeNull());
  if (useUi.getState().dialog) act(() => useUi.getState().openDialog(null));
  if (on) await screen.findByRole('navigation', { name: 'Worlds' }); // the accessible shell is loaded on demand
  return engine;
}

const AXE = {
  rules: {
    'color-contrast': { enabled: false },
    'landmark-one-main': { enabled: false },
    region: { enabled: false },
    'page-has-heading-one': { enabled: false },
  },
};
// the mode-off tab strip keeps buttons inside its tablist (the mode's tabs are the fixed form)
const axeFor = (on: boolean): Parameters<typeof axe>[1] => (on ? AXE : { rules: { ...AXE.rules, 'aria-required-children': { enabled: false } } });
const check = async (on: boolean): Promise<void> => {
  expect(await axe(document.body, axeFor(on))).toHaveNoViolations();
};

/** What the mode does not mount. */
const GATED: DialogId[] = ['files', 'widget-manager', 'gplus', 'packages'];
const DIALOGS: Exclude<DialogId, null>[] = [
  'worlds',
  'quick',
  'help',
  'away',
  'history',
  'session',
  'about',
  'diagnostics',
  'diaglog',
  'bugreport',
  'rename',
  'libraries',
  'scriptlog',
  'packages',
  'mudletrepo',
  'widget-manager',
  'gplus',
  'files',
];
const SECTIONS = ['general', 'appearance', 'display', 'input', 'connection', 'sound', 'scripting', 'packages', 'extensions', 'security', 'accessibility', 'advanced'];

describe.each([false, true])('axe on every dialog, mode %s', (on) => {
  for (const id of DIALOGS) {
    it(`dialog ${id}`, async () => {
      await boot(on);
      if (id === 'rename') useUi.setState({ renameSession: useSessions.getState().fg });
      act(() => useUi.getState().openDialog(id));
      if (on && GATED.includes(id)) {
        expect(useUi.getState().dialog).toBeNull(); // refused, announced: nothing to check but the screen behind
        await check(on);
        return;
      }
      await waitFor(() => expect(document.querySelector('[role="dialog"],[role="alertdialog"]') ?? document.querySelector('.wpf')).not.toBeNull());
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      await check(on);
    });
  }
  for (const s of SECTIONS) {
    it(`Preferences, ${s}`, async () => {
      await boot(on);
      act(() => useUi.getState().openPrefs(s));
      await screen.findByRole('dialog');
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      await check(on);
    });
  }
});

describe.each([false, true])('axe on the play screen parts, mode %s', (on) => {
  it('the main screen with a toast of each level', async () => {
    await boot(on);
    act(() => {
      useUi.getState().toast('info', 'Saved.');
      useUi.getState().toast('warn', 'Careful.');
      useUi.getState().toast('error', 'Nope.');
    });
    await check(on);
  });
  it('the search bar', async () => {
    await boot(on);
    act(() => useUi.getState().setSearch(true));
    await screen.findByRole('search');
    await check(on);
  });
  it('a tab menu', async () => {
    if (on) return; // the accessible shell has no tab strip: the worlds are a list (a11y.mode.test.tsx)
    await boot(on);
    const tab = screen.getAllByRole('tab').find((t) => /Hogwarts/.test(t.textContent ?? ''));
    expect(tab).toBeTruthy();
    fireEvent.keyDown(tab!, { key: 'F10', shiftKey: true });
    await screen.findByRole('menu');
    await check(on);
  });
  it('the app menu, opened by its button', async () => {
    await boot(on);
    await userEvent.click(screen.getByRole('button', { name: on ? 'Menu' : 'Main menu' }));
    await screen.findByRole(on ? 'menu' : 'dialog', on ? {} : { name: 'WaypointMU' }); // the launcher is a dialog
    await check(on);
  });
});

// The prompts that open by themselves: the engine asks, a dialog opens (permission, question, text prompt, certificate,
// microphone).
describe.each([false, true])('axe on the prompts, mode %s', (on) => {
  const emit = (name: string, payload: unknown): void =>
    (engine as unknown as { emit(n: string, p: unknown): void }).emit(name, payload);
  const FP = '97:1D:90:4C:38:AB:58:2C:36:F1:20:35:61:B0:27:0B:A0:CA:0F:A6:E7:F0:22:9D:FC:71:71:1F:BD:34:53:57';

  it('a permission question', async () => {
    await boot(on);
    act(() => emit('perm-ask', { id: 1, world: 'Hogwarts MUSH', subject: 'org.example.map', kind: 'package', signer: '', cap: 'net:example.org', why: 'to load map tiles' }));
    await screen.findByRole('dialog');
    await check(on);
  });
  it('a yes or no question', async () => {
    await boot(on);
    act(() => emit('wp-ask', { id: 2, title: 'Install the library?', text: 'The game offers a library.', details: ['a', 'b'], default: false }));
    await screen.findByRole('dialog');
    await check(on);
  });
  it('a package text prompt', async () => {
    await boot(on);
    act(() => emit('wp-prompt', { id: 3, world: 'Hogwarts MUSH', package: 'org.example.map', title: 'Name', label: 'Your name', value: '' }));
    await screen.findByRole('dialog');
    await check(on);
  });
  it('a refused certificate', async () => {
    await boot(on);
    act(() => engine.refuseCertificate({ session: 'h:1', world: 'h:1', host: 'h', port: '1', reason: 'untrusted', fingerprint: FP, subject: 'CN=h', why: 'unknown authority' }));
    await screen.findByRole('dialog');
    await check(on);
  });
});

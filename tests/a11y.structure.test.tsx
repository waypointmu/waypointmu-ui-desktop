// What axe does not check, over every dialog in both modes: a labelled modal whose label is a heading, the page behind it
// inert and hidden from assistive technology, focus moving in and coming back, Escape closing it, no positive tabindex, no
// duplicate ids, and every id reference (labelledby, describedby, controls, owns, activedescendant) pointing at something.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import type { DialogId } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { resetA11y, useA11y } from '@common/a11y/store';
import { resetAnnouncements, useAnnouncements } from '@common/a11y/announce';
import { stubLayout } from './helpers';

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

async function boot(on: boolean): Promise<void> {
  if (on) useA11y.getState().set({ enabled: true, asked: true });
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await waitFor(() => expect(useSessions.getState().fg).toBeTruthy());
  useUi.getState().showConsole(false);
  await waitFor(() => expect(screen.queryByLabelText('Command input')).not.toBeNull());
  if (useUi.getState().dialog) act(() => useUi.getState().openDialog(null));
  if (on) await screen.findByRole('navigation', { name: 'Worlds' }); // the accessible shell is loaded on demand
}

const REFS = ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'aria-errormessage', 'aria-details'];
/** Problems of the whole document that no dialog or screen should have. */
export function documentProblems(): string[] {
  const out: string[] = [];
  for (const el of document.querySelectorAll('[tabindex]')) {
    if (Number(el.getAttribute('tabindex')) > 0) out.push(`positive tabindex on <${el.tagName.toLowerCase()} ${el.className}>`);
  }
  const seen = new Set<string>();
  for (const el of document.querySelectorAll('[id]')) {
    if (seen.has(el.id)) out.push(`duplicate id "${el.id}"`);
    seen.add(el.id);
  }
  for (const attr of REFS) {
    for (const el of document.querySelectorAll(`[${attr}]`)) {
      for (const id of (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean)) {
        // a combobox's list is only there while it is open: its reference may dangle then (aria-controls)
        if (!document.getElementById(id) && !(attr === 'aria-controls' && el.getAttribute('aria-expanded') === 'false'))
          out.push(`${attr}="${id}" on <${el.tagName.toLowerCase()} ${el.className}> points at nothing`);
      }
    }
  }
  return out;
}

const DIALOGS: Exclude<DialogId, null>[] = ['worlds', 'quick', 'help', 'away', 'history', 'session', 'about', 'diagnostics', 'diaglog', 'bugreport', 'libraries', 'scriptlog', 'packages', 'mudletrepo'];

describe.each([false, true])('dialog structure, mode %s', (on) => {
  for (const id of DIALOGS) {
    it(`${id}: labelled by a heading, modal, background inert, focus in, Escape out and back`, async () => {
      await boot(on);
      const input = screen.getByLabelText('Command input') as HTMLElement;
      input.focus();
      if (on && id === 'packages') {
        // the Package Manager is not part of the mode: nothing opens, one plain line is said
        act(() => useUi.getState().openDialog(id));
        expect(useUi.getState().dialog).toBeNull();
        expect(useAnnouncements.getState().last).toBe('The Package Manager is not part of Accessibility mode.');
        return;
      }
      act(() => useUi.getState().openDialog(id));
      const dlg = await screen.findByRole('dialog');
      await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
      expect(dlg.getAttribute('aria-modal')).toBe('true');
      const label = dlg.getAttribute('aria-labelledby');
      if (label) {
        const h = document.getElementById(label)!;
        expect(h, 'the label element').toBeTruthy();
        // a dialog's title is a heading (Quick Access is a search box: its label is the box itself)
        expect(/^H[1-6]$/.test(h.tagName), `${id}: label is <${h.tagName.toLowerCase()}>`).toBe(true);
      } else {
        expect(dlg.getAttribute('aria-label'), 'a name').toBeTruthy();
      }
      expect(dlg.contains(document.activeElement), 'focus is inside').toBe(true);
      // the page behind: no direct child of .app that does not hold the dialog is reachable
      const app = dlg.closest('.app');
      if (app) {
        for (const c of app.children) {
          if (c.contains(dlg) || c.classList.contains('toasts') || c.classList.contains('sr-only')) continue;
          expect(c.hasAttribute('inert'), `${id}: <${c.tagName.toLowerCase()} ${c.className}> inert`).toBe(true);
          expect(c.getAttribute('aria-hidden')).toBe('true');
        }
      }
      expect(documentProblems()).toEqual([]);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(useUi.getState().dialog).toBeNull());
      expect(document.querySelectorAll('[inert]').length).toBe(0);
      expect(document.activeElement === input || document.activeElement?.closest('.inputline'), 'focus back at the input line').toBeTruthy();
    });
  }
  it('the play screen has no id or tabindex problems', async () => {
    await boot(on);
    expect(documentProblems()).toEqual([]);
  });
});

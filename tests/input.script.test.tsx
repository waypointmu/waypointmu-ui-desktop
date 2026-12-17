import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { clearDrafts } from '@common/lib/drafts';
import { stubLayout } from './helpers';

// Scripts reach the input box (wpmu.input, Mudlet's printCmdLine / getCmdLine): the window reports
// what it holds, and puts in what a script sets.
let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  clearHistories();
  clearDrafts();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  restore();
});

const input = (): HTMLTextAreaElement => screen.getByLabelText('Command input');

describe('the input box as scripts see it', () => {
  it('reports what is typed and shows what a script sets', async () => {
    engine = new MockEngine({ scenario: 'demo' });
    render(<App engine={engine} />);
    await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
    await screen.findByLabelText('Command input');
    act(() => useUi.getState().openDialog(null));
    const fg = useSessions.getState().fg ?? '';
    await userEvent.click(input());
    await userEvent.type(input(), 'look');
    await waitFor(() => expect(engine.inputTexts[fg]).toBe('look'));

    act(() => engine.scriptSetsInput(fg, 'say hello', true));
    await waitFor(() => expect(input()).toHaveValue('say hello'));
    await waitFor(() => expect(engine.inputTexts[fg]).toBe('say hello'));

    // another world's text is not put here
    act(() => engine.scriptSetsInput('no-such-world', 'elsewhere'));
    expect(input()).toHaveValue('say hello');
  });
});

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { clearHistories } from '@common/state/history';
import { clearDrafts } from '@common/lib/drafts';
import { insertIntoInput } from '@common/help/command';
import { requestHistoryEntry } from '@common/lib/inputevents';
import { setTfBindings } from '@common/lib/tfkeys';
import { clearEntered, LineProvenance } from '@common/lib/provenance';
import { stubLayout } from './helpers';

// A line is the player's own (engine.inputTyped) only when nothing else wrote any of it.
let restore: () => void;
let engine: MockEngine;
beforeEach(() => {
  restore = stubLayout();
  resetStores();
  clearHistories();
  clearDrafts();
  clearEntered();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  engine?.dispose();
  setTfBindings([]);
  restore();
});

const CMD = '/package developer on';
const input = (): HTMLTextAreaElement => screen.getByLabelText('Command input');

async function boot(): Promise<string> {
  engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  await screen.findByLabelText('Command input');
  act(() => useUi.getState().openDialog(null));
  await userEvent.click(input());
  return useSessions.getState().fg ?? '';
}

const script = async (fg: string, text: string, select = false): Promise<void> => {
  act(() => engine.scriptSetsInput(fg, text, select));
  await waitFor(() => expect(input()).toHaveValue(text));
};

const sentLast = async (text: string): Promise<void> => {
  await waitFor(() => expect(engine.sent.at(-1)?.text).toBe(text));
};

describe('who wrote the input line', () => {
  it('is the player when they typed, edited, pasted or recalled it', async () => {
    await boot();
    await userEvent.type(input(), `${CMD}{Enter}`);
    await sentLast(CMD);
    await userEvent.type(input(), '/package developer ox{Backspace}n{Enter}');
    await userEvent.paste(CMD);
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(engine.typedLines).toEqual([CMD, CMD, CMD, CMD]));
  });

  it('is not when a script set, extended or selected it', async () => {
    const fg = await boot();
    await script(fg, CMD);
    await userEvent.keyboard('{Enter}');
    await sentLast(CMD); // it still runs: the engine refuses the gated command and says why
    await script(fg, '/package developer ');
    await userEvent.type(input(), 'on{Enter}');
    await userEvent.type(input(), 'look');
    await script(fg, CMD);
    await userEvent.keyboard('{Enter}');
    await script(fg, CMD);
    await userEvent.keyboard('{Backspace}n{Enter}');
    // a line the player entered this way is not theirs when recalled either
    await userEvent.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => expect(engine.sent.length).toBeGreaterThanOrEqual(5));
    expect(engine.typedLines).toEqual([]);
  });

  it('is not when a link, the help, the history of a script or a bound key wrote it', async () => {
    const fg = await boot();
    act(() => void insertIntoInput(CMD)); // an MXP prompt link, the help's "Insert into input"
    await waitFor(() => expect(input()).toHaveValue(CMD));
    await userEvent.keyboard('{Enter}');
    act(() => void requestHistoryEntry(fg, CMD, true));
    act(() => void requestHistoryEntry(fg, CMD, false));
    await waitFor(() => expect(input()).toHaveValue(CMD));
    await userEvent.keyboard('{Enter}');
    setTfBindings(['^G']);
    engine.tfKey = async () => ({ handled: true, text: CMD, cursor: CMD.length });
    await userEvent.keyboard('{Control>}g{/Control}');
    await waitFor(() => expect(input()).toHaveValue(CMD));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(engine.sent.length).toBeGreaterThanOrEqual(4));
    expect(engine.typedLines).toEqual([]);
    // once empty, the line is the player's again
    await userEvent.type(input(), `${CMD}{Enter}`);
    await waitFor(() => expect(engine.typedLines).toEqual([CMD]));
  });

  it('keeps ordinary use of the line working', async () => {
    const fg = await boot();
    await script(fg, 'say hello');
    await userEvent.keyboard('{Enter}');
    await sentLast('say hello');
  });

  it('judges bound keys by what they did', () => {
    const p = new LineProvenance();
    p.edit('', 'abc');
    p.bound('^H', true, 'abc', 'ab');
    expect(p.isMine('ab')).toBe(true);
    p.bound('^G', true, 'ab', 'abz');
    expect(p.isMine('abz')).toBe(false);
    p.edit('abz', 'abzq');
    expect(p.isMine('abzq')).toBe(false);
  });
});

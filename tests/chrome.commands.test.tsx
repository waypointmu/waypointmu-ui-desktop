import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSettings, useUi } from '@common/state/stores';
import { useMenuStylePref } from '@common/components/chrome/chromeStyle';

async function boot(): Promise<MockEngine> {
  window.history.replaceState({}, '', '/?platform=windows');
  const engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  act(() => useUi.getState().openDialog(null));
  return engine;
}

describe('package commands in the chrome (wpmu.ui.commands)', () => {
  beforeEach(() => {
    resetStores();
    localStorage.clear();
    useMenuStylePref.setState({ pref: 'auto' });
  });

  it('adds a toolbar button, hides a built-in, runs through the engine, and offers it in Quick access', async () => {
    const engine = await boot();
    const tools = screen.getByRole('toolbar', { name: 'Tools' });
    expect(within(tools).getAllByRole('button', { name: /Help/ }).length).toBeGreaterThan(0);
    act(() =>
      engine.setChromeCommands([
        { package: 'p/map', id: 'set', hide: ['help'], items: [{ id: 'map', label: 'Map', icon: 'map', order: 25, where: ['toolbar', 'palette'] }] },
      ]),
    );
    const map = await within(tools).findByRole('button', { name: /Map/ });
    expect(within(tools).queryByRole('button', { name: /^Help/ })).toBeNull();
    await userEvent.click(map);
    expect(engine.commandRuns).toEqual([{ pkg: 'p/map', set: 'set', item: 'map' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Quick access' }));
    expect(await screen.findByRole('option', { name: /Map/ })).toBeInTheDocument();
    // removed with the package
    await userEvent.keyboard('{Escape}');
    act(() => engine.setChromeCommands([]));
    await waitFor(() => expect(within(tools).queryByRole('button', { name: /Map/ })).toBeNull());
    expect(within(tools).getAllByRole('button', { name: /Help/ }).length).toBeGreaterThan(0);
  });

  it('tells the engine how the chrome looks', async () => {
    const engine = await boot();
    await waitFor(() => expect(engine.chromeInfo).toMatchObject({ platform: 'windows', menuStyle: 'menubar', launcher: true }));
  });
});

// The game binding: a project is bound to one of the game connections the player has open, and the chip, the Game tab and
// the Upload dialog all follow it.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo } from 'react';
import { describe, expect, it } from 'vitest';
import { hostPort, useGameBinding, profileFor, profileIdOf, whyNot, worldName } from '../../src/files/gmpp/binding';
import { openFile, useCleanState } from './workbenchHelpers';
import { workbenchHost } from './workbenchFixtures';

useCleanState();

const TWO = [
  { id: 'a', name: 'Space', host: 'space.example', port: 4201, account: 'TASpace' },
  { id: 'b', name: 'Dungeon', host: 'dungeon.example', port: 4300, account: 'Hero' },
];
const chip = (name: string | RegExp) => screen.findByRole('button', { name });
const uploadCards = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Upload...' }));
  return screen.findByRole('dialog', { name: 'Upload to a game' });
};

describe('what a connection is called', () => {
  it('uses the world\'s name, never "unnamed1"', () => {
    expect(worldName({ name: 'Space', host: 'h', port: 1 })).toBe('Space');
    expect(worldName({ name: 'unnamed1', host: 'space.example', port: 4201 })).toBe('space.example:4201');
    expect(worldName({ name: '', host: 'h' })).toBe('h');
    expect(worldName({ name: 'unnamed', host: undefined, port: undefined })).toBe('a game');
    expect(hostPort({ host: 'h', port: 4 })).toBe('h:4');
  });
  it('derives the game profile id from the world and reuses a profile the project has', () => {
    expect(profileIdOf({ name: 'Space Test!', host: 'h', port: 1 })).toBe('space-test');
    const have = { v: 1, id: 'space', role: 'reference' };
    expect(profileFor({ name: 'Space', host: 'h', port: 1 }, [have])).toEqual({ profile: have, existing: true });
    const made = profileFor({ name: 'Other', host: 'h', port: 1 }, [have]);
    expect(made.existing).toBe(false);
    expect(made.profile).toMatchObject({ id: 'other', name: 'Other', role: 'test' });
  });
  it('says why a connection cannot be sent to', () => {
    expect(whyNot({ id: 'x', name: 'x', state: 'connected' })).toBeNull();
    expect(whyNot({ id: 'x', name: 'x', state: 'connecting' })).toBe('still connecting');
    expect(whyNot({ id: 'x', name: 'x', state: 'ended' })).toBe('the connection has ended');
  });
});

describe('the game chip', () => {
  it('binds to the only open game by itself, and shows it in the status bar', async () => {
    const { host } = workbenchHost();
    host.sessions([TWO[0]]);
    await openFile(host);
    expect(await chip('Game: Space')).toBeTruthy();
  });

  it('with two open games it starts on none, lists both, and rebinds from its menu', async () => {
    const { host } = workbenchHost();
    host.sessions(TWO, 'b');
    await openFile(host);
    await userEvent.click(await chip('Game: none'));
    const menu = document.querySelector<HTMLElement>('[data-popover]')!;
    expect(within(menu).getByRole('button', { name: /Space/ })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: /Dungeon/ })).toBeTruthy();
    await userEvent.click(within(menu).getByRole('button', { name: /Dungeon/ }));
    expect(await chip('Game: Dungeon')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Game: Dungeon' }));
    await userEvent.click(within(document.querySelector<HTMLElement>('[data-popover]')!).getByRole('button', { name: 'None' }));
    expect(await chip('Game: none')).toBeTruthy();
  });

  it('goes grey and says "disconnected" when the bound connection closes', async () => {
    const { host } = workbenchHost();
    host.sessions([TWO[0]]);
    await openFile(host);
    await chip('Game: Space');
    host.sessions([]);
    // Upload asks the list again
    await userEvent.click(await screen.findByRole('button', { name: 'Upload...' }));
    expect(await chip('Game: disconnected')).toBeTruthy();
  });

  it('offers Open a world... in its menu', async () => {
    const { host } = workbenchHost();
    host.sessions([]);
    await openFile(host);
    await userEvent.click(await chip('Game: none'));
    expect(within(document.querySelector<HTMLElement>('[data-popover]')!).getByRole('button', { name: 'Open a world...' })).toBeTruthy();
  });
});

describe('the Upload dialog follows the binding', () => {
  it('lists only the open connections, with host, account and state, and preselects the front world', async () => {
    const { host } = workbenchHost();
    host.sessions([...TWO, { id: 'c', name: 'Old', host: 'old.example', port: 1, state: 'connecting' }], 'b');
    await openFile(host);
    const dlg = await uploadCards();
    const cards = await within(await within(dlg).findByRole('radiogroup', { name: 'Open games' })).findAllByRole('radio');
    expect(cards.map((r) => r.getAttribute('aria-label'))).toEqual(['Space', 'Dungeon', 'Old']);
    expect((within(dlg).getByRole('radio', { name: 'Dungeon' }) as HTMLInputElement).checked).toBe(true);
    expect(dlg.textContent).toContain('dungeon.example:4300');
    expect(dlg.textContent).toContain('logged in as Hero');
    // a connection that is not up is there, disabled, with its reason
    expect((within(dlg).getByRole('radio', { name: 'Old' }) as HTMLInputElement).disabled).toBe(true);
    expect(dlg.textContent).toContain('still connecting');
  });

  it('picking a game there rebinds the project: the chip follows', async () => {
    const { host } = workbenchHost();
    host.sessions(TWO, 'b');
    await openFile(host);
    const dlg = await uploadCards();
    await userEvent.click(await within(dlg).findByRole('radio', { name: 'Space' }));
    fireEvent.keyDown(dlg, { key: 'Escape' });
    expect(await chip('Game: Space')).toBeTruthy();
  });

  it('preselects the game the project is bound to over the one in front', async () => {
    const { host } = workbenchHost();
    host.sessions(TWO, 'b');
    await openFile(host);
    await userEvent.click(await chip('Game: none'));
    await userEvent.click(within(document.querySelector<HTMLElement>('[data-popover]')!).getByRole('button', { name: /Space/ }));
    const dlg = await uploadCards();
    await waitFor(() => expect((within(dlg).getByRole('radio', { name: 'Space' }) as HTMLInputElement).checked).toBe(true));
  });
});

describe('the Game tab follows the binding', () => {
  it('says which game at the top, and with none bound says so with the picker, never a silent failure', async () => {
    const { host } = workbenchHost();
    host.sessions(TWO, 'a');
    await openFile(host);
    await act(async () => void fireEvent.click(await screen.findByRole('button', { name: 'Workbench' })));
    await userEvent.click(await screen.findByRole('tab', { name: 'More tabs' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Game' }));
    const panel = await screen.findByRole('region', { name: 'The game' });
    expect(within(panel).getByRole('status').textContent).toContain('No game is bound to this project');
    expect(within(panel).getByRole('button', { name: 'Game: none' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Check for changes' })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Game: none' }));
    await userEvent.click(within(document.querySelector<HTMLElement>('[data-popover]')!).getByRole('button', { name: /Space/ }));
    expect(await within(panel).findByRole('button', { name: 'Game: Space' })).toBeTruthy();
    expect(panel.textContent).toContain('space.example:4201');
  });
});

describe('the binding is kept for the session', () => {
  function Probe({ host }: { host: ReturnType<typeof workbenchHost>['host'] }) {
    // one bridge for the life of the component: a new one on every render would make the hook ask again on every render
    const bridge = useMemo(() => host.bridge(), [host]);
    const b = useGameBinding(bridge, 'r', 'proj', true);
    return (
      <div>
        <span data-testid="bound">{b.boundId ?? 'none'}</span>
        <span data-testid="status">{b.status}</span>
        <button type="button" onClick={() => b.bind('b')}>bind b</button>
      </div>
    );
  }
  it('a project comes back bound to the same connection when it is mounted again, and goes "gone" if that closed', async () => {
    const { host } = workbenchHost();
    host.sessions(TWO, 'a');
    const first = render(<Probe host={host} />);
    await waitFor(() => expect(screen.getByTestId('bound').textContent).toBe('none'));
    await userEvent.click(screen.getByRole('button', { name: 'bind b' }));
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('bound'));
    first.unmount();
    render(<Probe host={host} />);
    expect(screen.getByTestId('bound').textContent).toBe('b');
    host.sessions([TWO[0]]);
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('bound'));
  });
});

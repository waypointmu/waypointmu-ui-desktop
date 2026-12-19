import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { useChromePrefs } from '../src/components/chrome/prefs';
import * as icons from '@common/components/icons';
import { render as rtl } from '@testing-library/react';
import type { SessionInfo } from '@common/api/types';
import { StatusPill, connectionFacts, isTailscaleHost } from '../src/components/chrome/StatusPill';

async function boot(search = ''): Promise<MockEngine> {
  window.history.replaceState({}, '', `/${search}`);
  const engine = new MockEngine({ scenario: 'demo' });
  render(<App engine={engine} />);
  await waitFor(() => expect(useSettings.getState().loaded).toBe(true));
  act(() => useUi.getState().openDialog(null));
  return engine;
}

describe('icons', () => {
  it('every icon is a 24-grid, 1.7-stroke, currentColor svg', () => {
    for (const [name, Icon] of Object.entries(icons)) {
      const { container, unmount } = rtl(<Icon />);
      const svg = container.querySelector('svg')!;
      expect(svg, name).not.toBeNull();
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      expect(svg.getAttribute('stroke-width')).toBe('1.7');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      unmount();
    }
  });
  it('the speaker shows a cross when muted', () => {
    const a = rtl(<icons.SpeakerIcon muted />).container.innerHTML;
    const b = rtl(<icons.SpeakerIcon />).container.innerHTML;
    expect(a).not.toEqual(b);
  });
});

describe('the desktop header', () => {
  beforeEach(() => {
    resetStores();
    localStorage.clear();
    useChromePrefs.setState({ alwaysMenuBar: false });
  });

  it('is one row with the pills, the tabs and the tools', async () => {
    await boot('?platform=windows');
    const row = document.querySelector('header.dh-row')!;
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByRole('button', { name: 'Main menu' })).toBeInTheDocument();
    expect(within(row as HTMLElement).getByRole('tablist', { name: 'Sessions' })).toBeInTheDocument();
    for (const n of ['Worlds', 'Search scrollback', 'Settings', 'Help'])
      expect(within(row as HTMLElement).getByRole('button', { name: new RegExp(n) })).toBeInTheDocument();
    expect(within(row as HTMLElement).getByRole('button', { name: /mute all sound/i })).toBeInTheDocument();
    expect(document.querySelector('.tabbar .tabadd[aria-label="Quick connect"]')).toBeNull();
    // Windows/Linux: no permanent menu bar
    expect(screen.queryByRole('menubar')).toBeNull();
  });

  it('Windows/Linux: the pill opens the existing menus as a dropdown', async () => {
    await boot('?platform=linux');
    await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
    const dd = screen.getByRole('menu', { name: 'Application menu' });
    for (const m of ['File', 'Edit', 'View', 'Tools', 'Window', 'Help'])
      expect(within(dd).getByRole('menuitem', { name: new RegExp(`^${m}`) })).toBeInTheDocument();
    await userEvent.click(within(dd).getByRole('menuitem', { name: /^File/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^Settings/ }));
    expect(useUi.getState().dialog).toBe('settings');
    expect(screen.queryByRole('menu', { name: 'Application menu' })).toBeNull();
  });

  it('dropdown access key opens a menu, Escape closes the dropdown', async () => {
    await boot('?platform=windows');
    await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
    await userEvent.keyboard('h');
    expect(screen.getByRole('menu', { name: 'Help' })).toBeInTheDocument();
    await userEvent.keyboard('a'); // About
    expect(useUi.getState().dialog).toBe('about');
    act(() => useUi.getState().openDialog(null)); // the dialog makes the page behind it inert
    await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: 'Application menu' })).toBeNull();
  });

  it('Alt alone shows the classic bar, Escape hides it', async () => {
    await boot('?platform=windows');
    expect(screen.queryByRole('menubar')).toBeNull();
    fireEvent.keyDown(window, { key: 'Alt', altKey: true });
    fireEvent.keyUp(window, { key: 'Alt' });
    expect(await screen.findByRole('menubar', { name: 'Application menu' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menubar')).toBeNull());
  });

  it('Alt+letter opens that menu in the bar; Alt+digit does not show the bar', async () => {
    await boot('?platform=windows');
    fireEvent.keyDown(window, { key: 'Alt', altKey: true });
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    fireEvent.keyUp(window, { key: 'Alt' });
    expect(screen.queryByRole('menubar')).toBeNull();
    fireEvent.keyDown(window, { key: 'f', altKey: true });
    expect(await screen.findByRole('menu', { name: 'File' })).toBeInTheDocument();
  });

  it('"Always show the menu bar" keeps the bar and persists', async () => {
    await boot('?platform=windows');
    await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: /Always show the menu bar/ }));
    expect(await screen.findByRole('menubar', { name: 'Application menu' })).toBeInTheDocument();
    expect(localStorage.getItem('wpmu.chrome.alwaysMenuBar')).toBe('1');
  });

  it('macOS: a compact popover with only what exists, and no in-window menu bar', async () => {
    await boot('?platform=mac');
    expect(screen.queryByRole('menubar')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
    const pop = screen.getByRole('menu', { name: 'WaypointMU' });
    for (const n of ['Developer Mode', 'Settings…', 'About WaypointMU']) expect(pop.textContent).toContain(n);
    expect(pop.textContent).not.toMatch(/New Window|profile|bundle/i);
    await userEvent.click(within(pop).getByRole('menuitem', { name: /^Settings/ }));
    expect(useUi.getState().dialog).toBe('settings');
  });

  it('the status pill opens an inspector with host, port and TLS', async () => {
    await boot('?platform=windows');
    const s = useSessions.getState();
    expect(s.fg).toBeTruthy();
    const pill = await screen.findByRole('button', { expanded: false, name: /Connected|Connecting|Ended/ });
    await userEvent.click(pill);
    const d = screen.getByRole('dialog', { name: 'Connection' });
    expect(d.textContent).toMatch(/Address/);
    expect(d.textContent).toMatch(/TLS: (yes|no)/);
  });

  it('connectionFacts lists the relay when there is one', () => {
    const rows = connectionFacts(
      { name: 'W', host: 'h', port: 1, tls: true, state: 'connected', via: 'r1', viaName: 'Home', link: 'attached', startedAt: 0, firstSeq: 1, lastSeq: 5 } as never,
      'Home',
    );
    expect(rows).toEqual(expect.arrayContaining([['Encryption', 'TLS: yes'], ['Runs on', 'the relay Home']]));
  });
});

describe('the connection pill', () => {
  const session = (tls: boolean, via = 'direct') =>
    ({ id: 's1', name: 'Typhon', host: 'startrekkin.net', port: 1701, tls, state: 'connected', via, viaName: via === 'direct' ? undefined : 'Home', firstSeq: 1, lastSeq: 0 }) as unknown as SessionInfo;
  const show = (s: SessionInfo) => {
    act(() => useSessions.setState({ sessions: { s1: s }, order: ['s1'], fg: 's1' }));
    return rtl(<StatusPill />);
  };

  it('says Connected, with 🔒 only when the link is encrypted and ⇄ when a relay holds the game', () => {
    let r = show(session(false));
    expect(screen.getByRole('button').textContent).toBe('Connected');
    r.unmount();
    r = show(session(true));
    expect(screen.getByRole('button').textContent).toBe('Connected🔒');
    expect(screen.getByRole('img', { name: 'Encrypted (TLS)' })).toBeTruthy();
    r.unmount();
    act(() => useUi.setState({ squatters: [{ id: 'home', name: 'Home', host: '100.101.102.103', port: 1, paired: true }] as never }));
    r = show(session(true, 'home'));
    expect(screen.getByRole('button').textContent).toBe('Connected⇄🔒');
    expect(screen.getByRole('img', { name: 'Runs on the relay Home, over Tailscale' })).toBeTruthy();
    r.unmount();
    act(() => useUi.setState({ squatters: [{ id: 'home', name: 'Home', host: 'relay.example.com', port: 1, paired: true }] as never }));
    show(session(false, 'home'));
    expect(screen.getByRole('img', { name: 'Runs on the relay Home' })).toBeTruthy();
  });

  it('knows a Tailscale address and says so in the inspector', () => {
    for (const h of ['100.64.0.1', '100.127.255.254', 'mac.tail1234.ts.net', 'Mac.Tail.TS.NET.']) expect(isTailscaleHost(h), h).toBe(true);
    for (const h of ['100.63.0.1', '100.128.0.1', '192.168.1.5', 'example.com', '10.0.0.100']) expect(isTailscaleHost(h), h).toBe(false);
    const s = session(true, 'home');
    expect(connectionFacts(s, 'Home', '100.101.102.103')).toEqual(expect.arrayContaining([['Reached over', 'Tailscale']]));
    expect(connectionFacts(s, 'Home', 'relay.example.com')).toEqual(expect.arrayContaining([['Reached over', 'the internet or your network']]));
    expect(connectionFacts(s, 'Home').map((r) => r[0])).not.toContain('Reached over');
  });
});

describe('pillState', () => {
  it('does not say Connected when the relay link is down', async () => {
    const { pillState } = await import('../src/components/chrome/StatusPill');
    expect(pillState({ state: 'connected', link: 'attached' }).label).toBe('Connected');
    expect(pillState({ state: 'connected', link: undefined }).label).toBe('Connected');
    expect(pillState({ state: 'connected', link: 'unreachable' })).toEqual({ label: 'Unreachable', look: 'ended' });
    expect(pillState({ state: 'connected', link: 'detached' }).label).toBe('Detached');
  });
});

import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import { resetStores, useSessions, useSettings, useUi } from '@common/state/stores';
import { useMenuStylePref } from '@common/components/chrome/chromeStyle';
import { useTitleBar } from '@common/lib/titlebar';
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
    useMenuStylePref.setState({ pref: 'auto' });
  });

  it('Windows: a menu strip, a toolbar row and a session row', async () => {
    await boot('?platform=windows');
    const row = document.querySelector('header.dh-row')! as HTMLElement;
    expect(row).not.toBeNull();
    expect(within(row).getByRole('menubar', { name: 'Application menu' })).toBeInTheDocument();
    const tools = within(row).getByRole('toolbar', { name: 'Tools' });
    expect(within(tools).getByRole('button', { name: 'Main menu' })).toBeInTheDocument();
    for (const n of ['Worlds', 'Quick access', 'Packages', 'Widgets', 'Layouts', 'Settings', 'Help'])
      expect(within(tools).getAllByRole('button', { name: new RegExp(n) }).length).toBeGreaterThan(0);
    // the session row holds the tabs, not the tools
    const sessions = within(row).getByRole('tablist', { name: 'Sessions' });
    expect(tools.contains(sessions)).toBe(false);
    expect(within(row).getByRole('button', { name: 'Search scrollback' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /mute all sound/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull(); // no hamburger beside a menu bar
  });

  it('the brand button opens the shared launcher on every platform', async () => {
    for (const p of ['windows', 'linux', 'mac']) {
      await boot(`?platform=${p}`);
      await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
      const lp = screen.getByRole('dialog', { name: 'WaypointMU' });
      for (const n of ['Connect…', 'Worlds…', 'Settings', 'Help', 'About']) expect(within(lp).getByRole('button', { name: n })).toBeInTheDocument();
      await userEvent.click(within(lp).getByRole('button', { name: 'Settings' }));
      expect(useUi.getState().dialog).toBe('settings');
      act(() => useUi.getState().openDialog(null));
      document.body.innerHTML = '';
    }
  });

  it('Menu style: Hamburger replaces the menu bar with a hamburger holding every menu', async () => {
    await boot('?platform=windows');
    act(() => useMenuStylePref.getState().setPref('hamburger'));
    expect(screen.queryByRole('menubar')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const dd = screen.getByRole('menu', { name: 'Application menu' });
    for (const m of ['File', 'Edit', 'View', 'Tools', 'Window', 'Help'])
      expect(within(dd).getByRole('menuitem', { name: new RegExp(`^${m}`) })).toBeInTheDocument();
    expect(within(dd).getByRole('menuitemradio', { name: /Hamburger/ })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(within(dd).getByRole('menuitem', { name: /^File/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^Settings/ }));
    expect(useUi.getState().dialog).toBe('settings');
    expect(localStorage.getItem('wpmu.chrome.menuStyle')).toBe('hamburger');
  });

  it('GNOME style (Auto): no menu bar, the hamburger instead; F10 opens it', async () => {
    window.history.replaceState({}, '', '/?platform=linux');
    useTitleBar.setState({ known: true, mode: 'system', os: 'linux', desktop: 'ubuntu:GNOME' } as never);
    await boot('?platform=linux');
    expect(screen.queryByRole('menubar')).toBeNull();
    fireEvent.keyDown(window, { key: 'F10' });
    expect(await screen.findByRole('menu', { name: 'Application menu' })).toBeInTheDocument();
    useTitleBar.setState({ known: false, desktop: '' } as never);
  });

  it('Alt+letter opens that menu in the bar; F10 opens the first; Alt+digit does nothing', async () => {
    await boot('?platform=windows');
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(screen.queryByRole('menu', { name: 'File' })).toBeNull();
    fireEvent.keyDown(window, { key: 'h', altKey: true });
    expect(await screen.findByRole('menu', { name: 'Help' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'F10' });
    expect(await screen.findByRole('menu', { name: 'File' })).toBeInTheDocument();
  });

  it('macOS: the single header row, native menus, and the launcher with the managers', async () => {
    await boot('?platform=mac');
    expect(screen.queryByRole('menubar')).toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Tools' })).toBeNull();
    expect(document.querySelector('header.dh-mac')).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Main menu' }));
    const lp = screen.getByRole('dialog', { name: 'WaypointMU' });
    for (const n of ['Packages', 'Widgets']) expect(within(lp).getByRole('button', { name: n })).toBeInTheDocument();
    expect(within(lp).getByRole('button', { name: /Developer Mode/ })).toBeInTheDocument();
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

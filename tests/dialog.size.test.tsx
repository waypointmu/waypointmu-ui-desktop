import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsDialog } from '@common/components/dialogs/SettingsDialog';
import { WorldManager } from '@common/components/dialogs/WorldManager';
import { AboutDialog } from '@common/components/dialogs/AboutDialog';
import { LibrariesDialog } from '@common/components/dialogs/LibrariesDialog';
import { MockEngine } from '@common/api/mock';
import { DEFAULT_SETTINGS } from '@common/api/types';
import type { WorldConfig } from '@common/api/types';
import { useSessions, useSettings, useUi } from '@common/state/stores';

/*
 * A dialog's size comes from the window, never from its content: switching every Preferences tab, and
 * every view of the Worlds dialog, must not change the dialog's box. jsdom has no layout, so the box is
 * read as what decides it here: the size class, the inline size and the position. The real layout is
 * checked in Chrome by scripts/dialog-size-check.mjs (npm run dialogs:check).
 */

const world = (id: string, name: string): WorldConfig => ({
  id,
  name,
  host: `${id}.example`,
  port: 4201,
  tls: false,
  tlsVerify: 'strict',
  encoding: 'utf-8',
  via: 'direct',
});

let engine: MockEngine;
beforeEach(() => {
  engine = new MockEngine({ scenario: 'empty' });
  useUi.setState({
    engine,
    worlds: [world('w1', 'Nexus'), world('w2', 'Moon Base')],
    dialog: 'settings',
    prefsTarget: null,
  });
  useSessions.setState({ sessions: {}, order: [], fg: null });
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS }, loaded: true });
});

const frame = (): string => {
  const d = screen.getByRole('dialog');
  return `${d.className.replace(/\s*dragging/, '')}|${d.getAttribute('style') ?? ''}`;
};

describe('dialogs keep their size whatever they show', () => {
  it('Preferences: every tab leaves the dialog as it was', () => {
    render(<SettingsDialog />);
    const first = frame();
    expect(first).toContain('fixed size-prefs');
    const tabs = within(screen.getByRole('tablist', { name: 'Preferences sections' })).getAllByRole('tab');
    expect(tabs.length).toBeGreaterThan(5);
    for (const t of tabs) {
      fireEvent.click(t);
      expect(t).toHaveAttribute('aria-selected', 'true');
      expect(frame()).toBe(first);
    }
  });

  it('Worlds: nothing selected, each world and a new one leave the dialog as it was', () => {
    render(<WorldManager />);
    const first = frame();
    expect(first).toContain('fixed size-large');
    for (const name of ['Nexus', 'Moon Base']) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
      expect(frame()).toBe(first);
    }
    fireEvent.click(screen.getByRole('button', { name: /Add world/ }));
    expect(frame()).toBe(first);
  });

  it('About and Libraries have sizes of their own', () => {
    const a = render(<AboutDialog />);
    expect(screen.getByRole('dialog').className).toContain('fixed size-small');
    a.unmount();
    render(<LibrariesDialog />);
    expect(screen.getByRole('dialog').className).toContain('fixed size-medium');
  });

  it('a size the user drags Preferences to is kept in the settings and used next time', async () => {
    const r = render(<SettingsDialog />);
    const d = screen.getByRole('dialog');
    // the resize grip sets the inline size; the end of the drag keeps it
    d.style.width = '1000px';
    d.style.height = '700px';
    act(() => {
      document.dispatchEvent(new MouseEvent('mouseup'));
    });
    expect(useSettings.getState().settings.dialogSizes?.Preferences).toEqual({ w: 1000, h: 700 });
    expect((await engine.getSettings()).dialogSizes?.Preferences).toEqual({ w: 1000, h: 700 });
    r.unmount();
    render(<SettingsDialog />);
    expect(screen.getByRole('dialog').style.width).toBe('1000px');
    expect(screen.getByRole('dialog').style.height).toBe('700px');
    // double-click on the title bar puts it back to its own size and forgets the kept one
    fireEvent.doubleClick(screen.getByRole('heading', { name: 'Preferences' }));
    expect(screen.getByRole('dialog').style.width).toBe('');
    expect(useSettings.getState().settings.dialogSizes?.Preferences).toBeUndefined();
  });
});

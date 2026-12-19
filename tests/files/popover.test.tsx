// Popups are never clipped by the pane they are opened in: they are children of <body>, fixed, flipped and shifted into the window.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { place } from '../../src/files/gmpp/workbench/Popover';
import { openFile, openMore, useCleanState } from './workbenchHelpers';
import { workbenchHost } from './workbenchFixtures';

useCleanState();

describe('place', () => {
  const win = { width: 1000, height: 700 };
  it('opens below the button, aligned to its right edge', () => {
    expect(place({ left: 800, right: 840, top: 100, bottom: 130 }, { width: 220, height: 150 }, win)).toEqual({ left: 620, top: 134 });
  });
  it('flips above when there is no room below, and shifts back into the window', () => {
    const p = place({ left: 0, right: 30, top: 650, bottom: 680 }, { width: 220, height: 150 }, win);
    expect(p.top).toBe(650 - 4 - 150);
    expect(p.left).toBe(8);
    expect(place({ left: 990, right: 1020, top: 10, bottom: 40 }, { width: 220, height: 150 }, win).left).toBe(1000 - 220 - 8);
  });
  it('stays on screen when it fits neither way', () => {
    const p = place({ left: 100, right: 130, top: 300, bottom: 330 }, { width: 200, height: 690 }, win);
    expect(p.top).toBeGreaterThanOrEqual(8);
  });
});

describe('the Workbench bar menu', () => {
  it('is rendered in a portal at the document body, fixed, above the panes, so the output pane cannot hide it', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await openMore();
    const box = document.querySelector<HTMLElement>('[data-popover]')!;
    expect(box.parentElement).toBe(document.body);
    expect(box.style.position).toBe('fixed');
    expect(document.querySelector('.wpa')!.contains(box)).toBe(false);
    // its last item (Help and shortcuts) is reachable and closes it
    await userEvent.click(within(box).getByRole('button', { name: 'Help and shortcuts' }));
    expect(await screen.findByRole('dialog', { name: 'Workbench shortcuts' })).toBeTruthy();
    expect(document.querySelector('[data-popover]')).toBeNull();
  });

  it('closes with Escape and gives the focus back to its button', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await openMore();
    fireEvent.keyDown(document.querySelector('[data-popover]')!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-popover]')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More Workbench actions' }));
  });
});

describe('Upload is never silent', () => {
  it('says that the build has no live connection', async () => {
    const { host } = workbenchHost();
    host.fail('gmpp.session.current', 'unsupported', 'no');
    await openFile(host);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload...' }));
    expect((await screen.findByRole('dialog', { name: 'Upload' })).textContent).toContain('no live game connection');
  });

  it('lists a game that is still connecting as disabled, with the reason', async () => {
    const { host } = workbenchHost();
    host.sessions([{ id: 's', name: 'Space', state: 'connecting', host: 'space.example', port: 4201 }]);
    await openFile(host);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload...' }));
    const dlg = await screen.findByRole('dialog', { name: 'Upload to a game' });
    const radio = (await within(dlg).findByRole('radio', { name: 'Space' })) as HTMLInputElement;
    expect(radio.disabled).toBe(true);
    expect(dlg.textContent).toContain('still connecting');
    expect(within(dlg).getByRole('alert').textContent).toContain('None of the open games is connected yet');
  });

  it('shows what it found when the list of open games cannot be had', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    host.fail('gmpp.session.list', 'io', 'the engine is busy');
    host.fail('gmpp.session.current', 'io', 'the engine is busy');
    await userEvent.click(await screen.findByRole('button', { name: 'Upload...' }));
    const dlg = await screen.findByRole('dialog', { name: 'Upload to a game' });
    expect((await within(dlg).findByRole('alert')).textContent).toContain('the engine is busy');
  });

  it('opens the upload with the plan summary: the target game, accounts, commands and size', async () => {
    const { host } = workbenchHost();
    host.on('gmpp.upload.plan', () => ({ planId: 'p1', compiled: { commands: 7, creates: 0 }, schedule: { steps: [], problems: [], creates: [], decls: [], commands: 7, captures: 2 } }));
    await openFile(host);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload...' }));
    const dlg = await screen.findByRole('dialog', { name: 'Upload to a game' });
    await within(dlg).findByRole('radio', { name: 'Space' });
    await waitFor(() => expect((within(dlg).getByRole('button', { name: 'Plan upload' }) as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Plan upload' }));
    const sum = await within(dlg).findByLabelText('Upload summary');
    expect(sum.textContent).toContain('Space');
    expect(sum.textContent).toContain('Commands');
  });
});

// The umpp workbench in the desktop File Manager, over the mock gmpp host (wire level) with REAL gmpp output of a
// synthetic space-like project as its data. One describe per part of the screen.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockGmppHost } from '../../src/files/mockGmppHost';
import { disk, openFile, openMore, openManager, rowOf, enter, useCleanState } from './workbenchHelpers';
import { MODEL, PROJECT_FILES, workbenchHost } from './workbenchFixtures';

useCleanState();

const toolbar = () => screen.findByRole('toolbar', { name: 'Workbench' });
const sw = async (name: string): Promise<HTMLInputElement> => {
  // the flags are in the Define Manager: open it when no switch shows
  if (!screen.queryAllByRole('switch', { name }).length) await openManager();
  return (await screen.findAllByRole('switch', { name }))[0] as HTMLInputElement;
};
const methods = (h: MockGmppHost) => h.calls.map((c) => c.method);
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe('opening', () => {
  it('shows the toolbar, the include tree, the output, the results and the status bar for a umpp file of a project', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await toolbar();
    expect(await screen.findByLabelText('Preprocessed output')).toBeTruthy();
    expect(await screen.findByRole('list', { name: 'Include tree' })).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Workbench results' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toContain('7 commands');
    // the first build uses the project's own options: the build is asked for once, with the lines of the first page
    expect(host.callsOf('gmpp.output')[0]).toMatchObject({ root: 'r', dir: 'proj', includeLines: true });
  });

  it('leaves the File Manager exactly as it was for a file that is not umpp, and for a host with no gmpp', async () => {
    const { host } = workbenchHost();
    await openFile(host, 'other/loose.txt', disk({ ...PROJECT_FILES, 'other/loose.txt': 'plain' }));
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(screen.queryByRole('toolbar', { name: 'Workbench' })).toBeNull();
    expect(host.callsOf('gmpp.output')).toHaveLength(0);
  });

  it('is absent when the host has no gmpp binding at all', async () => {
    render(<FileManagerScreen bridge={disk()} gmpp={null} onClose={() => {}} />);
    await enter('proj');
    fireEvent.click(await rowOf('proj/space.mush'));
    fireEvent.keyDown(await rowOf('proj/space.mush'), { key: 'Enter' });
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(screen.queryByRole('toolbar', { name: 'Workbench' })).toBeNull();
    expect(screen.queryByLabelText('Preprocessed output')).toBeNull();
  });
});

describe('the toolbar: defines', () => {
  it('offers the names conditions test as switches (guards left out), the project\'s presets, and the games', async () => {
    const { host } = workbenchHost();
    await openFile(host);
    await toolbar();
    // the flags are in the Define Manager (not in the bar), with the presets; the game is behind the bar's "..."
    const dlg = await openManager();
    for (const n of ['INSTALL', 'WITH_EXISTING', 'NO_CHANGES']) expect(((await within(dlg).findByRole('switch', { name: n })) as HTMLInputElement).checked).toBe(false);
    // a name a #define in the source sets is listed, and cannot be switched
    expect((within(dlg).getByRole('switch', { name: '__SPACE_MINC__' }) as HTMLInputElement).disabled).toBe(true);
    const preset = within(dlg).getByRole('combobox', { name: 'Preset' });
    expect(within(preset).getAllByRole('option').map((o) => o.textContent)).toEqual(['No preset', 'install', 'full']);
    fireEvent.keyDown(dlg, { key: 'Escape' });
    await openMore();
    expect(await screen.findByRole('combobox', { name: 'Game' })).toBeTruthy();
  });

  it('a switch writes the options with options.set (no reopen), then builds again and the output changes', async () => {
    const { host, wb } = workbenchHost();
    await openFile(host);
    await toolbar();
    await screen.findByLabelText('Preprocessed output');
    const before = host.callsOf('gmpp.output').length;
    await userEvent.click(await sw('INSTALL'));
    await waitFor(() => expect(wb.options.defines).toEqual(['INSTALL']));
    expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ root: 'r', dir: 'proj', patch: { addDefines: ['INSTALL'] } });
    await waitFor(() => expect(host.callsOf('gmpp.output').length).toBe(before + 1));
    // the order of the calls: the write comes before the build it makes
    const m = methods(host);
    expect(m.lastIndexOf('gmpp.options.set')).toBeLessThan(m.lastIndexOf('gmpp.output'));
    expect(m).not.toContain('gmpp.open');
    // the INSTALL build: the counts and the include tree changed with it
    await waitFor(() => expect(screen.getByRole('button', { name: '1 defines on' })).toBeTruthy());
    expect((await sw('INSTALL')).checked).toBe(true);
    await userEvent.click(await sw('INSTALL'));
    await waitFor(() => expect(host.callsOf('gmpp.options.set')[1]).toMatchObject({ patch: { removeDefines: ['INSTALL'] } }));
  });

  it('adds a -D NAME=value from the box, refusing what is not a name', async () => {
    const { host, wb } = workbenchHost();
    await openFile(host);
    await toolbar();
    const dlg = await openManager();
    const box = within(dlg).getByRole('textbox', { name: 'New define' });
    await userEvent.type(box, '-D MARK=7{Enter}');
    await waitFor(() => expect(wb.options.defines).toEqual(['MARK=7']));
    expect(((await within(dlg).findAllByRole('switch', { name: 'MARK' }))[0] as HTMLInputElement).checked).toBe(true);
    // what is not a name cannot be added
    await userEvent.type(box, '9bad{Enter}');
    expect((within(dlg).getByRole('button', { name: 'Add define' }) as HTMLButtonElement).disabled).toBe(true);
    expect(host.callsOf('gmpp.options.set')).toHaveLength(1);
  });

  it('a preset sets the active preset; its defines come into effect', async () => {
    const { host, wb } = workbenchHost();
    await openFile(host);
    await toolbar();
    const dlg = await openManager();
    await userEvent.selectOptions(within(dlg).getByRole('combobox', { name: 'Preset' }), 'install');
    await waitFor(() => expect(wb.options.activePreset).toBe('install'));
    expect(host.callsOf('gmpp.options.set')[0]).toMatchObject({ patch: { activePreset: 'install' } });
    await waitFor(() => expect((screen.getAllByRole('switch', { name: 'INSTALL' }) as HTMLInputElement[]).every((x) => x.checked)).toBe(true));
  });

  it('a slow answer to an earlier switch never overwrites a later one (stale responses are dropped)', async () => {
    const { host } = workbenchHost();
    let n = 0;
    const real = host.callsOf; void real;
    // the first build answers late, the second quickly
    host.on('gmpp.output', async ({ id }) => {
      n++;
      const mine = n;
      await new Promise((r) => setTimeout(r, mine === 1 ? 200 : 5));
      const o = MODEL.variants[mine === 1 ? 'base' : 'install'].output;
      return { id, status: 'done', generation: mine, cached: false, took: 1, tookMs: 1, total: o.bytes, lineCount: o.lines, commandCount: o.commands.length, counts: { commands: mine === 1 ? 111 : 222, errors: 0, warnings: 0 }, fatal: false, problems: [], stderr: '', markers: [], chunks: [], defines: [], include: [], lines: [] };
    });
    await openFile(host);
    await toolbar();
    await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
    await userEvent.click(await sw('INSTALL'));
    await waitFor(() => expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toContain('222 commands'));
    await settle(300);
    expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toContain('222 commands');
    expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).not.toContain('111 commands');
  });

  it('shows the cost of a build and a spinner while it runs', async () => {
    const { host } = workbenchHost({ ...MODEL, delay: { 'gmpp.output': 80 } });
    await openFile(host);
    await toolbar();
    await waitFor(() => expect(document.querySelector('.wbt-spin')).not.toBeNull());
    await waitFor(() => expect(screen.getByRole('status', { name: 'Workbench status' }).textContent).toMatch(/Built 1 ms/));
  });
});

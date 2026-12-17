import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@common/App';
import { MockEngine } from '@common/api/mock';
import type { BugReportExtras, BugReportFile, BugReportInfo } from '@common/api/types';
import {
  BUG_URL_MAX,
  bugIssueUrl,
  emptyDraft,
  extrasDefaults,
  fileSize,
  frameInImage,
  rectBetween,
  reportFiles,
  reportText,
  useBugDraft,
} from '@common/lib/bugreport';
import { resetStores, useUi } from '@common/state/stores';
import { MENUS } from '../src/components/menu/MenuBar';

const INFO: BugReportInfo = {
  repo: 'waypointmu/waypointmu-client',
  version: '1.2.3',
  commit: 'abc1234',
  os: 'darwin',
  arch: 'arm64',
  canCapture: true,
  folder: '~/Downloads',
  contactName: 'Nveid',
  contactHost: 'startrekkin.net',
  contactPort: 1701,
};

describe('bug report logic', () => {
  it('report.txt holds the description with secret-looking values replaced', () => {
    const d = { ...emptyDraft(), summary: 'panel flickers', what: 'after login password=hunter2 it flickers', steps: '1. connect' };
    const t = reportText(d, INFO, new Date('2026-12-03T12:00:00Z'));
    expect(t).toContain('panel flickers');
    expect(t).toContain('1. connect');
    expect(t).toContain('1.2.3 (abc1234)');
    expect(t).not.toContain('hunter2');
  });

  it('lists only the attachments that are ticked', () => {
    const shot = 'data:image/png;base64,iVBORw0KGgo=';
    const base = { ...emptyDraft(), summary: 's', what: 'w' };
    const names = (fs: BugReportFile[]): string => fs.map((f) => f.name).join(',');
    expect(names(reportFiles(base, INFO, 'diag'))).toBe('report.txt,diagnostics.txt');
    expect(names(reportFiles({ ...base, includeDiag: false }, INFO, 'diag'))).toBe('report.txt');
    // a screenshot goes in only when one was taken and it is ticked
    expect(names(reportFiles({ ...base, includeShot: true }, INFO, 'diag'))).toBe('report.txt,diagnostics.txt');
    expect(names(reportFiles({ ...base, shot }, INFO, 'diag'))).toBe('report.txt,diagnostics.txt');
    const withShot = reportFiles({ ...base, shot, includeShot: true }, INFO, 'diag');
    expect(names(withShot)).toBe('report.txt,diagnostics.txt,screenshot.png');
    expect(withShot[2].base64).toBe('iVBORw0KGgo=');
    expect(fileSize(withShot[2])).toBe(8);
  });

  it('the diagnostics log is on by default when there is one; the capture only while recording', () => {
    const x: BugReportExtras = {
      diagLog: '# log\nERROR script boom\n',
      diagLogNo: '',
      capture: 'KLUv/Q==',
      captureList: '1 frames',
      captureFrames: 1,
      captureNo: '',
      recording: false,
      captureRedacts: 0,
    };
    expect(extrasDefaults(x)).toEqual({ includeDiagLog: true, includeCapture: false, extrasDefaulted: true });
    expect(extrasDefaults({ ...x, recording: true }).includeCapture).toBe(true);
    expect(extrasDefaults({ ...x, diagLog: '', recording: true, capture: '' })).toEqual({
      includeDiagLog: false,
      includeCapture: false,
      extrasDefaulted: true,
    });
    const d = { ...emptyDraft(), summary: 's', what: 'w', ...extrasDefaults({ ...x, recording: true }) };
    const names = (fs: BugReportFile[]): string => fs.map((f) => f.name).join(',');
    expect(names(reportFiles(d, INFO, 'diag', x))).toBe('report.txt,diagnostics.txt,diaglog.txt,devtools-capture.wpcap.zst');
    expect(names(reportFiles({ ...d, includeDiagLog: false, includeCapture: false }, INFO, 'diag', x))).toBe(
      'report.txt,diagnostics.txt',
    );
  });

  it('the issue address is prefilled, encoded and capped; version and OS survive', () => {
    const d = { ...emptyDraft(), summary: 'crash 🎉 on connect', what: 'x '.repeat(3000), steps: '🎉'.repeat(500) };
    const url = bugIssueUrl(d, INFO);
    expect(url.startsWith('https://github.com/waypointmu/waypointmu-client/issues/new?template=bug-report.yml&')).toBe(true);
    expect(url.length).toBeLessThanOrEqual(BUG_URL_MAX);
    const q = new URL(url).searchParams;
    expect(q.get('version')).toBe('1.2.3 (abc1234)');
    expect(q.get('os')).toBe('darwin arm64');
    expect(q.get('title')).toContain('crash');
  });

  it('rectangles clamp to the image, and a dialog frame scales to the capture', () => {
    expect(rectBetween({ x: 50, y: 40 }, { x: -10, y: 500 }, 100, 100)).toEqual({ x: 0, y: 40, w: 50, h: 60 });
    // a 2x capture: the page's 100,50 300x200 frame is 200,100 600x400 in the image
    expect(frameInImage({ x: 100, y: 50, w: 300, h: 200 }, 800, 600, 1600, 1200)).toEqual({ x: 200, y: 100, w: 600, h: 400 });
  });
});

describe('Tools > Report a Bug', () => {
  beforeEach(() => {
    resetStores();
    useBugDraft.getState().reset();
  });

  it('is in the Tools menu', () => {
    const tools = MENUS.find((m) => m.label === 'Tools');
    expect(tools?.items.some((i) => i !== 'sep' && i.action === 'bugreport')).toBe(true);
  });

  it('nothing is saved until the review is confirmed; then exactly the shown files are saved', async () => {
    const user = userEvent.setup();
    const engine = new MockEngine();
    const save = vi.spyOn(engine, 'saveBugReport');
    const capture = vi.spyOn(engine, 'captureWindow');
    render(<App engine={engine} />);
    await waitFor(() => expect(useUi.getState().engine).toBe(engine));
    act(() => useUi.getState().openDialog('bugreport'));
    const next = await screen.findByRole('button', { name: 'Next' });
    expect(next).toBeDisabled();
    await user.type(screen.getByLabelText('Summary (one line)'), 'the panel flickers');
    await user.type(screen.getByLabelText('What happened?'), 'it flickers when I connect');
    await user.click(next);
    // the mock has no capture: the dialog says so, and nothing was captured
    expect(await screen.findByText(/not available on this system yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review' }));
    const send = await screen.findByRole('button', { name: 'Save and open the issue form' });
    expect(send).toBeDisabled();
    expect((screen.getByLabelText('report.txt') as HTMLTextAreaElement).value).toContain('the panel flickers');
    expect(screen.getByText('No screenshot.')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('I have read what will be included'));
    await user.click(screen.getByRole('button', { name: 'Save the zip only' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [files] = save.mock.calls[0];
    expect(files.map((f) => f.name)).toEqual(['report.txt', 'diagnostics.txt']);
    expect(capture).not.toHaveBeenCalled();
  });

  it('offers the diagnostics log (ticked) and the capture (unticked unless recording), shows both, and says how to deliver privately', async () => {
    const user = userEvent.setup();
    const engine = new MockEngine();
    vi.spyOn(engine, 'bugReportInfo').mockResolvedValue(INFO);
    engine.bugExtras = {
      diagLog: '# WaypointMU diagnostics log (gui)\n2026-12-03 14:07:12.020 -06:00 #41 ERROR script  W: boom\n',
      diagLogNo: '',
      capture: 'KLUv/QAAAA==',
      captureList: '2 frames\n14:07:12.000 W <- text "hello"\n',
      captureFrames: 2,
      captureNo: '',
      recording: false,
      captureRedacts: 0,
    };
    const save = vi.spyOn(engine, 'saveBugReport');
    render(<App engine={engine} />);
    await waitFor(() => expect(useUi.getState().engine).toBe(engine));
    act(() => useUi.getState().openDialog('bugreport'));
    await user.type(await screen.findByLabelText('Summary (one line)'), 's');
    await user.type(screen.getByLabelText('What happened?'), 'w');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const log = (await screen.findByLabelText('Diagnostics log')) as HTMLInputElement;
    await waitFor(() => expect(log.checked).toBe(true));
    const cap = screen.getByLabelText('DevTools capture') as HTMLInputElement;
    expect(cap.checked).toBe(false);
    await user.click(cap);
    await user.click(screen.getByRole('button', { name: 'Review' }));
    expect((await screen.findByLabelText('diaglog.txt') as HTMLTextAreaElement).value).toContain('ERROR script  W: boom');
    expect((screen.getByLabelText('devtools-capture.wpcap.zst: its frames') as HTMLTextAreaElement).value).toContain('W <- text');
    expect(screen.getByText(/contact Nveid at startrekkin\.net port 1701 to arrange another private way/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('I have read what will be included'));
    await user.click(screen.getByRole('button', { name: 'Save the zip only' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][0].map((f) => f.name)).toEqual([
      'report.txt',
      'diagnostics.txt',
      'diaglog.txt',
      'devtools-capture.wpcap.zst',
    ]);
  });

  it('a screenshot is taken only on request, with the report out of the picture, and can be left out again', async () => {
    const user = userEvent.setup();
    const engine = new MockEngine();
    vi.spyOn(engine, 'bugReportInfo').mockResolvedValue(INFO);
    let dialogDuringCapture: string | null = 'unset';
    const capture = vi.spyOn(engine, 'captureWindow').mockImplementation(async () => {
      dialogDuringCapture = useUi.getState().dialog;
      return 'iVBORw0KGgo=';
    });
    const save = vi.spyOn(engine, 'saveBugReport');
    render(<App engine={engine} />);
    await waitFor(() => expect(useUi.getState().engine).toBe(engine));
    useBugDraft.getState().set({ summary: 's', what: 'w', step: 'attach' });
    act(() => useUi.getState().openDialog('bugreport'));
    const take = await screen.findByRole('button', { name: 'Take screenshot' });
    expect(capture).not.toHaveBeenCalled();
    await user.click(take);
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(dialogDuringCapture).toBe(null); // the whole window, without the report in it
    await screen.findByAltText('The screenshot that will be attached');
    const tick = screen.getByRole('checkbox', { name: 'Screenshot' });
    expect(tick).toBeChecked();
    await user.click(tick); // changed my mind
    await user.click(screen.getByRole('button', { name: 'Review' }));
    await user.click(await screen.findByLabelText('I have read what will be included'));
    await user.click(screen.getByRole('button', { name: 'Save the zip only' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][0].map((f) => f.name)).toEqual(['report.txt', 'diagnostics.txt']);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WindowControls } from '../src/components/window/WindowControls';
import { isTitleBarDrag, syncTitleBarColours, useTitleBar } from '@common/lib/titlebar';
import { waypointmu, light } from './themes-fixture';

const w = window as unknown as { runtime?: Record<string, unknown>; go?: unknown };

afterEach(() => {
  delete w.runtime;
  delete w.go;
  useTitleBar.setState({ os: '', maximised: false, mode: 'system', known: false });
});

describe('the integrated title bar', () => {
  it('Windows caption buttons minimise, maximise or restore, and close through the app', () => {
    const rt = { WindowMinimise: vi.fn(), WindowToggleMaximise: vi.fn(), Quit: vi.fn() };
    w.runtime = rt;
    useTitleBar.setState({ os: 'windows', maximised: false });
    const { rerender } = render(<WindowControls />);
    expect(screen.getByRole('group', { name: 'Window' })).toHaveClass('win');
    fireEvent.click(screen.getByRole('button', { name: 'Minimise' }));
    fireEvent.click(screen.getByRole('button', { name: 'Maximise' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(rt.WindowMinimise).toHaveBeenCalledOnce();
    expect(rt.WindowToggleMaximise).toHaveBeenCalledOnce();
    expect(rt.Quit).toHaveBeenCalledOnce();
    useTitleBar.setState({ maximised: true });
    rerender(<WindowControls />);
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
  });

  it('Linux gets the GTK-style buttons', () => {
    useTitleBar.setState({ os: 'linux' });
    render(<WindowControls />);
    expect(screen.getByRole('group', { name: 'Window' })).toHaveClass('gtk');
  });

  it('the frame takes the theme chrome colours and its light/dark kind', () => {
    const set = vi.fn().mockResolvedValue(undefined);
    w.go = { main: { App: { SetTitleBarColours: set } } };
    syncTitleBarColours(waypointmu);
    syncTitleBarColours(light);
    expect(set).toHaveBeenNthCalledWith(1, '#0f1630', '#e3ecf8', '#2a3a66', true);
    expect(set).toHaveBeenNthCalledWith(2, light.chrome.panel, light.chrome.text, light.chrome.border, false);
  });

  it('only empty, draggable parts of the bar count as the title bar', () => {
    const bar = document.createElement('div');
    bar.style.setProperty('--wails-draggable', 'drag');
    const tab = document.createElement('button');
    tab.style.setProperty('--wails-draggable', 'no-drag');
    bar.appendChild(tab);
    document.body.appendChild(bar);
    expect(isTitleBarDrag(bar)).toBe(true);
    expect(isTitleBarDrag(tab)).toBe(false);
    bar.remove();
  });
});

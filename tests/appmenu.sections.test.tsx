import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MacPopover, MenuDropdown } from '../src/components/chrome/AppMenu';
import { sectionQuickItems } from '../src/components/chrome/quickItems';
import { MockEngine } from '@common/api/mock';
import type { MenuSection } from '@common/api/types';
import { useUi } from '@common/state/stores';

const recent: MenuSection = {
  package: 'waypointmu/favlayouts',
  id: 'recent',
  title: 'Recent',
  items: [
    { id: 'night', label: 'Night', checked: true },
    { id: 'combat', label: 'Combat', checked: false },
  ],
  footer: [
    { id: 'save', label: 'Save Layout...' },
    { id: 'load', label: 'Load Layout...' },
    { id: 'manage', label: 'Manage Layouts...' },
  ],
};

function setup(sections: MenuSection[]): MockEngine {
  const engine = new MockEngine();
  engine.setMenuSections(sections);
  useUi.setState({ engine });
  return engine;
}

describe('contributed brand-menu sections', () => {
  it('draws the entries with a checkmark and the footer under a separator, and there is no other Layout block', async () => {
    const engine = setup([recent]);
    const close = vi.fn();
    render(<MacPopover close={close} />);
    const g = await screen.findByRole('group', { name: 'Recent' });
    expect(within(g).getByRole('menuitemradio', { name: /Night/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(g).getByRole('menuitemradio', { name: /Combat/ })).toHaveAttribute('aria-checked', 'false');
    expect(within(g).getByRole('menuitem', { name: 'Manage Layouts...' })).toBeInTheDocument();
    expect(screen.queryByText('Layout')).toBeNull();
    expect(screen.queryByText(/^Layouts/)).toBeNull();
    await userEvent.click(within(g).getByRole('menuitem', { name: 'Save Layout...' }));
    expect(close).toHaveBeenCalled();
    expect(engine.sectionRuns).toEqual([{ pkg: 'waypointmu/favlayouts', section: 'recent', item: 'save' }]);
  });

  it('is reached with the arrow keys like the other items', async () => {
    setup([recent]);
    render(<MacPopover close={() => undefined} />);
    const g = await screen.findByRole('group', { name: 'Recent' });
    const night = within(g).getByRole('menuitemradio', { name: /Night/ });
    const all = [...screen.getByRole('menu', { name: 'WaypointMU' }).querySelectorAll('button')];
    all[(all.indexOf(night as HTMLButtonElement) + all.length - 1) % all.length].focus(); // the list wraps
    await userEvent.keyboard('{ArrowDown}');
    expect(night).toHaveFocus();
  });

  it('follows the package: replaced, emptied (not shown), removed', async () => {
    const engine = setup([recent]);
    render(<MacPopover close={() => undefined} />);
    await screen.findByRole('group', { name: 'Recent' });
    act(() => engine.setMenuSections([{ ...recent, items: [{ id: 'dawn', label: 'Dawn' }] }]));
    expect(screen.getByRole('menuitem', { name: 'Dawn' })).toBeInTheDocument();
    act(() => engine.setMenuSections([{ ...recent, items: [], footer: [] }]));
    expect(screen.queryByRole('group', { name: 'Recent' })).toBeNull();
    act(() => engine.setMenuSections([]));
    await waitFor(() => expect(screen.queryByText('Save Layout...')).toBeNull());
  });

  it('is in the Windows and Linux dropdown too', async () => {
    setup([recent]);
    render(<MenuDropdown close={() => undefined} />);
    expect(await screen.findByRole('group', { name: 'Recent' })).toBeInTheDocument();
  });

  it('offers the same entries to the Quick palette', () => {
    const run = vi.fn();
    const items = sectionQuickItems([recent], run);
    expect(items.map((i) => i.label)).toEqual(['Night', 'Combat', 'Save Layout...', 'Load Layout...', 'Manage Layouts...']);
    items[2].run();
    expect(run).toHaveBeenCalledWith('waypointmu/favlayouts', 'recent', 'save');
  });
});

describe('the brand menu sits flush under its button', () => {
  it('has no gap between the WaypointMU button and either popover', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/components/chrome/chrome.css', 'utf8');
    expect(css).toMatch(/\.dh-menuwrap > \.dh-pop,\s*\.dh-menuwrap > \.dh-dd\s*\{\s*top: 100%;\s*\}/);
  });
});

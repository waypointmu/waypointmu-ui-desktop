import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MenuDropdown } from '../src/components/chrome/AppMenu';
import { Launcher } from '@common/components/chrome/Launcher';
import { sectionQuickItems } from '../src/components/chrome/quickItems';
import { MockEngine } from '@common/api/mock';
import type { MenuSection } from '@common/api/types';
import { useUi } from '@common/state/stores';

const recent: MenuSection = {
  package: 'c/waypointmu/favlayouts',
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

describe('contributed launcher sections', () => {
  it('draws the entries and the footer in the launcher, and runs one through the engine', async () => {
    const engine = setup([recent]);
    const close = vi.fn();
    render(<Launcher onClose={close} />);
    const g = await screen.findByRole('group', { name: 'Recent' });
    expect(within(g).getByRole('button', { name: /Night/ })).toBeInTheDocument();
    expect(within(g).getByRole('button', { name: /Manage Layouts/ })).toBeInTheDocument();
    await userEvent.click(within(g).getByRole('button', { name: /Save Layout/ }));
    expect(close).toHaveBeenCalled();
    expect(engine.sectionRuns).toEqual([{ pkg: 'c/waypointmu/favlayouts', section: 'recent', item: 'save' }]);
  });

  it('is reached with the arrow keys like the other items', async () => {
    setup([recent]);
    render(<Launcher onClose={() => undefined} />);
    const g = await screen.findByRole('group', { name: 'Recent' });
    const night = within(g).getByRole('button', { name: /Night/ });
    const all = [...screen.getByRole('dialog', { name: 'WaypointMU' }).querySelectorAll('button')];
    all[(all.indexOf(night as HTMLButtonElement) + all.length - 1) % all.length].focus(); // the list wraps
    await userEvent.keyboard('{ArrowDown}');
    expect(night).toHaveFocus();
  });

  it('follows the package: replaced, emptied (not shown), removed', async () => {
    const engine = setup([recent]);
    render(<Launcher onClose={() => undefined} />);
    await screen.findByRole('group', { name: 'Recent' });
    act(() => engine.setMenuSections([{ ...recent, items: [{ id: 'dawn', label: 'Dawn' }] }]));
    expect(screen.getByRole('button', { name: /Dawn/ })).toBeInTheDocument();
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
    expect(run).toHaveBeenCalledWith('c/waypointmu/favlayouts', 'recent', 'save');
  });
});

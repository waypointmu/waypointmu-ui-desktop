// A space-like include tree (about 100 nodes, every state): the sidebar and the Include tab take it without trouble.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { openFile, useCleanState } from './workbenchHelpers';
import { MODEL, workbenchHost } from './workbenchFixtures';
import space from '../fixtures/workbench/includes.space.json';

useCleanState();

describe('a space-like include tree', () => {
  const host = () => workbenchHost({ ...MODEL, variants: { ...MODEL.variants, base: { ...MODEL.variants.base, includes: space } } });

  it('shows every state with its words, nested, with the counts of the report', async () => {
    const h = host();
    await openFile(h.host);
    const t = await screen.findByRole('list', { name: 'Include tree' });
    await waitFor(() => expect(within(t).getAllByRole('button').filter((b) => b.classList.contains('wpp-row')).length).toBe(space.files));
    const label = (re: RegExp) => within(t).getAllByRole('button', { name: re });
    expect(label(/: missing/)).toHaveLength(1);
    expect(label(/: cycle/)).toHaveLength(1);
    expect(label(/: ambiguous/)).toHaveLength(1);
    expect(label(/: outside the project/)).toHaveLength(1);
    expect(label(/: switched off by a condition/)).toHaveLength(1);
    expect(label(/, repeated/).length).toBe(11);
    expect(screen.getByLabelText('Include counts').textContent).toBe(`${space.files} files, 1 missing, 1 ambiguous, 1 cycles, 1 switched off, 1 outside`);
    // nested: a ship file sits under changes/ALL.mush which sits under the main file
    const ship = within(t).getByRole('button', { name: 'ship-03.mush: ok' });
    expect(ship.closest('ul')!.closest('li')!.querySelector(':scope > button')!.getAttribute('aria-label')).toBe('changes/ALL.mush: ok');
  });

  it('the Include tab lists them in a window, not all at once', async () => {
    const h = host();
    await openFile(h.host);
    await userEvent.click(await screen.findByRole('tab', { name: /Include/ }));
    const list = await screen.findByRole('region', { name: 'Includes' });
    expect(list.querySelectorAll('.wbr-row').length).toBeLessThan(space.files);
    expect(list.querySelectorAll('.wbr-row').length).toBeGreaterThan(10);
    expect(screen.getByRole('tab', { name: `Include (${space.files})` })).toBeTruthy();
  });
});

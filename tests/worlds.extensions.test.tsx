import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorldManager } from '@common/components/dialogs/WorldManager';
import { MockEngine } from '@common/api/mock';
import type { WorldConfig, WorldField } from '@common/api/types';
import { fieldValue, selectOptions, withFieldValue } from '@common/lib/worldFields';
import { useSessions, useUi } from '@common/state/stores';

const w = (id: string, name: string, extra: Partial<WorldConfig> = {}): WorldConfig => ({
  id,
  name,
  host: `${id}.example`,
  port: 4201,
  tls: false,
  tlsVerify: 'strict',
  encoding: 'utf-8',
  via: 'direct',
  ...extra,
});

const layoutField: WorldField = {
  package: 'c/waypointmu/favlayouts',
  key: 'c/waypointmu/favlayouts.layout',
  id: 'layout',
  label: 'Use layout',
  type: 'select',
  help: 'Applied when the world connects',
  options: [
    { value: '', label: 'None' },
    { value: 'night', label: 'Night' },
  ],
};
const noteField: WorldField = { package: 'x/y', key: 'x/y.note', id: 'note', label: 'Quest note', type: 'text' };
const onField: WorldField = { package: 'x/y', key: 'x/y.on', id: 'on', label: 'Chatty', type: 'toggle' };

function setup(worlds: WorldConfig[], fields: WorldField[]): { saved: WorldConfig[] } {
  const engine = new MockEngine();
  engine.extensionWorldFields = fields;
  const saved: WorldConfig[] = [];
  engine.saveWorld = async (x: WorldConfig) => {
    saved.push(x);
    return x;
  };
  engine.listWorlds = async () => worlds;
  useUi.setState({ engine, worlds, squatters: [] });
  useSessions.setState({ sessions: {}, fg: null });
  return { saved };
}

const form = (): ReturnType<typeof within> => within(screen.getByRole('form', { name: 'Edit world' }));

describe('world fields (pure)', () => {
  it('reads and writes values under the namespaced key, and leaves an untouched world alone', () => {
    const base = w('a', 'A');
    expect(fieldValue(base, layoutField)).toBe('');
    expect(fieldValue(base, onField)).toBe(false);
    const a = withFieldValue(base, layoutField, 'night');
    expect(a.ext).toEqual({ 'c/waypointmu/favlayouts.layout': 'night' });
    expect(base.ext).toBeUndefined();
    const b = withFieldValue(a, onField, true);
    expect(fieldValue(b, onField)).toBe(true);
    const c = withFieldValue(withFieldValue(b, layoutField, ''), onField, false);
    expect('ext' in c).toBe(false);
  });
  it('keeps a stored choice visible when the package stopped offering it', () => {
    expect(selectOptions(layoutField, 'night')).toHaveLength(2);
    const gone = selectOptions(layoutField, 'dusk');
    expect(gone[gone.length - 1]).toEqual({ value: 'dusk', label: 'dusk (not offered now)' });
  });
});

describe('world manager: the Extensions group', () => {
  beforeEach(() => {
    useSessions.setState({ sessions: {}, fg: null });
  });
  it('shows no group when no extension adds a field', async () => {
    setup([w('a', 'Typhon')], []);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    expect(screen.queryByText('Extensions')).toBeNull();
  });
  it('draws select, text and toggle fields, and saves their values with the world', async () => {
    const { saved } = setup([w('a', 'Typhon', { ext: { 'x/y.note': 'old' } })], [layoutField, noteField, onField]);
    render(<WorldManager />);
    await userEvent.click(screen.getByRole('button', { name: /^Typhon/ }));
    await waitFor(() => expect(screen.getByText('Extensions')).toBeInTheDocument());
    const f = form();
    expect(f.getByLabelText('Quest note')).toHaveValue('old');
    await userEvent.selectOptions(f.getByLabelText('Use layout'), 'night');
    await userEvent.click(f.getByLabelText('Chatty'));
    await userEvent.clear(f.getByLabelText('Quest note'));
    await userEvent.type(f.getByLabelText('Quest note'), 'wolf');
    // the client has no Layout field of its own
    expect(f.queryByText('Layout')).toBeNull();
    await userEvent.click(f.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].ext).toEqual({
      'c/waypointmu/favlayouts.layout': 'night',
      'x/y.on': true,
      'x/y.note': 'wolf',
    });
  });
});

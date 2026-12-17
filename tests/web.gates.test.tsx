import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorldManager } from '@common/components/dialogs/WorldManager';
import { ErrorBoundary } from '@common/components/ErrorBoundary';
import { describeCap } from '@common/components/dialogs/PermissionPrompt';
import { scriptingSections } from '@common/components/dialogs/prefs/scripting';
import { hostHidesPackageAction, packagesWhere } from '@common/lib/host';
import { MockEngine } from '@common/api/mock';
import { useSessions, useUi } from '@common/state/stores';

const setHost = (on: boolean, extra: object = {}): void => {
  (window as unknown as { WPMU_HOST?: object }).WPMU_HOST = on ? { features: [], ...extra } : undefined;
};

beforeEach(() => {
  useUi.setState({ engine: new MockEngine(), worlds: [], squatters: [] });
  useSessions.setState({ sessions: {}, fg: null });
});
afterEach(() => setHost(false));

describe('desktop wording is unchanged when not a web app', () => {
  it('world manager keeps TLS, Local, New group', async () => {
    render(<WorldManager />);
    expect(screen.getByText('TLS')).toBeTruthy();
    expect(screen.getByText('Local')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /New group/ }));
    expect(screen.getByRole('group', { name: 'New group' })).toBeTruthy();
  });
  it('package where, permissions and crash screen', () => {
    expect(packagesWhere()).toBe('on this computer');
    expect(hostHidesPackageAction('link')).toBe(false);
    expect(describeCap('process')).toBe('run a program on this computer');
    expect(describeCap('notify')).toBe('show desktop notifications');
  });
  it('scripting tab keeps Files, JavaScript and the Mudlet limits', () => {
    const ctx = { settings: {}, world: null, scope: 'global', folders: {} } as never;
    const secs = scriptingSections(ctx);
    expect(secs.some((s) => s.id === 'files')).toBe(true);
    expect(secs.flatMap((s) => s.rows).some((r) => r.id === 'js')).toBe(true);
    expect(secs.flatMap((s) => s.rows).some((r) => r.id.startsWith('mudlet_'))).toBe(true);
  });
});

describe('web wording', () => {
  beforeEach(() => setHost(true));
  it('world manager: TLS to game, no Local heading, New group goes straight to the name', async () => {
    render(<WorldManager />);
    expect(screen.getByText('TLS to game')).toBeTruthy();
    expect(screen.queryByText('Local')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /New group/ }));
    expect(screen.getByLabelText('New group name')).toBeTruthy();
  });
  it('package helpers, permissions', () => {
    expect(packagesWhere()).toBe('in this browser');
    expect(hostHidesPackageAction('install-file')).toBe(true);
    expect(describeCap('notify')).toBe('show notifications');
    expect(describeCap('process')).not.toMatch(/this computer/);
  });
  it('a host can name its own place', () => {
    setHost(true, { packagesWhere: 'in the workbench' });
    expect(packagesWhere()).toBe('in the workbench');
  });
  it('scripting tab drops Files, JavaScript and the Mudlet limits', () => {
    const ctx = { settings: {}, world: null, scope: 'global', folders: {} } as never;
    const secs = scriptingSections(ctx);
    expect(secs.some((s) => s.id === 'files')).toBe(false);
    expect(secs.flatMap((s) => s.rows).some((r) => r.id === 'js')).toBe(false);
    expect(secs.flatMap((s) => s.rows).some((r) => r.id.startsWith('mudlet_'))).toBe(false);
  });
  it('crash screen says page', () => {
    const Boom = (): never => {
      throw new Error('x');
    };
    const spy = console.error;
    console.error = () => undefined;
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    console.error = spy;
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
  });
});

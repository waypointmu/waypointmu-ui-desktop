import { describe, expect, it, vi } from 'vitest';
import { desktopCapabilities, locate } from '../../src/files/desktopCaps';
import type { DiskBridge, DiskCaps, DiskRoot } from '../../src/files/diskBridge';

const data: DiskRoot = { id: 'data', name: 'WaypointMU folder', path: '/Users/me/.wpmu' };
const home: DiskRoot = { id: 'home', name: 'Home', path: '/Users/me' };
const fs: DiskRoot = { id: 'fs', name: 'Computer', path: '/' };
const roots = [data, home, fs];
const caps = { capabilities: [], policy: { mode: 'os' } } as unknown as DiskCaps;

describe('the File Manager goes anywhere the player can', () => {
  it('shows a path under the closest root', () => {
    expect(locate('/Users/me/.wpmu/home', roots)).toEqual({ root: data, path: 'home' });
    expect(locate('/Users/me/mush', roots)).toEqual({ root: home, path: 'mush' });
    expect(locate('/etc', roots)).toEqual({ root: fs, path: 'etc' });
  });
  it('takes a typed folder outside the one shown, and goes up out of it', async () => {
    const show = vi.fn();
    const bridge = { stat: async () => ({ kind: 'dir' }) } as unknown as DiskBridge;
    const c = desktopCapabilities({ bridge, root: data, caps, homeRoot: home, roots, show });
    expect(c.gotoPath!.resolve('~/mush/softcode/', '')).toBeNull();
    await c.gotoPath!.outside!.go('~/mush/softcode/', '');
    expect(show).toHaveBeenLastCalledWith(home, 'mush/softcode', false);
    c.above!();
    expect(show).toHaveBeenLastCalledWith(home, '', false);
  });
  it('offers nothing of this to a host limited to granted folders', () => {
    const c = desktopCapabilities({ bridge: {} as DiskBridge, root: data, caps, roots: [data], show: vi.fn() });
    expect(c.gotoPath!.outside).toBeUndefined();
    expect(c.above).toBeUndefined();
  });
});

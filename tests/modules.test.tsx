import { describe, expect, it } from 'vitest';
import { OBJECT_EDITOR, hasModule } from '@common/lib/modules';
import type { SessionInfo } from '@common/api/types';

const sess = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  name: id,
  host: 'h',
  port: 1,
  tls: false,
  state: 'connected',
  startedAt: 0,
  firstSeq: 0,
  lastSeq: 0,
  unread: 0,
  attached: 1,
  remoteEcho: false,
  via: 'direct',
  ...over,
});

describe('game modules', () => {
  it('the Object Editor module is for the MU* family only', () => {
    expect(hasModule(OBJECT_EDITOR, sess('a', { gameType: 'cobramush', gameFamily: 'mush' }))).toBe(true);
    expect(hasModule(OBJECT_EDITOR, sess('a', { gameType: 'other' }))).toBe(false);
    expect(hasModule(OBJECT_EDITOR, sess('a'))).toBe(false); // not detected yet
    expect(hasModule(OBJECT_EDITOR, undefined)).toBe(false);
  });
});

describe('the editor entry points follow the package', () => {
  const offer = { session: '', package: 'c/waypointmu/object-editor', id: 'object-editor', title: 'Object Editor', command: 'objedit', families: ['mush'] };
  const sess = { id: 'w', state: 'connected', gameFamily: 'mush' } as never;

  it('the screen reaches a world only while the package offers it, for a game it is for', async () => {
    const { editorOffered } = await import('@common/screens/objectEditor');
    expect(editorOffered([], sess)).toBe(false);
    expect(editorOffered([offer], sess)).toBe(true);
    expect(editorOffered([{ ...offer, session: 'w' }], sess)).toBe(true);
    expect(editorOffered([{ ...offer, session: 'other' }], sess)).toBe(false);
    expect(editorOffered([offer], { id: 'w', state: 'connected', gameFamily: 'diku' } as never)).toBe(false);
    expect(editorOffered([offer], { id: 'w', state: 'ended', gameFamily: 'mush' } as never)).toBe(false);
    expect(editorOffered([offer], undefined)).toBe(false);
  });

  it('View > Object Editor is off, with a hint, when its package does not offer it', async () => {
    const { MENUS, gateEditorItems } = await import('../src/components/menu/MenuBar');
    const find = (menus: typeof MENUS, action: string) =>
      menus.flatMap((m) => m.items).find((i) => i !== 'sep' && i.action === action) as { disabled?: boolean; hover?: string };
    const off = gateEditorItems([...MENUS], false);
    expect(find(off, 'editor').disabled).toBe(true);
    expect(find(off, 'editor').hover).toMatch(/not installed/);
    expect(find(gateEditorItems([...MENUS], true), 'editor').disabled).toBeFalsy();
  });
});

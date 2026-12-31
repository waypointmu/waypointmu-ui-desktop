import { describe, expect, it } from 'vitest';
import { parseState, stateText } from '../../src/online/sync/controller';
import { chosen, setRule, type Rules } from '../../src/online/sync/rules';
import { markOf, nameOf } from '../../src/online/sync/marks';
import { useSync, type SyncState } from '../../src/online/sync/service';

const at = { folder: '/u/.wpmu/home', places: { '.wpmurc': '/u/.wpmurc' } };

describe('what is chosen', () => {
  it('is nothing until the player says, and a folder counts for new files in it', () => {
    const r: Rules = {};
    expect(chosen(r, 'a/b.txt')).toBe(false);
    setRule(r, 'a/', true);
    expect(chosen(r, 'a/later.txt')).toBe(true);
    expect(chosen(r, 'other.txt')).toBe(false);
    setRule(r, 'a/b.txt', false);
    expect(chosen(r, 'a/b.txt')).toBe(false);
    setRule(r, 'a/', false);
    expect(r).toEqual({});
  });

  it('takes a startup file only by name', () => {
    const r: Rules = {};
    setRule(r, '', true);
    expect(chosen(r, 'x.txt')).toBe(true);
    expect(chosen(r, '.wpmurc')).toBe(false);
    setRule(r, '.wpmurc', true);
    setRule(r, '', false);
    expect(chosen(r, '.wpmurc')).toBe(true);
  });

  it('keeps the choices of the first version', () => {
    const s = parseState('{"keyId":"k","selected":["a.txt"],"base":{}}');
    expect(s.rules).toEqual({ 'a.txt': true });
    expect(parseState(stateText(s))).toEqual(s);
  });
});

describe('places in the File Manager', () => {
  it('have a name only inside what can sync', () => {
    expect(nameOf(at, '/u/.wpmurc', false)).toBe('.wpmurc');
    expect(nameOf(at, '/u/.wpmu/home', true)).toBe('');
    expect(nameOf(at, '/u/.wpmu/home/a', true)).toBe('a/');
    expect(nameOf(at, '/u/.wpmu/home/a/b.txt', false)).toBe('a/b.txt');
    for (const p of ['/u', '/u/notes.txt', '/u/.wpmu/client.json', '/u/.wpmu/homer/x', '/u/.wpmu/home/.wpmurc', '/u/.wpmu/home/.wpmu/x']) expect(nameOf(at, p, false)).toBeNull();
  });

  it('are marked only when chosen', () => {
    const s: SyncState = { ...useSync.getState(), ...at, phase: 'ready', rules: { 'a/': true }, rows: [{ path: 'a/x', startup: false, selected: true, state: 'blocked', why: 'no', local: true }] };
    expect(markOf(s, '/u/.wpmu/home/a', true)?.mark).toBe('failed');
    expect(markOf(s, '/u/.wpmu/home/a/new', false)?.mark).toBe('changed');
    expect(markOf(s, '/u/.wpmu/home/b', false)).toBeNull();
    expect(markOf(s, '/u/elsewhere', false)).toBeNull();
  });
});

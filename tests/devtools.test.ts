import { describe, expect, it } from 'vitest';
import { hexDump, matches, printable, summary } from '../src/devtools/format';
import { focusRing, useDevTools } from '@common/devtools/store';
import { winnav } from '@common/devtools/winnav';
import { preview } from '../src/devtools/ObjectTree';
import type { Frame } from '@common/devtools/types';

const gmcp: Frame = {
  seq: 1,
  t: 0,
  session: 'w',
  dir: 'in',
  kind: 'sb',
  optName: 'GMCP',
  proto: 'gmcp',
  name: 'Char.Vitals',
  value: { hp: 92 },
};

describe('devtools format', () => {
  it('summarises and filters frames as the engine does', () => {
    expect(summary(gmcp)).toBe('SB GMCP Char.Vitals {"hp":92}');
    expect(matches(gmcp, 'gmcp vitals')).toBe(true);
    expect(matches(gmcp, 'gmcp -vitals')).toBe(false);
    expect(summary({ ...gmcp, kind: 'text', text: 'hi\r\n\x1b[1m', value: undefined })).toBe(
      'text hi\\r\\n\\e[1m',
    );
    expect(printable('\x07')).toBe('\\x07');
    expect(hexDump(new Uint8Array([104, 105, 255]))[0]).toMatch(/^0000 {2}68 69 ff +hi\.$/);
  });
  it('previews a closed tree', () => {
    expect(
      preview({
        type: 'table',
        text: 'table {2}',
        children: [{ key: 'hp', value: { type: 'number', text: '1' } }],
      }),
    ).toBe('{hp: 1}');
  });
});

describe('devtools store and panel focus', () => {
  it('keeps messages, clears and pauses', () => {
    const s = useDevTools.getState();
    s.load({ net: [gmcp], events: [], logs: [], sessions: [], langs: ['lua'], recording: false, dropped: 0 });
    s.setPaused(true);
    s.take([{ t: 'net', net: { ...gmcp, seq: 2 } }]);
    expect(useDevTools.getState().net).toHaveLength(1);
    s.setPaused(false);
    expect(useDevTools.getState().net).toHaveLength(2);
    s.take([{ t: 'clear', panel: 'net' }]);
    expect(useDevTools.getState().net).toHaveLength(0);
  });
  it('cycles the ring of the world and the docked panel', () => {
    useDevTools.setState({ open: false, popped: false, focus: 'world' });
    expect(focusRing()).toEqual(['world']);
    expect(winnav('next')).toBe(true);
    expect(useDevTools.getState().focus).toBe('world');
    useDevTools.getState().setOpen(true);
    expect(useDevTools.getState().focus).toBe('world'); // opening does not take the focus
    winnav('next');
    expect(useDevTools.getState().focus).toBe('devtools');
    winnav('world');
    expect(useDevTools.getState().focus).toBe('world');
    winnav('goto', '2');
    expect(useDevTools.getState().focus).toBe('devtools');
    winnav('focus', 'on');
    expect(useDevTools.getState().focusMode).toBe(true);
    expect(winnav('close')).toBe(true);
    expect(useDevTools.getState().open).toBe(false);
  });
});

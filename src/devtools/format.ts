// Frame text for the Network panel: the same summaries and filter as the engine's
// devtools.Summary and devtools.Matches, so both clients read alike.
import type { Frame } from '@common/devtools/types';

export function printable(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '\r') out += '\\r';
    else if (ch === '\n') out += '\\n';
    else if (c === 0x1b) out += '\\e';
    else if (c < 0x20 || c === 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
    else out += ch;
  }
  return out;
}

export function compact(v: unknown): string {
  let s = '';
  try {
    s = JSON.stringify(v);
  } catch {
    s = String(v);
  }
  return s.length > 400 ? s.slice(0, 400) + '…' : s;
}

export function bytes(raw?: string): Uint8Array {
  if (!raw) return new Uint8Array();
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hexDump(b: Uint8Array): string[] {
  const out: string[] = [];
  for (let off = 0; off < b.length; off += 16) {
    const row = b.slice(off, off + 16);
    const hex = Array.from(row, (c) => c.toString(16).padStart(2, '0')).join(' ');
    const asc = Array.from(row, (c) => (c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '.')).join('');
    out.push(`${off.toString(16).padStart(4, '0')}  ${hex.padEnd(47)}  ${asc}`);
  }
  return out;
}

export function summary(f: Frame): string {
  switch (f.kind) {
    case 'text':
      if (f.redacted && f.len) return `text (typed with echo off: ${f.len} bytes, not recorded)`;
      return 'text ' + printable(f.text ?? '');
    case 'cmd':
      return f.cmd ?? '';
    case 'neg':
      return `${f.cmd} ${f.optName}`;
    case 'sb': {
      let s = 'SB ' + f.optName;
      if (f.name) s += ' ' + f.name;
      if (f.value !== undefined && f.value !== null) s += ' ' + compact(f.value);
      else if (f.text) s += ' ' + printable(f.text);
      return s;
    }
    default:
      return f.text ?? f.kind;
  }
}

export function matches(f: Frame, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay =
    `${f.dir} ${f.kind} ${f.proto ?? ''} ${f.session} ${summary(f)}`.toLowerCase();
  return words.every((w) =>
    w.startsWith('-') && w.length > 1 ? !hay.includes(w.slice(1)) : hay.includes(w),
  );
}

export function clock(t: number): string {
  const d = new Date(t);
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

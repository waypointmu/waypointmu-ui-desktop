// Which files hold a game login, so that sync never uploads one. The /addworld reading is copied from
// the web client (webui/src/platform/sync/secrets.ts).
const TAG = 'wpmu-sealed:v1:';
/** Where the passwords are in a file: the span of each, and what it belongs to. */
interface Slot {
  from: number;
  to: number;
  owner: string;
  value: string;
  quote(v: string): string;
}

const wq = (v: string): string => (v !== '' && !/[ \t\r\n"\\]/.test(v) ? v : '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"');
const sq = (v: string): string => '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

function words(line: string, start: number, sep: RegExp, end: string): { from: number; to: number; value: string }[] {
  const out: { from: number; to: number; value: string }[] = [];
  let i = start;
  while (i < line.length) {
    while (i < line.length && sep.test(line[i])) i++;
    if (i >= line.length || line[i] === end) break;
    const from = i;
    let value = '';
    let quote = '';
    for (; i < line.length; i++) {
      const c = line[i];
      if (c === '\\' && i + 1 < line.length) value += line[++i];
      else if (quote) {
        if (c === quote) quote = '';
        else value += c;
      } else if (c === '"' || c === "'") quote = c;
      else if (sep.test(c) || c === end) break;
      else value += c;
    }
    out.push({ from, to: i, value });
  }
  return out;
}

function slots(text: string): Slot[] {
  const out: Slot[] = [];
  let at = 0;
  for (const line of text.split('\n')) {
    const add = /^(\s*\/addworld)\s/.exec(line);
    const call = /^(\s*\/test\s+addworld\()/.exec(line);
    if (add) {
      const all = words(line, add[1].length, /[ \t\r]/, '');
      let i = 0;
      while (i < all.length && line[all[i].from] === '-') i++;
      const pos = all.slice(i);
      const isDefault = pos[0]?.value.toLowerCase() === 'default';
      if (pos.length === 5 || pos.length === 6 || (isDefault && (pos.length === 3 || pos.length === 4)))
        out.push({ from: at + pos[2].from, to: at + pos[2].to, owner: pos[0].value, value: pos[2].value, quote: wq });
    } else if (call) {
      const args = words(line, call[1].length, /[ \t,]/, ')');
      if (args.length >= 6) out.push({ from: at + args[5].from, to: at + args[5].to, owner: args[0].value, value: args[5].value, quote: sq });
    }
    at += line.length + 1;
  }
  return out;
}

/** Why this file must stay here, or null. A password the web client sealed is not one. */
export function refusal(data: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return null;
  }
  const login = /^[ \t]*(\/send[ \t].*)?connect[ \t]+("[^"]*"|\S+)[ \t]+\S+/im.test(text);
  return login || slots(text).some((s) => s.value !== '' && !s.value.startsWith(TAG)) ? 'holds a game password, so it is not uploaded' : null;
}

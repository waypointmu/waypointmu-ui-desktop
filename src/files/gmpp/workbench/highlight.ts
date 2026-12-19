// SPDX-License-Identifier: GPL-3.0-or-later
// A small MUSH highlighter for the rows of the output viewer: it classes pieces of a line, nothing more.
// (The editor has the full CodeMirror one; a read-only row of a long list does not need a parser.)
export type Tok = { text: string; cls: string };

const RULES: [RegExp, string][] = [
  [/^\\(?:COBRALAUNCH_USER|GMPP)\b.*$/, 'wbo-marker'],
  [/^[&@][A-Za-z_][\w-]*/, 'wbo-cmd'],
  [/^%[0-9a-zA-Z#!@:|+]|^%\{[^}]*\}|^%q[0-9a-z]/, 'wbo-sub'],
  [/^[A-Za-z_][\w.]*(?=\()/, 'wbo-fn'],
  [/^#-?\d+/, 'wbo-dbref'],
  [/^[[\](){}]/, 'wbo-brk'],
  [/^[=;,]/, 'wbo-punct'],
  [/^[^&@%[\](){}=;,#\\A-Za-z_]+|^[A-Za-z_][\w.]*|^./, ''],
];

/** Splits one line into classed pieces. Nothing is dropped: the pieces join to the line. */
export function highlight(line: string): Tok[] {
  const out: Tok[] = [];
  let rest = line;
  let guard = line.length + 4;
  while (rest && guard-- > 0) {
    let hit: [string, string] | null = null;
    for (const [re, cls] of RULES) {
      const m = re.exec(rest);
      if (m && m[0].length) {
        hit = [m[0], cls];
        break;
      }
    }
    const [text, cls] = hit ?? [rest[0], ''];
    const last = out[out.length - 1];
    if (last && last.cls === cls) last.text += text;
    else out.push({ text, cls });
    rest = rest.slice(text.length);
  }
  return out;
}

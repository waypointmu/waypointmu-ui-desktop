// SPDX-License-Identifier: GPL-3.0-or-later
// MUSH / umpp files in the File Manager: the gmpp-class highlighter (umpp mode: comments, directives,
// macros and the MUSH layer; common lib/mushcode/gmpp), bracket marks and bracket checker. With a host
// (gmpp.highlight on the bridge) gmpp's own tokens refine the local ones. Formatting (Expand / Collapse)
// is registered by gmppExtensions (FilesExtensions.formats).
import { linter, lintGutter } from '@codemirror/lint';
import type { Extension } from '@codemirror/state';
import { checkBalance } from '@common/lib/mushcode';
import type { HighlightHost } from '@common/lib/mushcode/gmpp';
import { mushBracketMatch, mushHighlight } from '../components/codeeditor/extensions';

export const makeMushLanguage = (host?: HighlightHost) => async (): Promise<Extension> => [
  mushHighlight({ mode: 'umpp', overlay: host ? { host, dev: import.meta.env.DEV } : undefined }),
  mushBracketMatch,
  lintGutter(),
  linter(
    (view) => {
      const length = view.state.doc.length;
      return checkBalance(view.state.doc.toString(), { mode: 'lenient' }).map((i) => ({
        from: Math.min(i.index, length),
        to: Math.min(i.index + 1, length),
        severity: 'error' as const,
        message: i.message,
        source: 'brackets',
      }));
    },
    { delay: 150 },
  ),
];

/** Without a bridge: the local highlighter alone. */
export const mushLanguage = makeMushLanguage();

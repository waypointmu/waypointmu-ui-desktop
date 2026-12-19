// SPDX-License-Identifier: GPL-3.0-or-later
// MUSH files in the File Manager: the app's own highlighter, bracket marks and bracket checker
// (the same the command window editor uses). Formatting (Expand / Collapse) is left for the editor
// libraries: TODO(gmpp / editor-common) register FilesExtensions.formats here.
import { linter, lintGutter } from '@codemirror/lint';
import type { Extension } from '@codemirror/state';
import { checkBalance } from '@common/lib/mushcode';
import { mushBracketMatch, mushHighlight } from '../components/codeeditor/extensions';

export const mushLanguage = async (): Promise<Extension> => [
  mushHighlight,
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

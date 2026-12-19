import { Decoration, ViewPlugin } from '@codemirror/view';
import type { DecorationSet, EditorView, ViewUpdate } from '@codemirror/view';
import { mushSyntax, SYNTAX_LIMIT } from '@common/lib/mushcode/gmpp';
import type { MushSyntaxOptions } from '@common/lib/mushcode/gmpp';
import { matchBracketAt } from '@common/lib/mushcode';

/** Above this many characters syntax highlighting is skipped (keeps typing responsive). */
export const HIGHLIGHT_LIMIT = SYNTAX_LIMIT;

/**
 * Syntax highlighting of MUSH softcode and umpp: gmpp's token classes (`gm-*`, styles/mushsyntax.css),
 * painted at once by the local tokenizer and refined by gmpp's overlay when `overlay` has a host.
 * The default mode is plain MUSH (a command window, an attribute value); `umpp` adds the preprocessor
 * layer (comments, directives, macros) for source files.
 */
export const mushHighlight = (options: MushSyntaxOptions = { mode: 'mush' }) => mushSyntax(options);

const matchMark = Decoration.mark({ class: 'mc-bracket-match' });

/** Highlights the bracket pair at the cursor. */
export const mushBracketMatch = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = compute(view);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.selectionSet) this.decorations = compute(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

function compute(view: EditorView): DecorationSet {
  const { doc, selection } = view.state;
  if (doc.length > HIGHLIGHT_LIMIT || !selection.main.empty) return Decoration.none;
  const m = matchBracketAt(doc.toString(), selection.main.head);
  if (!m) return Decoration.none;
  return Decoration.set([matchMark.range(m.open, m.open + 1), matchMark.range(m.close, m.close + 1)]);
}

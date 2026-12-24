import '../src/desktopParts';
import { standardThemes } from '@common/api/mock-themes';
import { setThemes } from '@common/themes';

import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { beforeEach } from 'vitest';
import { forgetFilesState } from '@common/files';
import { clearDrafts } from '@common/lib/drafts';
import { resetAnnouncements } from '@common/a11y/announce';
import { resetHandoff } from '@common/lib/inputHandoff';
import { forgetBindings } from '../src/files/gmpp/binding';

// a busy machine (CI, or a build running beside) is slow to lazy-load the help and the rules dialogs: waitFor/findBy wait longer than the
// 1 s default, and a test may take longer than 5 s; a test that passes is no slower
configure({ asyncUtilTimeout: 6000 });

// the File Manager keeps its state for the next time it opens (in memory): every test starts without it
beforeEach(() => {
  forgetFilesState();
  forgetBindings();
  // an unsent line is kept per world now (and on disk): what one test typed must not come back in the next
  clearDrafts();
  // the announcer holds speech back (a pacer queue and its timer live in the module): one test's held lines must not be spoken in the next
  resetAnnouncements();
  resetHandoff();
  try {
    for (const k of Object.keys(window.localStorage)) if (k.startsWith('squat.input.')) window.localStorage.removeItem(k);
  } catch {
    /* no storage */
  }
  try {
    window.sessionStorage.removeItem('wpf-sidebar-tab');
    window.sessionStorage.removeItem('wpmu.workbench.tab');
  } catch {
    /* no storage */
  }
});

if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

// jsdom has no scrolling APIs; the virtualised lists call them.
for (const m of ['scrollBy', 'scrollTo'] as const) {
  if (typeof Element.prototype[m] !== 'function') {
    (Element.prototype as unknown as Record<string, unknown>)[m] = function () {};
  }
}

// jsdom lacks the layout APIs CodeMirror measures with (the command window editor mode uses it).
{
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  const rects = Object.assign([], { item: () => null }) as unknown as DOMRectList;
  if (typeof Range !== 'undefined') {
    if (!Range.prototype.getBoundingClientRect) Range.prototype.getBoundingClientRect = () => rect as DOMRect;
    if (!Range.prototype.getClientRects) Range.prototype.getClientRects = () => rects;
  }
  if (!document.elementFromPoint) document.elementFromPoint = () => null;
}

// The help content is read at run time from the installed help package; the tests use the build of the fixture
// (testdata/libs/help, the minimum version) that build-help.mjs writes before every run.
{
  const { setHelpData } = await import('@common/help/data');
  const topics = (await import('@common/help/generated/topics.json')).default;
  const index = (await import('@common/help/generated/search-index.json')).default;
  setHelpData(topics as never, index as never);
}

// Two siblings with one key leave copies on screen that React never removes (the ended strips that covered a
// world's text), and React only warns. Any test that renders such a pair fails.
{
  const repeated: string[] = [];
  const error = console.error.bind(console);
  console.error = (...a: unknown[]) => {
    if (String(a[0]).includes('two children with the same key')) repeated.push(String(a[1]));
    error(...a);
  };
  afterEach(() => {
    const keys = repeated.splice(0);
    if (keys.length) throw new Error(`React: repeated sibling key ${keys[0]}`);
  });
}

setThemes({ themes: standardThemes(), problems: [] }); // the engine has answered

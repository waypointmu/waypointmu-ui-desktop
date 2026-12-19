// Dev only (vite serve, /files-preview.html): the File Manager on the in-memory disk and the mock gmpp host, with no Go side.
// ?theme=light|dark  ?width=NNN (the card's width)  ?file=proj/space.mush is opened by the page's own script, see below.
import '@common/styles/app.css';
import '@common/components/brand/theme-waypointmu.css';
import { applyTheme, fallbackTheme } from '@common/themes';
import lightTheme from '@common/api/mock-themes/light.json';
import { createRoot } from 'react-dom/client';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockDiskBridge } from '../../src/files/mockDiskBridge';
import { workbenchHost, PROJECT_FILES } from './workbenchFixtures';

// the mock host uses Buffer for a token
(globalThis as unknown as { Buffer: unknown }).Buffer ??= { from: (s: string) => ({ toString: () => btoa(unescape(encodeURIComponent(s))) }) };

const q = new URLSearchParams(location.search);
applyTheme(q.get('theme') === 'light' ? (lightTheme as never) : fallbackTheme);
const files: Record<string, string> = {
  ...PROJECT_FILES,
  'notes.txt': 'Remember to back up.\n',
  'readme.md': '# Hello\n',
  'worlds/tiny.world': 'x\n',
  'worlds/space.tf': ';; script\n',
  'pics/logo.png': 'x',
  'data.json': '{}\n',
};
const bridge = new MockDiskBridge({ roots: { home: { path: '/Users/me/work', files } }, policy: { mode: 'os', ...(q.get('trash') ? { trash: 'app' } : {}) } as never });
const { host } = workbenchHost();
createRoot(document.getElementById('root')!).render(<FileManagerScreen bridge={bridge} gmpp={q.get('gmpp') === '0' ? null : host.bridge()} onClose={() => {}} />);

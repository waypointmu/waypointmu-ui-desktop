// Dev only (vite serve, /files-preview.html): the File Manager on the in-memory disk and the mock gmpp host, with no Go side.
// ?theme=light|dark  ?width=NNN (the card's width)  ?file=proj/space.mush is opened by the page's own script, see below.
import '@common/styles/app.css';
import '@common/components/brand/theme-waypointmu.css';
import { applyTheme, fallbackTheme } from '@common/themes';
import lightTheme from '@common/api/mock-themes/light.json';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FileManagerScreen } from '../../src/files/FileManagerScreen';
import { MockDiskBridge } from '../../src/files/mockDiskBridge';
import { workbenchHost, PROJECT_FILES } from './workbenchFixtures';
import { scriptGame } from './previewGame';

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
// a copy of a real project, put in by the screenshot script (window.__scratch: path -> text, under proj/); never committed
const scratch = (window as unknown as { __scratch?: Record<string, string> }).__scratch;
if (scratch) for (const k of Object.keys(files)) if (k.startsWith('proj/')) delete files[k];
if (scratch) Object.assign(files, scratch);
const bridge = new MockDiskBridge({ roots: { home: { path: '/Users/me/work', files } }, policy: { mode: 'os', ...(q.get('trash') ? { trash: 'app' } : {}) } as never });
const { host } = workbenchHost();
if (q.get('sim') !== '0') scriptGame(host, { upload: q.get('upload') === 'fail' ? 'fail' : 'ok', tracked: !!q.get('tracked'), recog: (['close', 'other'] as const).find((x) => x === q.get('recog')) ?? 'original' });
host.on('gmpp.upload.plan', () => ({ planId: 'p1', compiled: { commands: 7, creates: 0 }, schedule: { stage: 'full', steps: [], problems: [], creates: [{ Decl: { Name: 'SHIP_OBJ', ObjName: 'Ship Registry', Type: 'thing' }, Action: 'create' }], decls: [], commands: 7, captures: 2 } }));
// the open games: ?games=two (default one), ?games=none, ?games=disconnected (one up, one connecting)
const games = q.get('games') ?? (q.get('nogame') ? 'none' : 'two');
if (games === 'none') host.sessions([]);
else if (games === 'one') host.sessions([{ id: 's1', name: 'Space', host: 'localhost', port: 4201, account: 'TASpace' }]);
else if (games === 'unnamed') host.sessions([{ id: 's1', name: 'unnamed1', host: 'localhost', port: 4201, account: 'Wizard' }]);
else host.sessions([{ id: 's1', name: 'Space', host: 'localhost', port: 4201, account: 'TASpace' }, { id: 's2', name: 'Dungeon', host: 'dungeon.example', port: 4300, account: 'Hero' }, ...(games === 'disconnected' ? [{ id: 's3', name: 'Old Realm', host: 'old.example', port: 4000, state: 'connecting' }] : [])], 's2');
// closing the File Manager shows a stand-in for the game; opening it again must find the manager where it was left
function Preview() {
  const [open, setOpen] = useState(true);
  return open ? (
    <FileManagerScreen bridge={bridge} gmpp={q.get('gmpp') === '0' ? null : host.bridge()} onClose={() => setOpen(false)} />
  ) : (
    <div style={{ padding: 40, color: '#ccc', fontFamily: 'system-ui' }}>
      <h2>The game</h2>
      <p>The File Manager is closed.</p>
      <button type="button" onClick={() => setOpen(true)}>Open File Manager</button>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);

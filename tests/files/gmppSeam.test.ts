// The seam: gmpp is reached through GmppBridge only (one place names the host binding), files only through
// FileBackend, and nothing of the page bypasses either. Checked on the source, and in a run.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../../src/files');
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
const code = (p: string): string => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sources = walk(root).map((p) => [relative(root, p), code(p)] as const);
const gmppFiles = sources.filter(([f]) => f.startsWith('gmpp/') || /^(gmpp|mockGmpp)/.test(f));

describe('the gmpp code of the File Manager', () => {
  it('has files, and they are the ones this test looks at', () => {
    expect(gmppFiles.map(([f]) => f).sort()).toEqual(expect.arrayContaining(['gmppBridge.ts', 'gmppExtensions.tsx', 'gmppTypes.ts', 'gmpp/GamePanel.tsx', 'gmpp/UploadDialog.tsx', 'gmpp/InitDialog.tsx', 'mockGmppHost.ts']));
  });

  it('names the host binding, the runtime and the event only in gmppBridge.ts (and diskBridge.ts for its own)', () => {
    const doors = /window\.go\b|\.runtime\b|EventsOn|DiskCall|GmppCall|wailsjs|XMLHttpRequest|indexedDB/;
    const bad = [...gmppFiles, ...sources.filter(([f]) => f === 'FileManagerScreen.tsx')].filter(([f, c]) => doors.test(c) && !['gmppBridge.ts', 'mockGmppHost.ts'].includes(f)).map(([f]) => f);
    expect(bad).toEqual([]);
    // the screen's one use of storage is the root it remembers, as before
    expect(sources.find(([f]) => f === 'FileManagerScreen.tsx')![1].match(/localStorage/g)!.length).toBe(2);
  });

  it('touches files only through the FileBackend it is given: no node, no disk bridge', () => {
    const bad = gmppFiles.filter(([f, c]) => /from\s+'node:|from\s+'fs'|diskBridge'|DiskBridge\b/.test(c) && f !== 'gmppBridge.ts').map(([f]) => f);
    expect(bad).toEqual([]);
    // the panels that write do it with backend.write / mkdir
    expect(sources.find(([f]) => f === 'gmpp/GamePanel.tsx')![1]).toMatch(/backend\.write\(/);
  });

  it('has no screen that calls a method by name: the panels use the typed bridge methods', () => {
    const bad = gmppFiles.filter(([f, c]) => /['"`]gmpp\.[a-z]/.test(c) && !['gmppBridge.ts', 'mockGmppHost.ts', 'gmppExtensions.tsx'].includes(f)).map(([f]) => f);
    expect(bad).toEqual([]);
  });

  it('holds no password: nothing stored, nothing logged', () => {
    // the workbench remembers names and pane choices in one small module of its own, which never mentions a password
    const bad = gmppFiles.filter(([f, c]) => /localStorage|sessionStorage|console\./.test(c) && !['gmppBridge.ts', 'gmpp/workbench/storage.ts'].includes(f)).map(([f]) => f);
    expect(bad).toEqual([]);
    expect(sources.find(([f]) => f === 'gmpp/workbench/storage.ts')![1]).not.toMatch(/password/i);
  });
});

// SPDX-License-Identifier: GPL-3.0-or-later
//
// gmpp in the File Manager, through the extension points of the shared module (FilesExtensions):
//   detectType  files whose name does not say what they are (gmpp.detect on their first bytes)
//   findings    diagnostics for the editor's gutter (gmpp.updateFile, gmpp.lint) for MUSH / umpp text of a project
//   formats     Expand, Collapse and Format (gmpp.expand / collapse / format), replacing the object editor's hooks
//   workspace   the Game / Project files pane of a folder that is a gmpp project (gmpp.projectFor)
//   workbench   the umpp workbench for MUSH / umpp files: build options, include tree, output, defines, dry run
// Every one steps aside by itself when the bridge says unsupported: the file manager then behaves as it did.
import type { FilesExtensions, Finding, FormatAction, WorkspaceProps } from '@common/files';
import { GmppError, type GmppAvailability, type GmppBridge } from './gmppBridge';
import type { GmppProjectRef } from './gmppTypes';
import { GmppWorkspace, type GmppWorkspaceInfo } from './gmpp/GmppWorkspace';
import { gmppHighlightHost } from './gmppHighlight';
import { makeMushLanguage } from './mushLanguage';
import { claimedDirFor, findingsClaimed } from './gmpp/workbench/claims';
import { workbenchExtension } from './gmpp/workbench/useWorkbench';
import { baselineFinding } from './gmpp/baselineStore';

/** The file type id of a detection kind (see fileTypes.ts), or null: no opinion. */
export function typeOfKind(kind: string, confidence: number): string | null {
  if (confidence < 0.5) return null;
  switch (kind) {
    case 'umpp-source':
    case 'mush-softcode':
    case 'mush-dump':
      return 'mush';
    case 'gmpp-project':
      return 'json';
    default:
      return null;
  }
}

const unsupported = (e: unknown): boolean => e instanceof GmppError && (e.code === 'unsupported' || e.code === 'disabled');
const sev = (s: string): Finding['severity'] => (s === 'error' || s === 'warning' ? s : 'info');
const slash = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')));

export interface GmppExtensionInput {
  /** the app's way to pick a game connection (opens the Worlds dialog) */
  connect?: () => void;
  bridge: GmppBridge;
  root: string;
  avail: GmppAvailability;
}

/** The pieces of FilesExtensions that gmpp supplies. */
export function gmppExtensions({ bridge, root, avail, connect }: GmppExtensionInput): Pick<FilesExtensions, 'detectType' | 'findings' | 'formats' | 'workspace' | 'mushLanguage' | 'workbench'> {
  const refs = new Map<string, { at: number; ref: GmppProjectRef | null }>();
  /** the project that owns a file, for a few seconds */
  const projectOf = async (path: string): Promise<GmppProjectRef | null> => {
    const dir = slash(path);
    const hit = refs.get(dir);
    if (hit && Date.now() - hit.at < 5000) return hit.ref;
    let ref: GmppProjectRef | null = null;
    try {
      const r = await bridge.projectFor(root, path);
      ref = r.found ? r : null;
    } catch {
      ref = null;
    }
    refs.set(dir, { at: Date.now(), ref });
    return ref;
  };

  const Panel = (p: WorkspaceProps) => <GmppWorkspace {...p} bridge={bridge} root={root} connect={connect} />;

  return {
    mushLanguage: makeMushLanguage(gmppHighlightHost(bridge), async (path) => {
      const ref = await projectOf(path);
      const dir = ref?.dir !== undefined && ref.role !== 'none' && ref.found ? ref.dir : claimedDirFor(root, path);
      if (dir === null || dir === undefined) return null;
      const file = dir === '.' || dir === '' ? path : path.startsWith(dir + '/') ? path.slice(dir.length + 1) : null;
      return file === null ? null : { root, dir, file };
    }),
    workbench: workbenchExtension({ bridge, root, avail, connect }),
    detectType: async ({ path, head }) => {
      try {
        const d = await bridge.detect(path.slice(path.lastIndexOf('/') + 1), head);
        return typeOfKind(d.kind, d.confidence);
      } catch {
        return null;
      }
    },
    findings: async ({ path, typeId, text }) => {
      if (typeId !== 'mush') return null;
      const ref = await projectOf(path);
      if (!ref?.dir || ref.rel === undefined || ref.role === 'none') return null;
      const dir = ref.dir;
      // an active workbench of this project is the one source of findings (one updateFile, one lint per edit)
      if (findingsClaimed(root, dir)) return null;
      const name = path.startsWith(dir + '/') ? path.slice(dir.length + 1) : (ref.rel ?? path);
      try {
        const u = await bridge.updateFile(root, dir, name, text);
        const out: Finding[] = u.diagnostics.filter((d) => !d.file || d.file === name).map((d) => ({ severity: sev(d.severity), message: d.message, line: d.line }));
        const held = baselineFinding(root, dir, name);
        if (held) out.push(held);
        try {
          for (const f of await bridge.lint(root, dir, name)) {
            if (f.file && f.file !== name) continue;
            const line = f.line ?? 0;
            if (!out.some((o) => o.line === line && o.message === f.message)) out.push({ severity: sev(f.severity), message: f.label ? `${f.label}: ${f.message}` : f.message, line });
          }
        } catch (e) {
          if (!unsupported(e)) throw e;
        }
        return out;
      } catch (e) {
        if (unsupported(e)) return null;
        throw e;
      }
    },
    formats: async (typeId): Promise<FormatAction[]> => {
      if (typeId !== 'mush' || !avail.text) return [];
      const note = (n: number): string | undefined => (n ? `${n} line${n === 1 ? '' : 's'} could not be read with certainty and ${n === 1 ? 'was' : 'were'} left as written.` : undefined);
      const wrap =
        (f: (text: string) => Promise<{ text: string; messages: unknown[] }>) =>
        async (text: string): Promise<{ text: string; note?: string }> => {
          try {
            const r = await f(text);
            return { text: r.text, note: note(r.messages.length) };
          } catch (e) {
            throw new Error(unsupported(e) ? 'Not available in this build.' : e instanceof Error ? e.message : String(e));
          }
        };
      return [
        { id: 'expand', label: 'Expand', run: wrap((t) => bridge.expand(t)) },
        { id: 'collapse', label: 'Collapse', run: wrap((t) => bridge.collapse(t)) },
        { id: 'format', label: 'Format', run: wrap((t) => bridge.format(t)) },
      ];
    },
    workspace: {
      marker: 'gmpp-project.json',
      probe: async ({ cwd }) => {
        try {
          const ref = await bridge.projectFor(root, cwd ? `${cwd}/gmpp-project.json` : 'gmpp-project.json');
          if (!ref.found) return null;
          const info: GmppWorkspaceInfo = { project: ref, live: avail.live };
          return info;
        } catch {
          return null;
        }
      },
      Panel,
    },
  };
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench controller: the hook the File Manager calls on every render (FilesExtensions.workbench). For a
// MUSH / umpp file it finds the project (gmpp.projectFor) or, with no gmpp-project.json, the main file the user
// chose for the folder, keeps a WorkbenchStore for it, and hands the panel its parts: toolbar, include tree,
// Output pane, results tabs, status bar, the editor's off lines, findings and keys. For anything else it
// returns null and the File Manager is exactly what it was.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { EditorAt, Finding, WorkbenchExtension, WorkbenchHost, WorkbenchParts } from '@common/files';
import { shown } from '@common/files';
import type { GmppAvailability, GmppBridge } from '../../gmppBridge';
import type { GmppGameProfile, GmppProjectRef, GmppRootCandidate, GmppSymbolInfo } from '../../gmppTypes';
import { GmppEnvProvider, sayError } from '../shared';
import type { WorkspaceTabContext } from '../GmppWorkspace';
import { UploadDialog } from '../UploadDialog';
import { UploadGate, type Gate } from './UploadGate';
import { useGameBinding } from '../binding';
import { askVerify, useSync, whyNoVerify } from '../syncStore';
import { useRestoredCheck } from '../checkCache';
import { baselineFinding, useBaseline } from '../baselineStore';
import { chipText } from '../GameChip';
import { ConfigPlanDialog } from './ConfigPlanDialog';
import { DefineManager } from './DefineManager';
import { useWb, WbProvider, type Prefs, type SyncTarget, type WbContext } from './context';
import { Help } from './Help';
import { IncludePane } from './IncludePane';
import { OutputPane } from './OutputPane';
import { Results } from './Results';
import { StatusBar } from './StatusBar';
import { claimFindings } from './claims';
import { absOf, dirPrefix, offList, relTo, slash, WorkbenchStore, type WbState } from './store';
import { mainKey, PREFS_KEY, read, readDrawerTab, recentKey, write, writeDrawerTab } from './storage';
import './tabs';
import './workbench.css';

const DEFAULT_PREFS: Prefs = { sync: true, outputMode: 'tab', overrides: false };

const isMushPath = (p: string): boolean => /\.(mush|minc|umpp)$/i.test(p) || !/\.[^/]+$/.test(p.slice(p.lastIndexOf('/') + 1));

export function workbenchExtension(input: { bridge: GmppBridge; root: string; avail: GmppAvailability; /** opens the app's way to pick a game connection (the Worlds dialog) */ connect?: () => void }): WorkbenchExtension {
  return { useController: (host) => useWorkbench(host, input.bridge, input.root, input.avail, input.connect) };
}

const idle = new WorkbenchStore({} as GmppBridge, '', '', { hasProjectFile: false });

function useWorkbench(host: WorkbenchHost, bridge: GmppBridge, root: string, avail: GmppAvailability, connect?: () => void): WorkbenchParts | null {
  const { openPath, openTypeId } = host;
  const enabled = openPath !== null && openTypeId === 'mush' && isMushPath(openPath);

  // ---- which project the open file belongs to
  const folder = openPath === null ? '' : openPath.startsWith(dirPrefix(host.cwd)) && host.cwd !== '' ? host.cwd : slash(openPath);
  // what projectFor said, kept: a file of a project that is already known needs no new question, so that moving
  // between the files of a project keeps the workbench (and its build) where it is
  const [known, setKnown] = useState<{ ref: GmppProjectRef | null; folder: string }[]>([]);
  const hit = enabled && openPath !== null ? known.find((k) => (k.ref ? relTo(k.ref.dir ?? '.', openPath) !== null : k.folder === folder)) : undefined;
  const askKey = enabled && !hit ? `${root}|${folder}|${openPath}` : '';
  useEffect(() => {
    if (!askKey || openPath === null) return;
    let late = false;
    bridge
      .projectFor(root, openPath)
      .then((r) => !late && setKnown((k) => [...k, { ref: r.found ? r : null, folder }]))
      .catch(() => !late && setKnown((k) => [...k, { ref: null, folder }]));
    return () => {
      late = true;
    };
  }, [askKey, bridge, root]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setKnown([]), [bridge, root]);
  const probed = enabled && !!hit;
  const ref = hit?.ref ?? null;
  const dir = ref?.dir !== undefined && ref.dir !== '' ? ref.dir : ref ? '.' : folder === '' ? '.' : folder;
  const hasProjectFile = !!ref?.found && !!ref.configPath;
  const [chosen, setChosen] = useState(0);
  const storedMain = useMemo(() => (enabled ? read<string | null>(mainKey(root, dir), null) : null), [enabled, root, dir, chosen]);
  const active = enabled && probed && (hasProjectFile || storedMain !== null);

  // ---- the store of this project
  const store = useMemo(
    () => (active ? new WorkbenchStore(bridge, root, dir, { entry: storedMain ?? undefined, hasProjectFile, want: () => wantRef.current }) : idle),
    [active, bridge, root, dir, hasProjectFile], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const wantRef = useRef({ guesses: false, check: false, dry: false });
  useEffect(() => {
    if (store === idle) return;
    void store.init();
    return () => store.dispose();
  }, [store]);
  const state: WbState = useSyncExternalStore(store.subscribe, store.getState);

  // ---- prefs, tab, notes
  const [prefs, setPrefsState] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...read<Partial<Prefs>>(PREFS_KEY, {}) }));
  const setPrefs = useCallback((p: Partial<Prefs>) => setPrefsState((o) => (write(PREFS_KEY, { ...o, ...p }), { ...o, ...p })), []);
  // the drawer's tab is kept for the session: the panel comes back on the same one
  const [tab, setTabState] = useState(readDrawerTab);
  const setTab = useCallback((t: string) => {
    setTabState(t);
    writeDrawerTab(t);
  }, []);
  wantRef.current = { guesses: false, check: tab === 'dryrun', dry: tab === 'dryrun' };
  const [toggle, setToggle] = useState(0);
  const [help, setHelp] = useState(false);
  const [defs, setDefs] = useState(false);
  const [panelN, setPanelN] = useState(0);
  const [closeN, setCloseN] = useState(0);
  const [note, setNote] = useState('');
  // a note is a toast: it says its piece and goes
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(''), 5000);
    return () => clearTimeout(t);
  }, [note]);
  const [uses, setUses] = useState<{ name: string; list: { file: string; line: number; kind: string }[] } | null>(null);
  const [lastUpload, setLastUpload] = useState<string | null>(null);

  // ---- suggested roots, games, the connection
  const [roots, setRoots] = useState<GmppRootCandidate[]>([]);
  useEffect(() => {
    if (!active && !(enabled && probed)) return;
    let late = false;
    bridge.suggestRoots(root, dir).then((r) => !late && setRoots(r)).catch(() => !late && setRoots([]));
    return () => {
      late = true;
    };
  }, [enabled, probed, active, bridge, root, dir]);
  const [games, setGames] = useState<GmppGameProfile[]>([]);
  const [gameId, setGameId] = useState('');
  useEffect(() => {
    if (!active || !hasProjectFile || !avail.live) return setGames([]);
    let late = false;
    bridge.gamesList(root, dir).then((g) => !late && (setGames(g), setGameId((cur) => cur || ref?.config?.game || ''))).catch(() => !late && setGames([]));
    return () => {
      late = true;
    };
  }, [active, hasProjectFile, bridge, root, dir, avail.live]); // eslint-disable-line react-hooks/exhaustive-deps
  // the game this project is bound to: every game action follows it
  const binding = useGameBinding(bridge, root, dir, avail.live && active, ref?.config?.game);
  const [uploading, setUploading] = useState(false);
  // the last check kept in the editor's cache comes back with the bound game (the status bar's chip reads it)
  useRestoredCheck(bridge, root, dir, avail.live && active, binding);
  const syncNow = useSync(root, dir);
  const verifyWhy = whyNoVerify(syncNow, binding);

  const rel = openPath === null ? null : relTo(dir, openPath);
  useEffect(() => {
    if (store !== idle) store.watch(rel);
  }, [store, rel]);
  // while this project has a workbench it is the one source of the editor's findings
  useEffect(() => (store === idle ? undefined : claimFindings(root, dir)), [store, root, dir]);

  // ---- the editor's text goes to the project (the open file and every other with unsaved changes)
  const sent = useRef(new Map<string, string>());
  useEffect(() => sent.current.clear(), [store]);
  useEffect(() => {
    if (store === idle) return;
    const now = new Map(host.unsaved);
    if (openPath !== null && host.openText !== null) now.set(openPath, host.openText);
    for (const [path, text] of now) {
      const r = relTo(dir, path);
      if (r === null) continue;
      const prev = sent.current.get(r);
      if (prev === undefined && path === openPath && !host.unsaved.has(path)) {
        // the file as it was opened: the project reads it from disk; it is asked once for its diagnostics
        sent.current.set(r, text);
        void store.observe(r, text);
        continue;
      }
      if (prev !== text) {
        sent.current.set(r, text);
        store.textChanged(r, text);
      }
    }
  }, [store, host.openText, host.unsaved, openPath, dir]);

  // ---- the cursor: the output follows it
  const [cursor, setCursor] = useState<WbContext['cursor']>(null);
  const subscribeCursor = host.subscribeCursor;
  useEffect(() => {
    if (store === idle) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = subscribeCursor((c) => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const f = relTo(dir, c.path);
        setCursor(f === null ? null : { file: f, line: c.line, col: c.col });
      }, 100);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [store, subscribeCursor, dir]);
  const [syncTarget, setSyncTarget] = useState<SyncTarget | null>(null);
  const syncN = useRef(0);
  const outId = state.summary?.id;
  useEffect(() => {
    if (store === idle || !prefs.sync || !cursor || !outId) return;
    let late = false;
    void store.linesAt(cursor.file, cursor.line).then((r) => {
      if (late || !r || r.lines.length === 0) return;
      const p = r.positions[0];
      setSyncTarget({ line: r.lines[0], endLine: p?.endLine ?? r.lines[0], n: ++syncN.current });
    });
    return () => {
      late = true;
    };
  }, [store, prefs.sync, cursor, outId]);

  // ---- actions
  const openFile = useCallback((file: string, line?: number) => host.onOpen(absOf(dir, file), line), [host, dir]);
  const saveText = useCallback(
    async (name: string, text: string) => {
      const path = absOf(host.cwd === '' ? '' : host.cwd, name);
      await host.backend.write(path, new TextEncoder().encode(text));
      host.onFilesChanged();
    },
    [host],
  );
  const chooseMain = useCallback(
    (file: string) => {
      write(mainKey(root, dir), file);
      write(recentKey(root), [file, ...read<string[]>(recentKey(root), []).filter((x) => x !== file)].slice(0, 8));
      setChosen((n) => n + 1);
      if (store !== idle) void store.setEntry(file);
    },
    [root, dir, store],
  );
  const recents = useMemo(() => read<string[]>(recentKey(root), []), [root, chosen]);

  const [plan, setPlan] = useState<{ plan: Awaited<ReturnType<GmppBridge['configPlan']>>; create: boolean } | null>(null);
  const openPlan = useCallback(
    async (create: boolean) => {
      try {
        setPlan({ plan: await bridge.configPlan(root, dir), create });
      } catch (e) {
        setNote(sayError(e));
      }
    },
    [bridge, root, dir],
  );

  const argv = useMemo(() => [...(state.options?.options.defines ?? []).map((d) => `-D${d}`), ...(state.options?.options.include ?? []).flatMap((i) => ['-I', i])], [state.options]);
  const [gate, setGate] = useState<Gate | null>(null);
  const upload = useCallback(() => {
    // every outcome of pressing Upload is shown: a gate says what is missing, or the dialog opens (it lists the open games itself)
    if (!avail.live) return setGate({ kind: 'no-live' });
    if (state.error) return setGate({ kind: 'build' });
    setUploading(true);
  }, [avail.live, state.error]);

  const readOnly = host.readOnly;
  const ctx: WbContext = {
    binding,
    connect,
    store,
    state,
    host,
    bridge,
    root,
    dir,
    prefs,
    setPrefs,
    syncTarget,
    openFile,
    saveText,
    cursor,
    showTab: setTab,
    upload,
    canUpload: true,
    verifyWhy,
    verify: () => {
      // the Game tab runs it, with its progress bar and the result
      askVerify(root, dir);
      setTab('game');
      setPanelN((n) => n + 1);
    },
    saveProject: () => void openPlan(!hasProjectFile),
    openHelp: () => setHelp(true),
    openDefines: () => setDefs(true),
    openPanel: () => setPanelN((n) => n + 1),
    closePanel: () => setCloseN((n) => n + 1),
    roots,
    recents,
    chooseMain,
    createProject: !readOnly && !hasProjectFile && storedMain !== null ? () => void openPlan(true) : null,
    games,
    gameId,
    setGameId,
    tab,
    lastUpload,
    readOnly,
    uses,
  };

  // ---- the editor's own part: off lines, findings, F12
  const symbolAt = useCallback(
    async (at: EditorAt): Promise<GmppSymbolInfo | null> => {
      if (rel === null) return null;
      try {
        const s = await bridge.symbolAt(root, dir, rel, at.line, at.col);
        return s.kind === 'none' ? null : s;
      } catch {
        return null;
      }
    },
    [bridge, root, dir, rel],
  );
  const editor = useMemo(
    () => ({
      keys: [
        {
          key: 'F12',
          run: (at: EditorAt) => {
            void (async () => {
              const s = await symbolAt(at);
              if (!s) return setNote('Nothing to go to here.');
              if (s.kind === 'define' || s.kind === 'define-use' || s.kind === 'condition-name') {
                const d = await bridge.definitionOf(root, dir, s.name, state.entry);
                const site = d.sites.find((x) => x.last) ?? d.sites[0];
                return site ? openFile(site.file, site.line) : setNote(`${s.name} is not defined in this build.`);
              }
              if (s.definition) return openFile(s.definition.file, s.definition.line);
              setNote(`No definition found for ${s.name}.`);
            })();
          },
        },
        {
          key: 'Shift-F12',
          run: (at: EditorAt) => {
            void (async () => {
              const s = await symbolAt(at);
              if (!s) return setNote('Nothing to find the uses of here.');
              const u = await bridge.usesOf(root, dir, s.name, state.entry);
              setUses({ name: s.name, list: u.uses });
              setTab('uses');
            })();
          },
        },
      ],
      hover: async (at: EditorAt) => {
        const s = await symbolAt(at);
        if (!s) return null;
        const bits = [`${s.kind}: ${s.name}`];
        if (s.value) bits.push(`= ${s.value}`);
        if (s.detail) bits.push(s.detail);
        if (s.uses) bits.push(`${s.uses} uses`);
        return shown(bits.join('  '));
      },
    }),
    [symbolAt, bridge, root, dir, state.entry, openFile],
  );

  const baseline = useBaseline(root, dir);
  const findings = useMemo<Finding[] | undefined>(() => {
    if (rel === null || store === idle) return undefined;
    const out: Finding[] = [];
    for (const p of state.summary?.problems ?? []) {
      const sev = p.severity === 'error' || p.severity === 'warning' ? p.severity : 'info';
      if (p.file === rel) out.push({ severity: sev, message: p.message, line: p.line ?? 0 });
      else {
        const via = p.includedFrom?.find((s) => s.file === rel);
        if (via) out.push({ severity: sev, message: `${p.message} (in ${p.file ?? ''}:${p.line ?? 0})`, line: via.line });
      }
    }
    for (const d of state.diag[rel] ?? []) {
      if (d.file && d.file !== rel) continue;
      const sev = d.severity === 'error' || d.severity === 'warning' ? d.severity : 'info';
      if (!out.some((o) => o.line === d.line && o.message === d.message)) out.push({ severity: sev, message: d.message, line: d.line });
    }
    for (const f of state.lint[rel] ?? []) {
      const sev = f.severity === 'error' || f.severity === 'warning' ? f.severity : 'info';
      const message = f.label ? `${f.label}: ${f.message}` : f.message;
      if (!out.some((o) => o.line === (f.line ?? 0) && o.message === message)) out.push({ severity: sev, message, line: f.line ?? 0 });
    }
    const held = baselineFinding(root, dir, rel);
    if (held) out.push(held);
    return out;
  }, [rel, store, state.summary, state.lint, state.diag, baseline]); // eslint-disable-line react-hooks/exhaustive-deps

  const projectRef: GmppProjectRef = ref ?? { found: false, role: 'none', dir };
  const tabCtx: WorkspaceTabContext = {
    bridge,
    root,
    info: { project: projectRef, live: avail.live },
    backend: host.backend,
    openPath,
    readOnly,
    onOpen: host.onOpen,
    onFilesChanged: host.onFilesChanged,
    cwd: host.cwd,
    unsavedText: (p) => host.unsaved.get(p),
    project: projectRef,
    live: avail.live,
    env: { bridge, root, dir, connect },
    openUpload: () => setUploading(true),
    wb: ctx,
  };

  if (!enabled || !probed) return null;

  const wrap = (n: React.ReactNode): React.ReactNode => <WbProvider value={ctx}>{n}</WbProvider>;
  const connection = !avail.live ? 'No game connection in this build' : chipText(binding);

  if (!active) {
    return {
      toolbar: null,
      sidebar: { label: 'Project', content: wrap(<p className="wpp-note">Choose the file that starts the build. Its includes appear here.</p>) },
      output: null,
      results: wrap(<Chooser openPath={openPath} />),
      status: <span className="wpa-seg" role="status">No main file chosen</span>,
    };
  }

  return {
    toolbar: (
      <>
        {note && (
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- pointer shortcut; the keyboard route is the owning listbox, tree or palette (aria-activedescendant or roving focus)
          <p className="wbt-toast" role="status" onClick={() => setNote('')} title="Click to dismiss">
            {shown(note)}
          </p>
        )}
        {help && <Help onClose={() => setHelp(false)} />}
        {defs && wrap(<DefineManager onClose={() => setDefs(false)} />)}
        {gate && <UploadGate gate={gate} onClose={() => setGate(null)} connect={connect} showProblems={() => (setTab('problems'), setPanelN((n) => n + 1))} />}
        {plan && (
          <ConfigPlanDialog
            plan={plan.plan}
            create={plan.create}
            save={(token) => bridge.configSave(root, dir, token)}
            replan={() => bridge.configPlan(root, dir)}
            onClose={() => setPlan(null)}
            onSaved={() => {
              setPlan(null);
              setKnown([]);
              setNote(plan.create ? 'gmpp-project.json was created.' : 'The project file was saved.');
              host.onFilesChanged();
            }}
          />
        )}
        {uploading && (
          <GmppEnvProvider value={{ bridge, root, dir, connect }}>
            <UploadDialog project={projectRef} build={{ accounts: [...new Set((state.summary?.chunks ?? []).map((c) => c.user).filter(Boolean) as string[])], commands: state.summary?.counts.commands ?? 0, bytes: state.summary?.total ?? 0 }} argv={argv} entry={state.entry} onRunId={setLastUpload} onClose={() => setUploading(false)} />
          </GmppEnvProvider>
        )}
      </>
    ),
    sidebar: { label: 'Project', content: wrap(<IncludePane />) },
    output: prefs.outputMode === 'side' ? wrap(<OutputPane />) : null,
    results: wrap(<Results ctx={tabCtx} withProject={hasProjectFile} connection={connection} />),
    status: wrap(<StatusBar connection={connection} />),
    offLines: rel === null ? undefined : offList(state.off[rel]),
    findings,
    editor,
    toggleOutput: toggle,
    openResults: panelN,
    closeResults: closeN,
    commands: [
      { label: 'Open the Workbench', run: () => setPanelN((n) => n + 1) },
      ...(
        [['output', 'Output'], ['commands', 'Commands'], ['problems', 'Problems'], ['defines', 'Defines report'], ['dryrun', 'Dry run']] as const
      ).map(([id, name]) => ({ label: `Show ${name}`, run: () => (setTab(id), setPanelN((n) => n + 1)) })),
      { label: 'Define Manager...', keys: 'Ctrl+Shift+D', run: () => setDefs(true) },
      { label: 'Build again', keys: 'Ctrl+R', run: () => void store.refresh() },
      { label: 'Show the Game tab (sync with the game)', run: () => (setTab('game'), setPanelN((n) => n + 1)) },
      { label: 'Upload to the game...', run: upload },
      // the palette has no disabled state: an unavailable item says why, in the note, instead of doing nothing
      { label: verifyWhy === null ? 'Verify against the game' : 'Verify against the game (unavailable)', run: () => (verifyWhy === null ? ctx.verify() : setNote(verifyWhy)) },
      ...(!readOnly && hasProjectFile ? [{ label: 'Save defines to the project file...', run: () => void openPlan(false) }] : []),
      { label: 'Workbench help and shortcuts', run: () => setHelp(true) },
    ],
    // the project's options changed: the editor reads its highlighting again (project macros, off lines)
    syntaxKey: `${state.options?.options.generation ?? 0}|${state.summary?.generation ?? 0}`,
    onKeyDown: (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const code = (e as unknown as { code?: string }).code;
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setDefs(true);
      } else if (mod && e.altKey && (e.key.toLowerCase() === 'o' || code === 'KeyO')) {
        e.preventDefault();
        setToggle((n) => n + 1);
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        void store.refresh();
      }
    },
  };
}

/** The toolbar of a folder with no project file and no main file chosen yet. */
function Chooser({ openPath }: { openPath: string | null }) {
  const w = useWb();
  const mine = openPath === null ? null : relTo(w.dir, openPath);
  return (
    <div className="wbt wbt-choose" role="group" aria-label="Choose the main file">
      <p>This folder has no gmpp-project.json. The main file is the one that starts the build; everything it includes is part of it.</p>
      {mine !== null && <button type="button" onClick={() => w.chooseMain(mine)}>Use this file as the main file</button>}
      <ul aria-label="Suggested main files">
        {w.roots.map((r) => (
          <li key={r.file}>
            <button type="button" onClick={() => w.chooseMain(r.file)}>Use {shown(r.file)}{r.suggested ? ' (suggested)' : ''}</button> reaches {r.reaches} files
          </li>
        ))}
      </ul>
    </div>
  );
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench's state, apart from React: what the build of the main file made (output summary, pages of
// lines, defines, include tree, off lines, lint) and the writes that change the build (-D switches, presets,
// overrides, the main file). Every refresh takes a generation number; an answer that arrives after a newer
// refresh began is dropped, so a slow build never overwrites a newer one. Writes to the options are queued in
// order. Nothing here touches the editor: typing comes in through textChanged().
import { GmppError, type GmppBridge } from '../../gmppBridge';
import type {
  GmppCheckSummary,
  GmppDefinesReport,
  GmppDiagnostic,
  GmppDryRun,
  GmppIncludeTree,
  GmppLinesAt,
  GmppLintFinding,
  GmppLocate,
  GmppOptionsPatch,
  GmppOptionsState,
  GmppOutCommand,
  GmppOutLine,
  GmppOutputSummary,
} from '../../gmppTypes';

export const PAGE = 200;
export const COMMAND_PAGE = 500;
/** how long typing is left alone before the project is told */
export const TYPING_MS = 150;

export interface WbError {
  code: string;
  message: string;
}

export interface WbState {
  dir: string;
  /** the main file, relative to dir; undefined: the project's first root */
  entry: string | undefined;
  hasProjectFile: boolean;
  options: GmppOptionsState | null;
  summary: GmppOutputSummary | null;
  defines: GmppDefinesReport | null;
  tree: GmppIncludeTree | null;
  check: GmppCheckSummary | null;
  dry: GmppDryRun | null;
  /** switched-off ranges, by file relative to dir */
  off: Record<string, { from: number; to: number }[]>;
  lint: Record<string, GmppLintFinding[]>;
  /** the diagnostics the project gave for a file's text the last time it was sent (gmpp.updateFile) */
  diag: Record<string, GmppDiagnostic[]>;
  /** refreshes in flight */
  busy: number;
  /** the text changed and the output has not caught up */
  stale: boolean;
  error: WbError | null;
  /** the last build's cost in ms, and when it finished */
  tookMs: number | null;
  builtAt: number | null;
  /** a write to the options failed */
  writeError: WbError | null;
  /** version of the line pages (the viewer reads again when it changes) */
  pagesVersion: number;
}

export const errorOf = (e: unknown): WbError => (e instanceof GmppError ? { code: e.code, message: e.message } : { code: 'io', message: e instanceof Error ? e.message : String(e) });

/** NAME or NAME=value of a -D */
export const defineName = (d: string): string => d.split('=')[0].trim();
export const defineValue = (d: string): string | undefined => (d.includes('=') ? d.slice(d.indexOf('=') + 1) : undefined);
export const DEFINE_RE = /^[A-Za-z_][A-Za-z0-9_]*(=.*)?$/;

export const slash = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')));
export const dirPrefix = (dir: string): string => (dir === '' || dir === '.' ? '' : dir.replace(/\/$/, '') + '/');
/** a root-relative path as the project names it (relative to dir), or null when outside it */
export const relTo = (dir: string, path: string): string | null => {
  const p = dirPrefix(dir);
  return p === '' ? path : path.startsWith(p) ? path.slice(p.length) : null;
};
export const absOf = (dir: string, file: string): string => dirPrefix(dir) + file;

export interface StoreOptions {
  entry?: string;
  hasProjectFile: boolean;
  /** which optional reports the visible tabs want */
  want?: () => { guesses: boolean; check: boolean; dry: boolean };
  now?: () => number;
}

export class WorkbenchStore {
  private state: WbState;
  private subs = new Set<() => void>();
  /** the generation of the newest refresh */
  private gen = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private typing: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<string, string>();
  private pages = new Map<number, OutLineSlot>();
  private pagesId = '';
  private watched: string | null = null;
  /** when a build was last asked for because the host had dropped the output (never twice within a few seconds) */
  private rebuiltAt = 0;
  /** counters the tests look at */
  readonly stats = { refreshes: 0, discarded: 0, pageFetches: 0 };

  constructor(
    readonly bridge: GmppBridge,
    readonly root: string,
    readonly dir: string,
    private o: StoreOptions,
  ) {
    this.state = {
      dir,
      entry: o.entry,
      hasProjectFile: o.hasProjectFile,
      options: null,
      summary: null,
      defines: null,
      tree: null,
      check: null,
      dry: null,
      off: {},
      lint: {},
      diag: {},
      busy: 0,
      stale: false,
      error: null,
      tookMs: null,
      builtAt: null,
      writeError: null,
      pagesVersion: 0,
    };
  }

  getState = (): WbState => this.state;
  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };
  private set(p: Partial<WbState>): void {
    this.state = { ...this.state, ...p };
    for (const f of [...this.subs]) f();
  }
  private now = (): number => (this.o.now ?? Date.now)();
  dispose(): void {
    this.gen++;
    if (this.typing) clearTimeout(this.typing);
    this.subs.clear();
  }

  /** The open file whose off lines and lint the store follows (relative to dir); null: none. */
  watch(file: string | null): void {
    if (file === this.watched) return;
    this.watched = file;
    // before the first build the build itself reads the file's reports; after it, ask for this file's
    if (file !== null && this.state.summary) void this.refreshFile(file, this.gen);
  }

  // ---- reading

  /** Reads the options, then builds. */
  async init(): Promise<void> {
    try {
      const options = await this.bridge.optionsGet(this.root, this.dir);
      this.set({ options });
    } catch (e) {
      // a host without the options call still builds with what the project has
      if (!(e instanceof GmppError && e.code === 'unsupported')) {
        this.set({ error: errorOf(e) });
        return;
      }
    }
    // no project file: the main file the user chose is the project's root, in memory
    const entry = this.state.entry;
    if (entry !== undefined && !this.state.hasProjectFile && this.state.options?.options.roots[0] !== entry) return this.mutate({ roots: [entry] });
    await this.refresh();
  }

  /** Builds again: the output (summary at once, lines by page), then the reports around it. */
  async refresh(): Promise<void> {
    const gen = ++this.gen;
    this.stats.refreshes++;
    this.set({ busy: this.state.busy + 1 });
    const done = (): void => this.set({ busy: Math.max(0, this.state.busy - 1) });
    try {
      let summary: GmppOutputSummary;
      try {
        summary = await this.bridge.output(this.root, this.dir, { entry: this.state.entry, includeLines: true });
      } catch (e) {
        if (gen !== this.gen) return void this.stats.discarded++;
        this.set({ error: errorOf(e), stale: false });
        return;
      }
      if (gen !== this.gen) return void this.stats.discarded++;
      if (summary.status && summary.status !== 'done') {
        this.set({ error: { code: summary.status, message: (summary as { error?: string }).error ?? `the build ${summary.status}` }, stale: false });
        return;
      }
      this.resetPages(summary);
      this.set({ summary, error: null, stale: false, tookMs: summary.tookMs ?? Math.round((summary.took ?? 0) / 1e6), builtAt: this.now() });
      const want = this.o.want?.() ?? { guesses: false, check: false, dry: false };
      const keep = <T,>(f: () => Promise<T>, put: (v: T) => void): Promise<void> =>
        f().then(
          (v) => (gen === this.gen ? put(v) : void this.stats.discarded++),
          (e: unknown) => void (gen === this.gen && !(e instanceof GmppError && e.code === 'unsupported') && this.set({ writeError: errorOf(e) })),
        );
      await Promise.all([
        keep(() => this.bridge.includes(this.root, this.dir, { entry: this.state.entry }), (tree) => this.set({ tree })),
        keep(() => this.bridge.defines(this.root, this.dir, { entry: this.state.entry, guesses: want.guesses }), (defines) => this.set({ defines })),
        this.watched !== null ? this.refreshFile(this.watched, gen) : Promise.resolve(),
        want.check ? keep(() => this.bridge.check(this.root, this.dir, { entry: this.state.entry }), (check) => this.set({ check })) : Promise.resolve(),
        want.dry ? keep(() => this.bridge.dryrun(this.root, this.dir, { entry: this.state.entry }), (dry) => this.set({ dry })) : Promise.resolve(),
      ]);
    } finally {
      done();
    }
  }

  /** The reports a tab asks for when it is first shown. */
  async load(what: 'check' | 'dry' | 'guesses'): Promise<void> {
    const gen = this.gen;
    try {
      if (what === 'check') {
        const check = await this.bridge.check(this.root, this.dir, { entry: this.state.entry });
        if (gen === this.gen) this.set({ check });
      } else if (what === 'dry') {
        const dry = await this.bridge.dryrun(this.root, this.dir, { entry: this.state.entry });
        if (gen === this.gen) this.set({ dry });
      } else {
        const defines = await this.bridge.defines(this.root, this.dir, { entry: this.state.entry, guesses: true });
        if (gen === this.gen) this.set({ defines });
      }
    } catch (e) {
      if (gen === this.gen) this.set({ writeError: errorOf(e) });
    }
  }

  private async refreshFile(file: string, gen: number): Promise<void> {
    try {
      const [off, lint] = await Promise.all([
        this.bridge.offLines(this.root, this.dir, file),
        this.bridge.lint(this.root, this.dir, file).catch((e: unknown) => {
          if (e instanceof GmppError && e.code === 'unsupported') return [];
          throw e;
        }),
      ]);
      if (gen !== this.gen && gen !== -1) return void this.stats.discarded++;
      this.set({ off: { ...this.state.off, [file]: off.ranges }, lint: { ...this.state.lint, [file]: lint } });
    } catch (e) {
      if (e instanceof GmppError && e.code === 'unsupported') return;
      if (gen === this.gen) this.set({ writeError: errorOf(e) });
    }
  }

  // ---- writing the options

  /** Queues a change of the options; the build is refreshed when the last queued change is in. */
  mutate(patch: GmppOptionsPatch): Promise<void> {
    this.set({ writeError: null, stale: true });
    const step = this.chain.then(async () => {
      const change = await this.bridge.optionsSet(this.root, this.dir, patch);
      const cur = this.state.options;
      this.set({
        options: {
          ...(cur ?? { overrides: {}, presets: {} }),
          options: change,
          ...(patch.overrides ? { overrides: applyOverrides(cur?.overrides ?? {}, patch.overrides) } : {}),
          ...(patch.activePreset !== undefined ? { activePreset: patch.activePreset } : {}),
          ...(patch.presets ? { presets: applyPresets(cur?.presets ?? {}, patch.presets) } : {}),
        },
      });
    });
    this.chain = step.catch(() => {});
    return step.then(
      () => this.refresh(),
      (e: unknown) => {
        this.set({ writeError: errorOf(e), stale: false });
      },
    );
  }

  /** The names -D has in effect. */
  definesInEffect(): string[] {
    return (this.state.options?.options.defines ?? []).map(defineName);
  }

  setDefine(name: string, on: boolean): Promise<void> {
    return this.mutate(on ? { addDefines: [name] } : { removeDefines: [name] });
  }
  addDefine(text: string): Promise<void> {
    const t = text.trim().replace(/^-D\s*/, '');
    if (!DEFINE_RE.test(t)) {
      this.set({ writeError: { code: 'bad-request', message: `"${text}" is not NAME or NAME=value.` } });
      return Promise.resolve();
    }
    return this.mutate({ addDefines: [t] });
  }
  setPreset(name: string): Promise<void> {
    return this.mutate({ activePreset: name });
  }
  setOverride(name: string, value: string | null): Promise<void> {
    return this.mutate({ overrides: { [name]: value } });
  }
  /** Sets the main file. With no project file the roots of the open project are set too. */
  async setEntry(entry: string | undefined): Promise<void> {
    this.set({ entry });
    if (entry !== undefined && !this.state.hasProjectFile) await this.mutate({ roots: [entry] });
    else await this.refresh();
  }

  // ---- text typed in the editor

  /** The text of a file as it stands when it is first looked at: the project is told once (no build), for its diagnostics. */
  async observe(file: string, text: string): Promise<void> {
    try {
      const u = await this.bridge.updateFile(this.root, this.dir, file, text);
      this.set({ diag: { ...this.state.diag, [file]: u.diagnostics } });
    } catch (e) {
      if (!(e instanceof GmppError && e.code === 'unsupported')) this.set({ writeError: errorOf(e) });
    }
  }

  /** The editor's text of `file` changed: the project is told after a pause, then only what shows is read again. */
  textChanged(file: string, text: string): void {
    this.pending.set(file, text);
    this.set({ stale: true });
    if (this.typing) clearTimeout(this.typing);
    this.typing = setTimeout(() => void this.flush(), TYPING_MS);
  }
  /** Tells the project at once (the debounce is skipped) and refreshes. */
  async flush(): Promise<void> {
    if (this.typing) clearTimeout(this.typing);
    this.typing = null;
    const batch = [...this.pending];
    this.pending.clear();
    if (!batch.length) return;
    try {
      for (const [file, text] of batch) {
        const u = await this.bridge.updateFile(this.root, this.dir, file, text);
        this.set({ diag: { ...this.state.diag, [file]: u.diagnostics } });
      }
    } catch (e) {
      this.set({ writeError: errorOf(e), stale: false });
      return;
    }
    await this.refresh();
  }

  // ---- the lines

  private resetPages(s: GmppOutputSummary): void {
    this.pages.clear();
    this.pagesId = s.id;
    this.stats.pageFetches = 0;
    const lines = s.lines ?? [];
    for (let i = 0; i * PAGE < lines.length; i++) this.pages.set(i, { lines: lines.slice(i * PAGE, (i + 1) * PAGE) });
    this.set({ pagesVersion: this.state.pagesVersion + 1 });
  }
  /** A page of the output lines, when it is in; asks for it when it is not. */
  page(index: number): GmppOutLine[] | undefined {
    const slot = this.pages.get(index);
    if (slot?.lines) return slot.lines;
    if (!slot) void this.fetchPage(index);
    return undefined;
  }
  private async fetchPage(index: number): Promise<void> {
    const id = this.pagesId;
    if (!id) return;
    this.pages.set(index, {});
    this.stats.pageFetches++;
    try {
      const r = await this.bridge.outputLines(id, index * PAGE + 1, PAGE);
      if (id !== this.pagesId) return;
      this.pages.set(index, { lines: r.lines });
    } catch (e) {
      if (id !== this.pagesId) return;
      this.pages.delete(index);
      // the host dropped the output (evicted): build it again
      if (e instanceof GmppError && e.code === 'not-found') this.rebuild();
      else this.set({ writeError: errorOf(e) });
      return;
    }
    this.set({ pagesVersion: this.state.pagesVersion + 1 });
  }

  /** The host dropped the output this page came from: build it again, but not in a loop. */
  private rebuild(): void {
    if (this.now() - this.rebuiltAt < 3000) return;
    this.rebuiltAt = this.now();
    void this.refresh();
  }

  /** Every command, page by page (for the Commands tab). */
  async commands(from: number, count = COMMAND_PAGE): Promise<{ commands: GmppOutCommand[]; next: number; total: number }> {
    const id = this.state.summary?.id;
    if (!id) return { commands: [], next: -1, total: 0 };
    const r = await this.bridge.outputCommands(id, from, count);
    return { commands: r.commands, next: r.next, total: r.total };
  }

  async locate(line: number): Promise<GmppLocate | null> {
    const id = this.state.summary?.id;
    if (!id) return null;
    try {
      return await this.bridge.outputLocate(id, line);
    } catch (e) {
      if (e instanceof GmppError && e.code === 'not-found') this.rebuild();
      return null;
    }
  }
  async linesAt(file: string, line: number): Promise<GmppLinesAt | null> {
    const id = this.state.summary?.id;
    if (!id) return null;
    try {
      return await this.bridge.outputLinesAt(id, file, line);
    } catch {
      return null;
    }
  }
}

interface OutLineSlot {
  lines?: GmppOutLine[];
}

function applyOverrides(cur: Record<string, string>, patch: Record<string, string | null>): Record<string, string> {
  const out = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}
function applyPresets(cur: GmppOptionsState['presets'], patch: NonNullable<GmppOptionsPatch['presets']>): GmppOptionsState['presets'] {
  const out = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** Ranges of off lines as the editor's list of line numbers. */
export const offList = (ranges: { from: number; to: number }[] | undefined): number[] | undefined => {
  if (!ranges?.length) return undefined;
  const out: number[] = [];
  for (const r of ranges) for (let n = r.from; n <= r.to; n++) out.push(n);
  return out;
};

// SPDX-License-Identifier: GPL-3.0-or-later
//
// The workbench's gmpp methods for the MockGmppHost, at the wire level (the shapes of
// waypointmu-client/internal/gmppsvc/contract.go): a small project whose build depends on its -D defines.
// The data is a model the caller supplies (the tests give it REAL output of `gmpp project output|defines|
// includes|dryrun --json` on a synthetic project, tests/fixtures/workbench); this file only serves it the way
// the Go side does: an output cached under the job id, pages of lines and commands, locate and linesAt, the
// options as the project holds them (options.set in memory, config.plan/save with a token), extractMinc.
import type { MockGmppHost } from './mockGmppHost';
import { MockGmppFailure } from './mockGmppHost';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface WorkbenchVariant {
  /** gmpp project output --json */
  output: any;
  /** gmpp project defines --json */
  defines: any;
  /** gmpp project includes --json */
  includes: any;
  /** gmpp project dryrun --json (a CheckSummary) */
  check: any;
  /** the lines a branch not taken switches off, by file */
  off: Record<string, { from: number; to: number }[]>;
}

export interface MockWorkbenchModel {
  variants: Record<string, WorkbenchVariant>;
  /** which variant the -D defines in effect build; default: INSTALL, WITH_EXISTING, else base */
  pick?(defines: string[]): string;
  roots?: string[];
  presets?: Record<string, { defines?: string[]; include?: string[]; note?: string }>;
  /** the text of gmpp-project.json on disk ('' : none) */
  configText?: string;
  /** a delay per method, in ms (to make answers cross) */
  delay?: Record<string, number>;
}

export interface MockWorkbench {
  /** the options as the project holds them */
  options: { defines: string[]; roots: string[]; activePreset: string; overrides: Record<string, string> };
  /** the project file on disk now */
  file: { text: string };
  /** the builds kept, by id */
  outputs: Map<string, any>;
  /** change what the file holds behind the page's back */
  touchFile(text: string): void;
  builds: number;
  /** files that exist, for extractMinc's refusal to overwrite (project-relative) */
  existing: Set<string>;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const nameOf = (d: string): string => d.split('=')[0];

export function scriptWorkbench(host: MockGmppHost, model: MockWorkbenchModel): MockWorkbench {
  const roots = model.roots ?? ['space.mush'];
  const w: MockWorkbench = {
    options: { defines: [], roots: [...roots], activePreset: '', overrides: {} },
    file: { text: model.configText ?? '' },
    outputs: new Map(),
    touchFile(t) {
      w.file.text = t;
    },
    builds: 0,
    existing: new Set<string>(),
  };
  let generation = 1;
  const effective = (): string[] => {
    const out = [...w.options.defines];
    for (const d of model.presets?.[w.options.activePreset]?.defines ?? []) if (!out.some((x) => nameOf(x) === nameOf(d))) out.push(d);
    return out;
  };
  const variant = (): WorkbenchVariant => {
    const names = effective().map(nameOf);
    const key = model.pick ? model.pick(names) : names.includes('INSTALL') ? 'install' : names.includes('WITH_EXISTING') ? 'existing' : 'base';
    return model.variants[key] ?? model.variants.base;
  };
  const wait = (m: string): Promise<void> => (model.delay?.[m] ? sleep(model.delay[m]) : Promise.resolve());
  const change = (changed: boolean) => ({
    generation,
    changed,
    rebuilt: changed,
    units: 10,
    defines: effective(),
    include: [],
    roots: w.options.roots,
    dirty: JSON.stringify(configOf()) !== w.file.text.trim() && w.file.text !== '',
  });
  const configOf = (): Record<string, unknown> => ({
    roots: w.options.roots,
    ...(w.options.defines.length ? { defines: w.options.defines } : {}),
    ...(model.presets ? { presets: model.presets } : {}),
    ...(w.options.activePreset ? { activePreset: w.options.activePreset } : {}),
  });
  const planOf = () => {
    const after = JSON.stringify(configOf(), null, 2) + '\n';
    const before = w.file.text;
    return {
      path: 'gmpp-project.json',
      exists: before !== '',
      before,
      after,
      changed: before !== after,
      reformats: before !== '' && before.trim() !== JSON.stringify(JSON.parse(before), null, 2),
      fields: Object.keys(configOf()).filter((k) => before === '' || JSON.stringify((JSON.parse(before) as Record<string, unknown>)[k]) !== JSON.stringify(configOf()[k])),
      token: `tok-${Buffer.from(before).toString('base64').slice(0, 12)}-${before.length}`,
    };
  };
  const build = (id: string): any => {
    const v = variant();
    const o = v.output;
    const commands: any[] = o.commands ?? [];
    const lines = (o.text as string).replace(/\n$/, '').split('\n');
    // one output line per command in the fixtures: the line numbers come from the commands
    const outLines = lines.map((text, i) => {
      const c = commands.find((x) => x.line <= i + 1 && x.endLine >= i + 1);
      const s = c?.source?.[0];
      return { n: i + 1, text, command: c ? c.index : -1, ...(c?.user ? { user: c.user } : {}), ...(s ? { line: s.line, origin: s } : {}) };
    });
    const kept = { o, v, outLines, commands };
    w.outputs.set(id, kept);
    while (w.outputs.size > 8) w.outputs.delete(w.outputs.keys().next().value as string);
    return kept;
  };
  const get = (id: string): any => {
    const k = w.outputs.get(String(id));
    if (!k) throw new MockGmppFailure('not-found', `no output ${id}: build it again with gmpp.output`);
    return k;
  };

  host.on('gmpp.options.get', async () => ({
    options: change(false),
    flags: {},
    overrides: w.options.overrides,
    presets: model.presets ?? {},
    activePreset: w.options.activePreset,
  }));
  host.on('gmpp.options.set', async ({ patch }) => {
    await wait('gmpp.options.set');
    const p = patch ?? {};
    if (p.roots) w.options.roots = p.roots;
    if (p.defines) w.options.defines = p.defines;
    for (const d of p.addDefines ?? []) w.options.defines = [...w.options.defines.filter((x) => nameOf(x) !== nameOf(d)), d];
    for (const n of p.removeDefines ?? []) w.options.defines = w.options.defines.filter((x) => nameOf(x) !== n);
    if (p.activePreset !== undefined) w.options.activePreset = p.activePreset;
    for (const [k, v] of Object.entries(p.overrides ?? {})) {
      if (v === null) delete w.options.overrides[k];
      else w.options.overrides[k] = v as string;
    }
    generation++;
    return change(true);
  });
  host.on('gmpp.output', async ({ id, includeLines }) => {
    await wait('gmpp.output');
    const jid = String(id ?? `o${w.builds + 1}`);
    w.builds++;
    const k = build(jid);
    const o = k.o;
    return {
      id: jid,
      status: 'done',
      root: w.options.roots[0],
      generation,
      cached: false,
      took: 1_200_000,
      tookMs: 1,
      total: o.bytes,
      lineCount: o.lines,
      commandCount: k.commands.length,
      counts: o.counts,
      fatal: o.fatal,
      problems: o.problems,
      stderr: o.stderr,
      markers: o.markers,
      chunks: o.chunks,
      defines: effective(),
      include: [],
      own: true,
      firstLine: 1,
      ...(includeLines ? { lines: k.outLines.slice(0, 2000), linesMore: k.outLines.length > 2000 } : {}),
    };
  });
  host.on('gmpp.output.lines', async ({ id, from, count }) => {
    await wait('gmpp.output.lines');
    const k = get(id);
    const at = Math.max(1, Number(from ?? 1));
    const n = Math.min(2000, Number(count ?? 200));
    const lines = k.outLines.slice(at - 1, at - 1 + n);
    const next = at + lines.length;
    return { id, lines, total: k.outLines.length, firstLine: 1, next, done: next > k.outLines.length };
  });
  host.on('gmpp.output.commands', async ({ id, from, count }) => {
    const k = get(id);
    const at = Number(from ?? 0);
    const n = Math.min(2000, Number(count ?? 200));
    const cs = k.commands.slice(at, at + n).map((c: any) => ({ ...c, bytes: c.len, source: c.source ?? [] }));
    const next = at + cs.length >= k.commands.length ? -1 : at + cs.length;
    return { id, commands: cs, listed: cs.length, total: k.commands.length, next };
  });
  host.on('gmpp.output.locate', async ({ id, line }) => {
    const k = get(id);
    const c = k.commands.find((x: any) => x.line <= line && x.endLine >= line);
    if (!c) return { id, line, found: false, command: -1, source: [] };
    const s = c.source?.[0];
    return { id, line, found: !!s, command: c.index, source: c.source ?? [], user: c.user, file: s?.file, srcLine: s?.line, srcCol: s?.col, exact: true };
  });
  host.on('gmpp.output.linesAt', async ({ id, file, line }) => {
    const k = get(id);
    const hit = k.commands.filter((c: any) => (c.source ?? []).some((s: any) => s.file === file && s.line <= line && (s.endLine ?? s.line) >= line));
    return { id, file, line, lines: hit.map((c: any) => c.line), positions: hit.map((c: any) => ({ line: c.line, endLine: c.endLine, command: c.index })) };
  });
  host.on('gmpp.defines', async ({ guesses }) => {
    await wait('gmpp.defines');
    const d = variant().defines;
    return { id: 'd', status: 'done', ...d, guesses: guesses ? d.guesses : [] };
  });
  host.on('gmpp.includes', async () => {
    await wait('gmpp.includes');
    return variant().includes;
  });
  host.on('gmpp.offlines', async ({ file }) => {
    await wait('gmpp.offlines');
    return { file, ranges: variant().off[String(file)] ?? [] };
  });
  host.on('gmpp.check', async () => ({ id: 'c', status: 'done', ...variant().check }));
  host.on('gmpp.dryrun', async () => {
    const c = variant().check;
    return { id: 'r', status: 'done', text: c.text, estimate: { ms: 90_000, seconds: 90 }, commands: c.commands, problems: c.problems, generation };
  });
  host.on('gmpp.suggestRoots', async () => ({ roots: roots.map((f, i) => ({ file: f, reaches: 6 - i * 3, size: 500, includes: 6, suggested: i === 0 })) }));
  host.on('gmpp.config.plan', async ({ patch }) => {
    void patch;
    return planOf();
  });
  host.on('gmpp.config.save', async ({ token }) => {
    const plan = planOf();
    if (token !== plan.token) throw new MockGmppFailure('conflict', 'the project file changed since the plan');
    w.file.text = plan.after;
    return { saved: true, plan: planOf() };
  });
  host.on('gmpp.symbolAt', async ({ file, line, col }) => ({ kind: 'none', name: '', line, col, endCol: col, uses: 0, file }));
  host.on('gmpp.definitionOf', async ({ name }) => ({ name, found: false, sites: [] }));
  host.on('gmpp.usesOf', async ({ name }) => ({ name, count: 0, uses: [] }));
  host.on('gmpp.reloadAll', async () => ({ update: {}, diagnostics: [], generation }));
  host.on('gmpp.extractMinc', async ({ path, overwrite }) => {
    if (w.existing.has(String(path)) && !overwrite) throw new MockGmppFailure('exists', `${path} exists`);
    return { written: true, path, bytes: 120, names: [{ name: 'CHIPHUB_OBJ', dbref: '#201' }] };
  });
  return w;
}

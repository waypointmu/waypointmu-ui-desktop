// The TypeScript result types against real JSON from the Go side (tests/fixtures/gmpp, made by
// generate.go.txt from gmpp's own api). Two checks: (1) every key Go sends is a key of the type that is read
// (the key lists below are exhaustive records, so the compiler holds them to the types); (2) the client's
// normalizers leave real output as it is, and turn the nil lists Go can send into empty ones.
import { describe, expect, it } from 'vitest';
import { normSchedule, normStanding, normUploadResult, normVerify } from '../../src/files/gmppBridge';
import type * as T from '../../src/files/gmppTypes';
import { F, clone } from './gmppFixtures';

/** The keys of T, as a list the compiler checks: leave one out or add one that is not there and tsc fails. */
const keys =
  <V,>() =>
  <K extends Record<keyof V, 1>>(o: K): string[] =>
    Object.keys(o);

const K = {
  detection: keys<T.GmppDetection>()({ kind: 1, confidence: 1, reasons: 1 }),
  projectRef: keys<T.GmppProjectRef>()({ found: 1, dir: 1, configPath: 1, rel: 1, role: 1, implicitRoots: 1, config: 1, configError: 1 }),
  config: keys<T.GmppProjectConfig>()({ roots: 1, defines: 1, include: 1, game: 1, style: 1, store: 1, exclude: 1, extensions: 1, objects: 1, protect: 1, recipe: 1 }),
  info: keys<T.GmppInfo>()({ dir: 1, roots: 1, files: 1, compiledFiles: 1, units: 1, attributeSets: 1, overridden: 1, objects: 1, attributeNames: 1, references: 1, edges: 1, findings: 1, commandUnits: 1, unitsThatDidNotParse: 1, preprocessorDiagnostics: 1, errors: 1 }),
  fileUpdate: keys<T.GmppFileUpdate>()({ update: 1, diagnostics: 1, generation: 1 }),
  updateInfo: keys<T.GmppUpdateInfo>()({ changed: 1, fastPath: 1, recompiled: 1, parsed: 1, reused: 1, took: 1 }),
  lint: keys<T.GmppLintFinding>()({ kind: 1, severity: 1, confidence: 1, message: 1, file: 1, line: 1, unit: 1, label: 1, start: 1, end: 1 }),
  standing: keys<T.GmppStandingReport>()({ scope: 1, role: 1, dump: 1, live: 1, liveCoverage: 1, baseSnapshot: 1, baseCoverage: 1, build: 1, tracked: 1, trackedInNewData: 1, trackedNotInNewData: 1, trackedNotInBase: 1, counts: 1, syncCounts: 1, summary: 1, objects: 1, writesVerified: 1, notes: 1, timingsMicros: 1 }),
  summary: keys<T.GmppStandingSummary>()({ units: 1, ourChanges: 1, remoteChanges: 1, needsPerson: 1, applyRemote: 1, notInLiveUnits: 1 }),
  stObject: keys<T.GmppStandingObject>()({ object: 1, dbref: 1, counts: 1, units: 1 }),
  stUnit: keys<T.GmppStandingUnit>()({ id: 1, object: 1, dbref: 1, attr: 1, file: 1, line: 1, existing: 1, remoteChange: 1, diff: 1, ourChange: 1, ours: 1, remote: 1, merged: 1, standing: 1, reasons: 1, calls: 1, callsTotal: 1, calledBy: 1, calledByTotal: 1, action: 1, refusedCode: 1, refusedWhy: 1 }),
  stText: keys<T.GmppStandingText>()({ hash: 1, text: 1 }),
  stDiff: keys<T.GmppStandingDiff>()({ lines: 1, linesAdded: 1, linesRemoved: 1, tree: 1, treeTotal: 1, layoutOnly: 1 }),
  stLine: keys<T.GmppStandingLine>()({ op: 1, text: 1 }),
  stRef: keys<T.GmppStandingRef>()({ unit: 1, mode: 1, remoteChange: 1, ourChange: 1 }),
  syncBuild: keys<T.GmppSyncBuild>()({ n: 1, id: 1 }),
  sync: keys<T.GmppSyncReport>()({ scope: 1, dump: 1, tracked: 1, trackedInDump: 1, trackedMissingFromDump: 1, dumpSections: 1, build: 1, counts: 1, refused: 1, items: 1, notes: 1, apply: 1, timingsMicros: 1, attributesOfObjectsNotInDump: 1, baseSnapshot: 1, baseCoverage: 1, trackedNotInBase: 1, liveCoverage: 1, oursAttributes: 1, gameAttributes: 1 }),
  syncItem: keys<T.GmppSyncItem>()({ id: 1, dbref: 1, attr: 1, status: 1, file: 1, line: 1, game: 1, ours: 1, base: 1, action: 1, refusedCode: 1, refusedWhy: 1, applied: 1, detail: 1, commentsLost: 1 }),
  game: keys<T.GmppGameProfile>()({ v: 1, id: 1, name: 1, role: 1, bindings: 1, baseRef: 1, lastBuild: 1, lastSnapshot: 1, tracked: 1, pace: 1, marker: 1, charset: 1, anchor: 1, errorPatterns: 1, created: 1, defines: 1, map: 1 }),
  matchObject: keys<T.GmppObjectMatch>()({ project: 1, name: 1, attrs: 1, status: 1, game: 1, gameName: 1, confidence: 1, auto: 1, identical: 1, different: 1, absent: 1, extra: 1, sameAttrs: 1, differAttrs: 1, absentAttrs: 1, extraAttrs: 1, alternatives: 1 }),
  matchCandidate: keys<T.GmppMatchCandidate>()({ game: 1, name: 1, confidence: 1, identical: 1, different: 1, absent: 1 }),
  matchReport: keys<T.GmppMatchReport>()({ objects: 1, identity: 1, counts: 1, auto: 1, read: 1, problems: 1, notes: 1 }),
  adopt: keys<T.GmppAdoptResult>()({ game: 1, ref: 1, snapshot: 1, source: 1, objects: 1, attributes: 1, mapped: 1, identity: 1, missing: 1, problems: 1, profileCreated: 1 }),
  bindings: keys<T.GmppGameBindings>()({ path: 1, fingerprint: 1 }),
  plan: keys<T.GmppUploadPlan>()({ planId: 1, compiled: 1, schedule: 1 }),
  compiled: keys<T.GmppCompiledInfo>()({ commands: 1, creates: 1, diagnostics: 1, fatal: 1 }),
  schedule: keys<T.GmppUploadSchedule>()({ id: 1, stage: 1, needsRecompile: 1, decls: 1, creates: 1, steps: 1, commands: 1, captures: 1, problems: 1, notes: 1 }),
  step: keys<T.GmppUploadStep>()({ seq: 1, kind: 1, account: 1, commands: 1, idempotent: 1, key: 1, check: 1, steps: 1 }),
  decl: keys<T.MincDecl>()({ Name: 1, Type: 1, ObjName: 1, Owner: 1, Needs: 1, After: 1, File: 1, Line: 1 }),
  mincStep: keys<T.MincStep>()({ Decl: 1, Action: 1, Dbref: 1, Reason: 1 }),
  result: keys<T.GmppUploadResult>()({ game: 1, planId: 1, creates: 1, steps: 1, done: 1, stopped: 1, captures: 1, commands: 1, waitedMs: 1, profileCreated: 1, build: 1 }),
  stepResult: keys<T.GmppStepResult>()({ seq: 1, kind: 1, status: 1, sent: 1, chunksDone: 1, errors: 1, replies: 1, message: 1 }),
  create: keys<T.GmppCreateResult>()({ name: 1, action: 1, dbref: 1 }),
  buildInfo: keys<T.GmppBuildInfo>()({ id: 1, n: 1, game: 1, parent: 1, ref: 1, last: 1, files: 1, attributes: 1 }),
  verify: keys<T.GmppVerifyReport>()({ game: 1, build: 1, record: 1, objects: 1, unverifiable: 1, counts: 1, differences: 1, transformed: 1, fetch: 1, standing: 1, standingNote: 1, ok: 1 }),
  verdict: keys<T.GmppAttrVerdict>()({ id: 1, verdict: 1, class: 1, sent: 1, live: 1 }),
  init: keys<T.GmppInitResult>()({ game: 1, objects: 1, recipe: 1, recipeFile: 1, entry: 1, snapshot: 1, coverage: 1, build: 1, files: 1, replaced: 1, stale: 1, attributes: 1, skipped: 1, leftOut: 1, verified: 1, notes: 1, timingsMicros: 1 }),
  initBuild: keys<T.GmppInitBuild>()({ n: 1, id: 1, attributes: 1, files: 1 }),
  problem: keys<T.GmppProblem>()({ object: 1, batch: 1, kind: 1, severity: 1, message: 1 }),
};

/** Every key of every object found under `path` (a list of keys, "[]" for each item) is in `known`. */
function covered(name: string, value: unknown, path: string, known: string[]): string[] {
  const out: string[] = [];
  const at = (v: unknown, p: string[]): unknown[] => {
    if (!p.length) return [v];
    const [h, ...rest] = p;
    if (h === '[]') return Array.isArray(v) ? v.flatMap((x) => at(x, rest)) : [];
    if (v && typeof v === 'object' && h in (v as object)) return at((v as Record<string, unknown>)[h], rest);
    return [];
  };
  for (const o of at(value, path === '' ? [] : path.split('.'))) {
    if (!o || typeof o !== 'object') continue;
    for (const k of Object.keys(o)) if (!known.includes(k)) out.push(`${name}${path ? '.' + path : ''}: Go sends "${k}", the type has no such field`);
  }
  return out;
}

describe('the types cover what Go sends', () => {
  it('for the detect, project and text results', () => {
    const miss = [
      ...covered('detect', F.detect, '', K.detection),
      ...covered('detectFile.detection', F.detectFile, 'detection', K.detection),
      ...covered('detectFile.project', F.detectFile, 'project', K.projectRef),
      ...covered('projectFor', F.projectFor, '', K.projectRef),
      ...covered('projectFor.config', F.projectFor, 'config', K.config),
      ...covered('open', F.open, '', K.info),
      ...covered('updateFile', F.updateFile, '', K.fileUpdate),
      ...covered('updateFile.update', F.updateFile, 'update', K.updateInfo),
      ...covered('lint', { l: F.lint }, 'l.[]', K.lint),
    ];
    expect(miss).toEqual([]);
    expect(F.projectFor.config?.protect).toEqual(['existing/']);
  });

  it('for a standing report, compact and full', () => {
    for (const [n, r] of [['standing', F.standing], ['compact', F.standingCompact]] as const) {
      const miss = [
        ...covered(n, r, '', K.standing),
        ...covered(n, r, 'summary', K.summary),
        ...covered(n, r, 'objects.[]', K.stObject),
        ...covered(n, r, 'objects.[].units.[]', K.stUnit),
        ...covered(n, r, 'objects.[].units.[].existing', K.stText),
        ...covered(n, r, 'objects.[].units.[].ours', K.stText),
        ...covered(n, r, 'objects.[].units.[].remote', K.stText),
        ...covered(n, r, 'objects.[].units.[].diff', K.stDiff),
        ...covered(n, r, 'objects.[].units.[].diff.lines.[]', K.stLine),
        ...covered(n, r, 'objects.[].units.[].calls.[]', K.stRef),
        ...covered(n, r, 'objects.[].units.[].calledBy.[]', K.stRef),
        ...covered(n, r, 'build', K.syncBuild),
      ];
      expect(miss).toEqual([]);
    }
    // the compact report holds hashes and no text
    const u = F.standingCompact.objects[0].units[0];
    expect(u.existing && 'text' in u.existing).toBe(false);
    // every class of the document is a key of counts
    for (const c of ['unchanged', 'still-applies', 'calls-changed', 'merges-cleanly', 'conflict', 'converged', 'target-removed', 'remote-only', 'no-base', 'not-in-live']) expect(F.standing.counts).toHaveProperty(c);
  });

  it('for a sync report, a game profile, and what init made', () => {
    const miss = [
      ...covered('sync', F.sync, '', K.sync),
      ...covered('sync.items', F.sync, 'items.[]', K.syncItem),
      ...covered('game', F.game, '', K.game),
      ...covered('game.bindings', F.game, 'bindings', K.bindings),
      ...covered('games', { g: F.games }, 'g.[]', K.game),
      ...covered('init', F.init, '', K.init),
      ...covered('init.build', F.init, 'build', K.initBuild),
    ];
    expect(miss).toEqual([]);
    expect(F.init.verified).toBe(true);
  });

  it('for the upload plan (minc names are Go\'s: no json tags), its result and the verify report', () => {
    for (const [n, p] of [['plan creates', F.uploadPlanCreates], ['plan upload', F.uploadPlanUpload]] as const) {
      const miss = [
        ...covered(n, p, '', K.plan),
        ...covered(n, p, 'compiled', K.compiled),
        ...covered(n, p, 'schedule', K.schedule),
        ...covered(n, p, 'schedule.steps.[]', K.step),
        ...covered(n, p, 'schedule.steps.[].steps.[]', K.step),
        ...covered(n, p, 'schedule.decls.[]', K.decl),
        ...covered(n, p, 'schedule.creates.[]', K.mincStep),
        ...covered(n, p, 'schedule.creates.[].Decl', K.decl),
      ];
      expect(miss).toEqual([]);
    }
    const miss = [
      ...covered('result', F.uploadResult, '', K.result),
      ...covered('result.steps', F.uploadResult, 'steps.[]', K.stepResult),
      ...covered('result.creates', F.uploadResult, 'creates.[]', K.create),
      ...covered('result.build', F.uploadResult, 'build', K.buildInfo),
      ...covered('verify', F.verify, '', K.verify),
      ...covered('verify.differences', F.verify, 'differences.[]', K.verdict),
    ];
    expect(miss).toEqual([]);
    expect(F.uploadPlanCreates.schedule?.stage).toBe('creates');
    expect(F.uploadPlanUpload.schedule?.stage).toBe('upload');
    expect(F.uploadPlanCreates.schedule?.decls?.[0]).toMatchObject({ Name: 'HALL', ObjName: 'Great Hall', Needs: null });
    expect(F.uploadResult.profileCreated).toBe(true);
    expect(F.verify.ok).toBe(true);
  });

  it('for a problem (hand-written from live_fetch.go: no fixture holds one)', () => {
    const p: T.GmppProblem = { object: '#5', batch: 0, kind: 'refused', severity: 'error', message: 'Permission denied.' };
    expect(covered('problem', { p }, 'p', K.problem)).toEqual([]);
  });
});

describe('the normalizers', () => {
  it('leave real output as it is (no nil list in it, so nothing to change)', () => {
    expect(normStanding(clone(F.standing))).toEqual(F.standing);
    expect(normStanding(clone(F.standingCompact))).toEqual(F.standingCompact);
    expect(normVerify(clone(F.verify))).toEqual(F.verify);
    expect(normUploadResult(clone(F.uploadResult))).toEqual(F.uploadResult);
    const s = clone(F.uploadPlanUpload.schedule!);
    const n = normSchedule(s)!;
    expect(n.steps.map((x) => x.seq)).toEqual(s.steps.map((x) => x.seq));
    expect(n.commands).toBe(s.commands);
  });

  it('turn what Go can send as null into empty lists and maps, deeply', () => {
    const r = clone(F.standing) as unknown as Record<string, unknown>;
    r.tracked = null;
    r.counts = null;
    (r.objects as Record<string, unknown>[])[0].units = null;
    const n = normStanding(r as unknown as T.GmppStandingReport);
    expect(n.tracked).toEqual([]);
    expect(n.counts).toEqual({});
    expect(n.objects[0].units).toEqual([]);
    const s = normSchedule({ ...clone(F.uploadPlanUpload.schedule!), steps: null, problems: null } as unknown as T.GmppUploadSchedule)!;
    expect(s.steps).toEqual([]);
    expect(s.problems).toEqual([]);
    expect(normSchedule(null)).toBeNull();
    expect(normUploadResult(undefined)).toBeUndefined();
  });

  it('survive a JSON round trip: parse, stringify, parse gives the same value', () => {
    for (const v of [F.standing, F.sync, F.uploadPlanCreates, F.uploadResult, F.verify, F.init, F.game, F.projectFor]) expect(JSON.parse(JSON.stringify(v))).toEqual(v);
  });
});

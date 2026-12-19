// SPDX-License-Identifier: GPL-3.0-or-later
//
// The results of the "gmpp.*" calls, as the Go side sends them: one TypeScript type per Go struct, with the
// JSON names the structs carry (waypointmu-client/internal/gmppsvc/contract.go and the api package of
// gmpp: detect.go, standing.go, sync.go, live_fetch.go, live_game.go, live_upload_plan.go,
// live_upload_run.go, live_verify.go, init.go, textfmt.go, format.go, project/*.go).
//
// Rules the types follow:
//   - a field Go marks `omitempty` is optional here; a Go slice or map without it can still arrive as
//     `null` (a nil slice), so the client (gmppBridge.ts) turns those into [] / {} where a list is read;
//   - the types are tolerant: an unknown field is kept and ignored, a missing optional one is absent;
//   - minc.Decl and minc.Step carry NO json tags in Go, so their fields arrive capitalised (Name, ObjName,
//     Decl, Action...). They are mirrored exactly as they come.

// ---- the text calls

export type DetectionKind = 'umpp-source' | 'mush-softcode' | 'mush-dump' | 'gmpp-project' | 'other';

export interface GmppDetection {
  /** a DetectionKind, or a kind a newer gmpp adds */
  kind: string;
  /** 0..1; below 0.5 the kind is a hint only */
  confidence: number;
  reasons: string[];
}

/** The project file (gmpp-project.json). */
export interface GmppProjectConfig {
  roots?: string[];
  defines?: string[];
  include?: string[];
  game?: string;
  style?: string;
  store?: string;
  exclude?: string[];
  extensions?: string[];
  /** the dbrefs the project tracks ("#1681"), sorted */
  objects?: string[];
  /** directory prefixes whose files sync never rewrites (existing/) */
  protect?: string[];
  recipe?: string;
}

export interface GmppProjectRef {
  found: boolean;
  /** the project directory, relative to the root's top ("." for the root itself) */
  dir?: string;
  configPath?: string;
  /** the file's path relative to dir */
  rel?: string;
  /** root | source | config | none */
  role: string;
  implicitRoots?: boolean;
  config?: GmppProjectConfig;
  configError?: string;
}

export interface GmppDetectFile {
  detection: GmppDetection;
  project: GmppProjectRef | null;
}

export interface GmppInfo {
  dir?: string;
  roots: string[];
  files: number;
  compiledFiles: number;
  units: number;
  attributeSets: number;
  overridden: number;
  objects: number;
  attributeNames: number;
  references: number;
  edges: number;
  findings: number;
  commandUnits: number;
  unitsThatDidNotParse: number;
  preprocessorDiagnostics: number;
  errors?: string[];
}

export interface GmppSite {
  file: string;
  line: number;
}

/** api.FileUpdate's Diagnostics: gmpp's own Diagnostic (types.go). */
export interface GmppDiagnostic {
  severity: 'error' | 'warning' | 'info' | string;
  message: string;
  file: string;
  /** 0: none */
  line: number;
  includedFrom: GmppSite[];
  fatal?: boolean;
}

export interface GmppUpdateInfo {
  changed: string[];
  fastPath: number;
  recompiled: number;
  parsed: number;
  reused: number;
  /** a Go time.Duration, in nanoseconds */
  took: number;
}

export interface GmppFileUpdate {
  update: GmppUpdateInfo;
  diagnostics: GmppDiagnostic[];
  generation: number;
}

/** project.Diagnostic: what gmpp.lint returns. */
export interface GmppLintFinding {
  kind: string;
  severity: string;
  confidence?: string;
  message: string;
  file?: string;
  line?: number;
  unit: number;
  /** OBJECT/ATTR */
  label?: string;
  /** byte offsets in the unit's value; -1 when none */
  start: number;
  end: number;
}

export interface GmppFormatMessage {
  line: number;
  offset: number;
  message: string;
}

/** api.TextResult: Expand and Collapse. */
export interface GmppTextResult {
  text: string;
  messages: GmppFormatMessage[];
}

export interface GmppCanonicalResult {
  text: string;
  unsure: boolean;
  unsureLines: number[];
  rules: string[];
}

export interface GmppFormatFold {
  start: number;
  end: number;
  line0: number;
  line1: number;
  depth: number;
  kind: string;
}

export interface GmppFormatResult {
  text: string;
  changed: boolean;
  messages: GmppFormatMessage[];
  cursorsAfter: number[];
  mapOk: boolean;
  folds: GmppFormatFold[];
}

export interface GmppExpandOptions {
  indent?: number;
  maxWidth?: number;
  noNormalize?: boolean;
}

export interface GmppFormatOptions {
  style?: string;
  width?: number;
  indent?: number;
  expand?: number;
  fold?: number;
  collapse?: boolean;
  range?: { from: number; to: number };
  cursors?: number[];
}

export interface GmppCanonicalOptions {
  source?: boolean;
  escapeBreaks?: boolean;
}

// ---- the session

/**
 * gmpp.session.current: {session: null | {id,name,host?,port?,state}}. The contract carries nothing else:
 * the account's dbref and its rights are the library's Identity, which the host reads for a call but
 * does not report here (see the optional fields: shown when a newer host sends them).
 */
export interface GmppSession {
  id: string;
  name: string;
  host?: string;
  port?: number;
  state: string;
  /** not in the contract today: api.Identity.Dbref */
  dbref?: string;
  /** not in the contract today: api.Pace.Exempt */
  exempt?: boolean;
  /** not in the contract today: api.Identity.CanExamine */
  canExamine?: boolean;
}

// ---- long calls

export type GmppJobStatus = 'done' | 'cancelled' | 'connection-lost' | 'error';

/** The fields every long call's data begins with ("id", "status", "error?"), then the call's own fields. */
export interface GmppJob {
  id: string;
  status: GmppJobStatus;
  error?: string;
}

/** The common fields of a long call. */
export interface GmppLiveReq {
  root: string;
  /** the project folder, root-relative */
  dir: string;
  session?: string;
  id?: string;
  timeoutMs?: number;
  marker?: string;
}

/** The Wails event "gmpp:progress". */
export interface GmppProgress {
  id: string;
  method: string;
  /** start, connect, fetch, sync, upload, verify, init, done */
  phase: string;
  done: number;
  total: number;
  current?: string;
  /** on the last event: done, cancelled, connection-lost, error */
  status?: string;
  /** unix milliseconds */
  at: number;
}

/** api.Problem. */
export interface GmppProblem {
  /** "#N"; empty for a whole capture */
  object?: string;
  batch: number;
  /** refused, timeout, missing, not-fetched, empty, capture-error, bad-heading, truncated-8k, long-line, value-mismatch, ... */
  kind: string;
  /** error: the object is not in the dump; warning: it is, with a caveat; note */
  severity: 'error' | 'warning' | 'note' | string;
  message: string;
}

/** FetchSummary (gmppsvc): a fetch's outcome without the dump text. */
export interface GmppFetchSummary {
  requested: string[];
  fetched: string[];
  complete: boolean;
  problems: GmppProblem[];
  captures: number;
  commands: number;
  waitedMs: number;
  dumpBytes: number;
  notes?: string[];
  dump?: string;
}

// ---- standing

export type StandingClass =
  | 'unchanged'
  | 'still-applies'
  | 'calls-changed'
  | 'merges-cleanly'
  | 'conflict'
  | 'converged'
  | 'target-removed'
  | 'remote-only'
  | 'no-base'
  | 'not-in-live';

export type StandingAction = 'none' | 'apply-remote' | 'keep-ours' | 'needs-person';

export interface GmppSyncBuild {
  n: number;
  id: string;
}

export interface GmppStandingSummary {
  units: number;
  ourChanges: number;
  remoteChanges: number;
  needsPerson: number;
  applyRemote: number;
  notInLiveUnits: number;
}

export interface GmppStandingText {
  hash: string;
  text?: string;
}

export interface GmppStandingRef {
  unit: string;
  mode?: string;
  remoteChange?: string;
  ourChange?: string;
}

export interface GmppStandingLine {
  /** "-": in EXISTING only; "+": in the new data only */
  op: '-' | '+' | string;
  text: string;
}

export interface GmppStandingTreeChange {
  op: string;
  path: string;
  from?: string;
  to?: string;
}

export interface GmppStandingDiff {
  lines?: GmppStandingLine[];
  linesAdded: number;
  linesRemoved: number;
  tree?: GmppStandingTreeChange[];
  treeTotal?: number;
  layoutOnly?: boolean;
}

export interface GmppStandingUnit {
  /** "#N/ATTR" */
  id: string;
  object: string;
  dbref: number;
  attr: string;
  file?: string;
  line?: number;
  existing?: GmppStandingText;
  /** none, changed, deleted, added, unknown */
  remoteChange: string;
  diff?: GmppStandingDiff;
  /** none, edited, new, deleted, unknown */
  ourChange: string;
  ours?: GmppStandingText;
  remote?: GmppStandingText;
  merged?: string;
  /** a StandingClass */
  standing: string;
  reasons: string[];
  calls?: GmppStandingRef[];
  callsTotal?: number;
  calledBy?: GmppStandingRef[];
  calledByTotal?: number;
  /** a StandingAction */
  action: string;
  /** Sync's refusal code (protected, macro-expanded, define, computed, not-compiled, copied, comments, not-written ...) */
  refusedCode?: string;
  refusedWhy?: string;
}

export interface GmppStandingObject {
  object: string;
  dbref: number;
  counts: Record<string, number>;
  units: GmppStandingUnit[];
}

export interface GmppStandingReport {
  scope: string;
  /** reference | test */
  role: string;
  dump?: string;
  live?: string;
  liveCoverage?: string;
  baseSnapshot?: string;
  baseCoverage?: string;
  build?: GmppSyncBuild;
  tracked: string[];
  trackedInNewData: number;
  trackedNotInNewData?: string[];
  trackedNotInBase?: string[];
  counts: Record<string, number>;
  syncCounts: Record<string, number>;
  summary: GmppStandingSummary;
  objects: GmppStandingObject[];
  writesVerified: boolean;
  notes?: string[];
  timingsMicros?: Record<string, number>;
}

export interface GmppStandingData {
  report: GmppStandingReport;
  fetch?: GmppFetchSummary;
}

export type GmppStandingResult = GmppJob & Partial<GmppStandingData>;

// ---- sync

export interface GmppComment {
  [field: string]: unknown;
}

export interface GmppSyncItem {
  id: string;
  dbref: number;
  attr: string;
  status: string;
  file?: string;
  line?: number;
  game?: string;
  ours?: string;
  base?: string;
  /** patch | refused | report */
  action: string;
  refusedCode?: string;
  refusedWhy?: string;
  applied?: boolean;
  detail?: string;
  commentsLost?: GmppComment[];
}

export interface GmppSyncApplied {
  files?: string[];
  patched: number;
  added: number;
  verified: boolean;
  error?: string;
  rolledBack?: boolean;
}

export interface GmppSyncReport {
  scope: string;
  dump: string;
  tracked: string[];
  trackedInDump: number;
  trackedMissingFromDump?: string[];
  dumpSections: number;
  build: GmppSyncBuild | null;
  counts: Record<string, number>;
  refused: number;
  items: GmppSyncItem[];
  notes?: string[];
  apply?: GmppSyncApplied;
  timingsMicros?: Record<string, number>;
  attributesOfObjectsNotInDump: number;
  baseSnapshot?: string;
  baseCoverage?: string;
  trackedNotInBase?: string[];
  liveCoverage?: string;
  oursAttributes: number;
  gameAttributes: number;
}

export interface GmppSyncData {
  report: GmppSyncReport;
  fetch?: GmppFetchSummary;
  applied: boolean;
}

export type GmppSyncResult = GmppJob & Partial<GmppSyncData>;
export type GmppFetchResult = GmppJob & { fetch?: GmppFetchSummary };

// ---- games and upload

export interface GmppGameBindings {
  path: string;
  fingerprint?: string;
}

export interface GmppPace {
  [field: string]: unknown;
}

/** api.GameProfile: no secret in it, ever. */
export interface GmppGameProfile {
  v: number;
  id: string;
  name?: string;
  /** reference | test */
  role: string;
  bindings?: GmppGameBindings;
  baseRef?: string;
  lastBuild?: string;
  lastSnapshot?: string;
  tracked?: string[];
  pace?: GmppPace;
  marker?: string;
  charset?: string;
  anchor?: string;
  errorPatterns?: string[];
  created?: string;
}

/** minc.Decl: NO json tags, so the names are Go's. */
export interface MincDecl {
  Name: string;
  /** thing, room, exit, player */
  Type: string;
  /** the in-game name; empty: derived from Name */
  ObjName: string;
  Owner: string;
  Needs?: string[] | null;
  After?: string[] | null;
  File: string;
  Line: number;
}

/** minc.Step: NO json tags. Action: skip, create, adopt, recreate, resolve, stop. */
export interface MincStep {
  Decl: MincDecl;
  Action: string;
  Dbref?: string;
  Reason?: string;
}

export interface GmppUploadStep {
  seq: number;
  /** switch | send | once | trailer */
  kind: string;
  account?: string;
  commands?: string[];
  idempotent?: boolean;
  key?: string;
  check?: string;
  steps?: GmppUploadStep[];
}

export interface GmppUploadSchedule {
  id: string;
  /** creates | upload */
  stage: string;
  needsRecompile?: boolean;
  decls?: MincDecl[];
  creates?: MincStep[];
  steps: GmppUploadStep[];
  commands: number;
  captures: number;
  problems: GmppProblem[];
  notes?: string[];
}

/** compiledInfo (gmppsvc): counts of the compile, not the commands. */
export interface GmppCompiledInfo {
  commands: number;
  creates: number;
  diagnostics?: string;
  fatal?: boolean;
}

export interface GmppUploadPlan {
  /** "" when the compile failed */
  planId: string;
  compiled: GmppCompiledInfo;
  /** null when the compile failed */
  schedule: GmppUploadSchedule | null;
}

export interface GmppStepResult {
  seq: number;
  kind: string;
  /** done | skipped | error | ambiguous */
  status: string;
  sent?: number;
  chunksDone?: number;
  errors?: string[];
  replies?: string[];
  message?: string;
}

export interface GmppCreateResult {
  name: string;
  action: string;
  dbref: string;
}

export interface GmppBuildInfo {
  id: string;
  n: number;
  game: string;
  parent?: string;
  ref: string;
  last: string;
  files: number;
  attributes: number;
}

export interface GmppUploadResult {
  game?: string;
  planId: string;
  creates?: GmppCreateResult[];
  steps: GmppStepResult[];
  done: boolean;
  stopped?: string;
  captures: number;
  commands: number;
  waitedMs: number;
  profileCreated?: boolean;
  build?: GmppBuildInfo;
}

export type GmppUploadRunResult = GmppJob & { result?: GmppUploadResult };

export interface GmppAttrVerdict {
  id: string;
  /** equal, converged, transformed, differs, gone, volatile, unverified */
  verdict: string;
  /** trailing-space, line-breaks, ansi-loss, truncated-8k, normalized */
  class?: string;
  sent: string;
  live?: string;
}

export interface GmppVerifyReport {
  game: string;
  build: number;
  record: string;
  objects: string[];
  unverifiable: number;
  counts: Record<string, number>;
  differences: GmppAttrVerdict[];
  transformed: GmppAttrVerdict[];
  fetch?: unknown;
  standing?: GmppStandingReport;
  standingNote?: string;
  ok: boolean;
}

export type GmppVerifyResult = GmppJob & { report?: GmppVerifyReport };

// ---- init

export interface GmppInitBuild {
  n: number;
  id: string;
  attributes: number;
  files: number;
}

export interface GmppInitResult {
  game: string;
  objects: string[];
  /** auto | supplied */
  recipe: string;
  recipeFile: string;
  entry: string;
  snapshot: string;
  coverage: string;
  build: GmppInitBuild;
  files: string[];
  replaced?: string[];
  stale?: string[];
  attributes: number;
  skipped?: number;
  leftOut?: string[];
  /** the round trip and the compile against the data passed */
  verified: boolean;
  notes?: string[];
  timingsMicros?: Record<string, number>;
}

export type GmppInitData = { result: GmppInitResult; fetch?: GmppFetchSummary };
export type GmppInitJob = GmppJob & Partial<GmppInitData>;

// ---- requests

export interface GmppFetchReq extends GmppLiveReq {
  objects?: string[];
  includeDump?: boolean;
}

export interface GmppSyncReq extends GmppLiveReq {
  apply?: boolean;
  adoptAdded?: boolean;
  dropInlineComments?: boolean;
  game?: string;
  base?: string;
  build?: string;
  includeDump?: boolean;
}

export interface GmppStandingReq extends GmppLiveReq {
  verifyWrites?: boolean;
  noText?: boolean;
  unchanged?: boolean;
  game?: string;
  base?: string;
  build?: string;
}

export interface GmppUploadPlanReq {
  root: string;
  dir: string;
  argv?: string[];
  mincPath?: string;
  game?: string;
  onceAnchor?: string;
  chunkSize?: number;
  buildId?: string;
  trailer?: string;
  recreate?: Record<string, boolean>;
  adopt?: Record<string, string>;
  /** by in-game name; held in memory by the host only, never returned or stored */
  passwords?: Record<string, string>;
  session?: string;
}

export interface GmppUploadRunReq extends Partial<GmppLiveReq> {
  planId: string;
  game?: string;
  role?: 'reference' | 'test';
  record?: boolean;
  resume?: GmppUploadResult;
  /** step number -> true */
  accept?: Record<string, boolean>;
  continueOnError?: boolean;
  adoptSingle?: boolean;
  errorPatterns?: string[];
}

export interface GmppUploadVerifyReq extends GmppLiveReq {
  game: string;
  build?: string;
  standing?: boolean;
}

export interface GmppInitReq {
  root: string;
  dir: string;
  /** one source */
  dump?: string;
  dumpPath?: string;
  fetch?: boolean;
  snapshot?: string;
  dumpName?: string;
  objects?: string[];
  allInDump?: boolean;
  recipe?: string;
  group?: string;
  whole?: boolean;
  force?: boolean;
  allowLeftOut?: boolean;
  game?: string;
  style?: string;
  note?: string;
  storeName?: string;
  session?: string;
  id?: string;
  timeoutMs?: number;
  marker?: string;
}

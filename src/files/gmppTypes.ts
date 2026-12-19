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
  /** the world the session was opened from, when it has one */
  worldId?: string;
  /** the account in use on the connection (the identity probe's answer), once known */
  account?: string;
  identityError?: string;
  /** not in the contract today: api.Identity.Dbref */
  dbref?: string;
  /** not in the contract today: api.Pace.Exempt */
  exempt?: boolean;
  /** not in the contract today: api.Identity.CanExamine */
  canExamine?: boolean;
}

/** gmpp.session.list: every game connection the app holds, and the id of the one in front. */
export interface GmppSessionList {
  sessions: GmppSession[];
  /** the session in front (null: none) */
  current: string | null;
}

// ---- finding the project's objects, and the define set of a game

/** gmpp.discover: where the project's own files name an object: created.minc, existing/ or changes/. */
export type GmppFoundIn = 'created' | 'existing' | 'changes';

export interface GmppDiscoveredObject {
  /** "#N" */
  object: string;
  dbref: number;
  /** the #define names that stand for it */
  names?: string[] | null;
  sources: GmppFoundIn[];
  files?: string[] | null;
  tracked: boolean;
}

export interface GmppDiscovery {
  objects: GmppDiscoveredObject[];
  tracked: number;
  /** the objects not tracked yet */
  new: number;
  counts: Record<string, number>;
  notes?: string[] | null;
}

/** One combination of the project's switches built against the game's texts. */
export interface GmppDefineCandidate {
  name: string;
  flags: string[];
  defines: string[];
  units: number;
  equal: number;
  differ: number;
  absent: number;
  /** attributes alike (60% or more, the identical ones too) and the mean similarity 0..1 */
  similar?: number;
  avgSim?: number;
  /** "N of M attributes similar (avg X%), K identical" */
  detail?: string;
  score: number;
  chosen?: boolean;
}

/** gmpp.suggestDefines: read-only probes of a game, and the define set that matches it. */
export interface GmppDefineSuggestion {
  /** the whole list suggested */
  defines: string[];
  add: string[];
  remove: string[];
  same: boolean;
  /** reference: the game holds the original; test: it holds our changes */
  role?: string;
  created: { checked: number; exist: number; missing?: string[] | null };
  reasons: string[];
  candidates: GmppDefineCandidate[];
  fetched: string[];
  problems?: GmppProblem[] | null;
}

export type GmppSuggestDefinesResult = GmppJob & { suggestion?: GmppDefineSuggestion };

// ---- matching the project to a game by similarity

/** same: the game's object at the project's own dbref; matched: found at another dbref; ambiguous: two are about as alike; none: nothing alike */
export type GmppMatchStatus = 'same' | 'matched' | 'ambiguous' | 'none';

/** Another object of the game that could be the one. */
export interface GmppMatchCandidate {
  /** "#N" */
  game: string;
  name?: string;
  /** 0..1 */
  confidence: number;
  identical: number;
  different: number;
  absent: number;
}

/** The proposal for one object of the project (api.ObjectMatch). */
export interface GmppObjectMatch {
  /** "#N", the project's dbref */
  project: string;
  /** the name the project suggests (a #define name read as words) */
  name?: string;
  attrs: number;
  status: GmppMatchStatus;
  /** "#N" of the game ("" for none) */
  game?: string;
  gameName?: string;
  /** 0..1 */
  confidence: number;
  /** confident enough to be preselected */
  auto: boolean;
  /** attributes equal but for noise / with another text / the project has and the game lacks / the game has and the project lacks */
  identical: number;
  different: number;
  absent: number;
  extra: number;
  sameAttrs?: string[] | null;
  differAttrs?: string[] | null;
  absentAttrs?: string[] | null;
  extraAttrs?: string[] | null;
  alternatives?: GmppMatchCandidate[] | null;
}

/** gmpp.match: api.MatchReport. */
export interface GmppMatchReport {
  objects: GmppObjectMatch[];
  /** every object is at its own dbref in the game */
  identity: boolean;
  counts: Record<string, number>;
  auto: number;
  read: string[];
  problems?: GmppProblem[] | null;
  notes?: string[] | null;
}

export type GmppMatchResult = GmppJob & { match?: GmppMatchReport };

/** api.AdoptResult. */
export interface GmppAdoptResult {
  game: string;
  ref: string;
  snapshot: string;
  /** game: the matched texts of the game; existing: the project's existing/ texts */
  source: string;
  objects: number;
  attributes: number;
  mapped: number;
  identity: boolean;
  missing?: string[] | null;
  problems?: GmppProblem[] | null;
  profileCreated: boolean;
}

/** gmpp.recognise: api.Recognition. Is the game the one existing/ came from? */
export type GmppRecogClass = 'original' | 'close' | 'other';
export interface GmppRecogDiff {
  object: string;
  attr: string;
  kind: 'changed' | 'missing';
  sim?: number;
}
export interface GmppRecognition {
  class: GmppRecogClass;
  /** of `total` attributes of existing/ (in the objects sampled), `identical` are the same in the game; `similar` of the others are alike */
  identical: number;
  similar: number;
  total: number;
  sampled: number;
  found: number;
  /** how many objects existing/ names (the sample is a spread of them) */
  candidates: number;
  differing: GmppRecogDiff[];
  differingTotal: number;
  /** every object existing/ names */
  objects: string[];
  problems?: GmppProblem[];
  summary: string;
}
export type GmppRecogniseResult = GmppJob & { recognition?: GmppRecognition };
/** gmpp.baseline.adoptExisting: api.AdoptFolderResult. */
export interface GmppAdoptFolderResult {
  game: string;
  ref: string;
  previous?: string;
  files: number;
  snapshot?: string;
  unchanged?: boolean;
  profileCreated: boolean;
  notes?: string[];
}

export type GmppAdoptBaseResult = GmppJob & { adopted?: GmppAdoptResult; game?: GmppGameProfile };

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
  /** the -D flags this game is built with (INSTALL, WITH_EXISTING, ...): the define set that belongs to it */
  defines?: string[];
  /** which object of THIS game is each object of the project ("#10": "#110"), found by similarity and confirmed by a person; reading goes through it, uploading is refused while it is not the identity */
  map?: Record<string, string>;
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
  /** the main file of the build, relative to dir (the build's root) */
  entry?: string;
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
  /** cobradeploy's account rules applied before planning */
  users?: { pattern?: string; aliases?: boolean; defaultUser?: string; userMap?: Record<string, string>; requireAccount?: boolean };
  /** the reply lines a step keeps (0: 50, negative: all) */
  maxReplies?: number;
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

// ---- the workbench calls (output, defines, includes, offlines, symbols, check, dry run, options, project file)
// The Go shapes are in gmpp/docs/api.md (section Workbench) and waypointmu-client/internal/gmppsvc/contract.go.
// "entry" names the file of the build (the build's own "root" would collide with the root id). Every list that can
// arrive as null is read through the client (gmppBridge.ts); unknown fields are kept and ignored.

/** gmpp.Site */
export interface GmppSiteRef {
  file: string;
  line: number;
}

export interface GmppSourceRange {
  file: string;
  line: number;
  col?: number;
  endLine?: number;
  endCol?: number;
}

export interface GmppOutputProblem {
  severity: 'error' | 'warning' | 'info' | string;
  message: string;
  file?: string;
  line?: number;
  includedFrom?: GmppSiteRef[];
  fatal?: boolean;
}

export interface GmppOutputMarker {
  command: number;
  line: number;
  kind: 'user' | 'gmpp' | string;
  user?: string;
  game?: string;
  verb?: string;
  payload?: string;
  file?: string;
  srcLine?: number;
}

export interface GmppOutputChunk {
  user: string;
  marker: number;
  first: number;
  last: number;
  commands: number;
  line: number;
  game?: string;
}

/** One line of the preprocessed output. n is 1-based, in the numbering of the whole output. */
export interface GmppOutLine {
  n: number;
  text: string;
  /** the command's index; -1: none */
  command: number;
  user?: string;
  /** the source line of the first run */
  line?: number;
  origin?: GmppSourceRange;
}

export interface GmppOutputCounts {
  commands: number;
  errors: number;
  warnings: number;
}

/** The summary of a build; the lines are fetched by page (gmpp.output.lines) under `id`. */
export interface GmppOutputSummary {
  id: string;
  status?: string;
  root?: string;
  generation: number;
  cached: boolean;
  /** ns */
  took: number;
  tookMs?: number;
  /** bytes of the text */
  total: number;
  lineCount: number;
  commandCount: number;
  counts: GmppOutputCounts;
  fatal: boolean;
  problems: GmppOutputProblem[];
  stderr: string;
  markers: GmppOutputMarker[];
  chunks: GmppOutputChunk[];
  defines: string[];
  include: string[];
  own?: boolean;
  firstLine?: number;
  lines?: GmppOutLine[];
  linesMore?: boolean;
}

export interface GmppOutputReq {
  entry?: string;
  options?: GmppBuildOptions;
  markers?: GmppMarkerOptions;
  range?: { from: number; to: number };
  trailer?: boolean;
  includeLines?: boolean;
  id?: string;
}

export interface GmppUmppFlags {
  strict?: boolean;
  wordBoundaries?: boolean;
  blankSuppress?: boolean;
  imacros?: string[];
}

export interface GmppBuildOptions {
  defines?: string[];
  include?: string[];
  flags?: GmppUmppFlags;
  overrides?: Record<string, string>;
  now?: string;
  game?: string;
  compat?: string;
  generatedMinc?: string;
}

export interface GmppMarkerOptions {
  pattern?: string;
  aliases?: boolean;
  defaultUser?: string;
  userMap?: Record<string, string>;
}

export interface GmppOutLinesPage {
  id: string;
  lines: GmppOutLine[];
  total: number;
  firstLine: number;
  /** the `from` of the next page */
  next: number;
  done: boolean;
}

export interface GmppOutCommand {
  index: number;
  line: number;
  endLine: number;
  kind: 'attr-set' | 'other' | 'trailer' | string;
  object?: string;
  attr?: string;
  text: string;
  truncated?: boolean;
  bytes: number;
  source: GmppSourceRange[];
  user?: string;
  marker?: 'user' | 'gmpp' | string;
  overridden?: boolean;
  tooLong?: boolean;
  unit: number;
}

export interface GmppOutCommandsPage {
  id: string;
  commands: GmppOutCommand[];
  listed: number;
  total: number;
  /** a command index; -1 at the end */
  next: number;
}

export interface GmppLocate {
  id?: string;
  line?: number;
  found: boolean;
  command: number;
  source: GmppSourceRange[];
  user?: string;
  includedFrom?: GmppSiteRef[];
  file?: string;
  srcLine?: number;
  srcCol?: number;
  exact?: boolean;
}

export interface GmppLinesAt {
  id?: string;
  file?: string;
  line?: number;
  /** the first output line of each command made from the source line */
  lines: number[];
  positions: { line: number; endLine: number; command: number }[];
}

export interface GmppPlace extends GmppSiteRef {
  endLine?: number;
  includedFrom?: GmppSiteRef[];
}

export type GmppDefineOrigin = 'project file' | 'caller' | 'preset' | 'options' | 'override' | 'source' | 'pragma' | 'generated' | 'builtin' | string;

export interface GmppDefinedName {
  name: string;
  value: string;
  args?: string;
  origin: GmppDefineOrigin;
  preset?: string;
  at?: GmppPlace;
  redefined?: GmppPlace[];
  undefs?: GmppPlace[];
  undefinedAtEnd?: boolean;
  overridden?: boolean;
  original?: string;
  uses: number;
  useAt?: GmppPlace[];
}

export interface GmppFlagTest extends GmppPlace {
  kind: string;
  arg: string;
  defined: boolean;
  ran: boolean;
  evaluated: boolean;
  taken: boolean;
}

export interface GmppTestedName {
  name: string;
  defined: boolean;
  definedInSource: boolean;
  neverDefined: boolean;
  tests: GmppFlagTest[];
  guard: boolean;
  branchDepends: boolean;
  effect: string;
}

export interface GmppGuess {
  name: string;
  confidence: 'flag' | 'high' | 'medium' | 'marked' | string;
  reasons: string[];
  uses: number;
  useAt?: GmppPlace[];
}

export interface GmppDefinesReport {
  id?: string;
  status?: string;
  root: string;
  generation: number;
  defined: GmppDefinedName[];
  tested: GmppTestedName[];
  notDefined: string[];
  guesses: GmppGuess[];
  attributes: { name: string; uses: number }[];
  summary: string;
}

export type GmppIncludeState = 'ok' | 'missing' | 'off' | 'cycle' | 'ambiguous' | 'outside' | string;

export interface GmppIncludeNode {
  name: string;
  path: string;
  from: GmppSiteRef;
  directive: string;
  state: GmppIncludeState;
  repeated?: boolean;
  tried?: string[];
  candidates?: string[];
  depth: number;
  size: number;
  lines: number;
  units: number;
  children: GmppIncludeNode[];
}

export interface GmppIncludeTree {
  root: string;
  generation: number;
  node: GmppIncludeNode;
  files: number;
  missing: number;
  ambiguous: number;
  cycles: number;
  off: number;
  outside: number;
}

export interface GmppOffLines {
  file: string;
  ranges: { from: number; to: number }[];
}

export interface GmppDefineSite {
  name: string;
  file: string;
  line: number;
  value: string;
  args?: string;
  via: string;
  active: boolean;
  last: boolean;
}

export interface GmppSymbolInfo {
  kind: 'define' | 'define-use' | 'condition-name' | 'include' | 'attribute' | 'function' | 'object' | 'none' | string;
  name: string;
  line: number;
  col: number;
  endCol: number;
  definition?: GmppSourceRange;
  definitions?: GmppDefineSite[];
  value?: string;
  detail?: string;
  uses?: number;
}

export interface GmppDefinitionOf {
  name: string;
  found: boolean;
  sites: GmppDefineSite[];
}

export interface GmppUsesOf {
  name: string;
  count: number;
  uses: { file: string; line: number; kind: 'define' | 'undef' | 'test' | 'expansion' | string }[];
}

export interface GmppRootCandidate {
  file: string;
  reaches: number;
  size: number;
  includes: number;
  suggested: boolean;
}

export interface GmppCheckSummary {
  id?: string;
  status?: string;
  root: string;
  generation: number;
  outputBytes: number;
  outputLines: number;
  commands: number;
  total: number;
  attributes: number;
  overridden: number;
  objects: { object: string; commands: number }[];
  created: { name: string; type?: string; objName?: string; owner?: string; file?: string; line?: number }[];
  once: { key: string; first: number; last: number; file?: string; line?: number }[];
  chunks: { user: string; game?: string; commands: number; line: number; file?: string; srcLine?: number }[];
  markers: number;
  tooLong: { command: number; line: number; bytes: number; file?: string; srcLine?: number }[];
  problems: GmppOutputProblem[];
  errors: number;
  warnings: number;
  fatal: boolean;
  blocked: string[];
  took?: number;
  text?: string;
}

export interface GmppDryRun {
  id?: string;
  status?: string;
  text: string;
  estimate?: { ms: number; seconds: number };
  commands?: number;
  problems?: GmppOutputProblem[];
  generation?: number;
}

export interface GmppPreset {
  defines?: string[];
  include?: string[];
  note?: string;
}

export interface GmppOptionsChange {
  generation: number;
  changed: boolean;
  rebuilt?: boolean;
  rescanned?: number;
  recompiled?: number;
  unitsAdded?: number;
  unitsRemoved?: number;
  unitsChanged?: number;
  units?: number;
  defines: string[];
  include: string[];
  roots: string[];
  dirty: boolean;
  took?: number;
}

export interface GmppOptionsState {
  options: GmppOptionsChange;
  flags?: GmppUmppFlags;
  overrides: Record<string, string>;
  presets: Record<string, GmppPreset>;
  activePreset?: string;
}

export interface GmppOptionsPatch {
  roots?: string[];
  include?: string[];
  defines?: string[];
  removeDefines?: string[];
  addDefines?: string[];
  flags?: GmppUmppFlags;
  overrides?: Record<string, string | null>;
  activePreset?: string;
  presets?: Record<string, GmppPreset | null>;
}

export interface GmppConfigPlan {
  path: string;
  exists: boolean;
  before: string;
  after: string;
  changed: boolean;
  reformats: boolean;
  fields: string[];
  token: string;
}

export interface GmppConfigSaved {
  saved: boolean;
  plan: GmppConfigPlan;
}

export interface GmppMincWritten {
  written: boolean;
  overwrote?: boolean;
  path: string;
  bytes?: number;
  names: { name: string; dbref: string }[];
  reason?: string;
}

// ---- the baseline: existing/ as the working view of one game's baseline

/** What the existing/ folder shows and whether anything in it was edited by hand. */
export interface GmppBaselineStatus {
  /** the folder has a manifest: it says which game it shows */
  labeled: boolean;
  game?: string;
  snapshot?: string;
  created?: string;
  root: string;
  files: number;
  /** files whose bytes no longer match what was written, files that were taken out, and files of the person's own */
  edited?: string[] | null;
  missing?: string[] | null;
  extra?: string[] | null;
  /** existing/ has files and no label yet */
  hasFiles?: boolean;
}

/** What the store holds for one game. */
export interface GmppBaselineGame {
  id: string;
  hasBaseline: boolean;
  snapshot?: string;
  objects: number;
  created?: string;
  moves: number;
}

export interface GmppBaselineStatusResult {
  status: GmppBaselineStatus;
  /** the project has a store */
  store: boolean;
  game?: GmppBaselineGame;
}

export type GmppBaselineOutcome = 'none' | 'unchanged' | 'switched' | 'no-baseline' | 'needs-choice' | 'created';

export interface GmppBindBaselineResult {
  outcome: GmppBaselineOutcome;
  game?: string;
  previous?: string;
  shown?: string;
  hasBaseline: boolean;
  files: number;
  snapshot?: string;
  created?: string;
  savedPrevious?: boolean;
  keptSnapshot?: string;
  edited?: string[] | null;
  written?: string[] | null;
  removed?: string[] | null;
  profile?: GmppGameProfile | null;
  defines?: string[] | null;
  notes?: string[] | null;
}

/** The changes between two snapshots, by object. */
export interface GmppSnapshotDiff {
  a: string;
  b: string;
  added: { key: string }[];
  removed: { key: string }[];
  changed: { key: string }[];
  unchanged: number;
  attrs?: Record<string, { added?: string[]; removed?: string[]; changed?: string[] }>;
}

export interface GmppCreateBaselineResult {
  outcome: GmppBaselineOutcome;
  game: string;
  refresh?: boolean;
  snapshot?: string;
  previous?: string;
  objects: number;
  fetched: number;
  problems?: { object?: string; kind: string; message: string }[] | null;
  diff?: GmppSnapshotDiff | null;
  bind?: GmppBindBaselineResult;
}

export type GmppCreateBaselineJob = GmppJob & { created?: GmppCreateBaselineResult };

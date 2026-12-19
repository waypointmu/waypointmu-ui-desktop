// Real output of the Go side (gmpp's api package, marshalled by encoding/json: see ../fixtures/gmpp/generate.go.txt),
// typed as the page reads it, and small builders for the states the screens have to show.
import type {
  GmppDetectFile,
  GmppDetection,
  GmppFileUpdate,
  GmppGameProfile,
  GmppInfo,
  GmppInitResult,
  GmppLintFinding,
  GmppProjectRef,
  GmppStandingReport,
  GmppStandingUnit,
  GmppSyncReport,
  GmppUploadPlan,
  GmppUploadResult,
  GmppVerifyReport,
} from '../../src/files/gmppTypes';
import detect from '../fixtures/gmpp/detect.json';
import detectFile from '../fixtures/gmpp/detectFile.json';
import files from '../fixtures/gmpp/files.json';
import game from '../fixtures/gmpp/game.json';
import games from '../fixtures/gmpp/games.json';
import init from '../fixtures/gmpp/init.json';
import lint from '../fixtures/gmpp/lint.json';
import open from '../fixtures/gmpp/open.json';
import projectFor from '../fixtures/gmpp/projectFor.json';
import standing from '../fixtures/gmpp/standing.json';
import standingCompact from '../fixtures/gmpp/standingCompact.json';
import sync from '../fixtures/gmpp/sync.json';
import updateFile from '../fixtures/gmpp/updateFile.json';
import uploadPlanCreates from '../fixtures/gmpp/uploadPlanCreates.json';
import uploadPlanUpload from '../fixtures/gmpp/uploadPlanUpload.json';
import uploadResult from '../fixtures/gmpp/uploadResult.json';
import verify from '../fixtures/gmpp/verify.json';

export const F = {
  detect: detect as GmppDetection,
  detectFile: detectFile as GmppDetectFile,
  files: files as string[],
  game: game as GmppGameProfile,
  games: games as GmppGameProfile[],
  init: init as GmppInitResult,
  lint: lint as GmppLintFinding[],
  open: open as GmppInfo,
  projectFor: projectFor as GmppProjectRef,
  standing: standing as unknown as GmppStandingReport,
  standingCompact: standingCompact as unknown as GmppStandingReport,
  sync: sync as unknown as GmppSyncReport,
  updateFile: updateFile as GmppFileUpdate,
  uploadPlanCreates: uploadPlanCreates as unknown as GmppUploadPlan,
  uploadPlanUpload: uploadPlanUpload as unknown as GmppUploadPlan,
  uploadResult: uploadResult as GmppUploadResult,
  verify: verify as unknown as GmppVerifyReport,
};

export const clone = <T,>(x: T): T => structuredClone(x);

/** The project reference of the fixture project, in a folder. */
export const projectRef = (dir = 'proj', o: Partial<GmppProjectRef> = {}): GmppProjectRef => ({
  ...clone(F.projectFor),
  dir,
  found: true,
  ...o,
  config: { ...clone(F.projectFor.config ?? {}), ...(o.config ?? {}) },
});

/** A standing report with only these units (grouped by object), counts recomputed. */
export function standingOf(units: GmppStandingUnit[], o: Partial<GmppStandingReport> = {}): GmppStandingReport {
  const r = clone(F.standing);
  const byObj = new Map<number, GmppStandingUnit[]>();
  for (const u of units) byObj.set(u.dbref, [...(byObj.get(u.dbref) ?? []), u]);
  const counts: Record<string, number> = Object.fromEntries(Object.keys(r.counts).map((k) => [k, 0]));
  for (const u of units) counts[u.standing] = (counts[u.standing] ?? 0) + 1;
  r.objects = [...byObj].map(([dbref, us]) => ({
    object: `#${dbref}`,
    dbref,
    counts: us.reduce<Record<string, number>>((m, u) => ({ ...m, [u.standing]: (m[u.standing] ?? 0) + 1 }), {}),
    units: us,
  }));
  r.counts = counts;
  r.summary = {
    ...r.summary,
    units: units.length,
    needsPerson: units.filter((u) => u.action === 'needs-person').length,
    applyRemote: units.filter((u) => u.action === 'apply-remote').length,
  };
  return { ...r, ...o };
}

export const unit = (id: string): GmppStandingUnit => {
  const u = F.standing.objects.flatMap((o) => o.units).find((x) => x.id === id);
  if (!u) throw new Error(`no fixture unit ${id}`);
  return clone(u);
};

/** A unit of the fixture made to be refused as protected (a hand-made variant: the Go fixture has no existing/ file). */
export const protectedUnit = (): GmppStandingUnit => ({
  ...unit('#10/REMOTE'),
  id: '#10/PROT',
  attr: 'PROT',
  file: 'existing/10.mush',
  line: 4,
  action: 'needs-person',
  refusedCode: 'protected',
  refusedWhy: 'existing/10.mush is protected: the game\'s value is shown',
  remote: { hash: 'h', text: 'game value\nsecond line' },
});

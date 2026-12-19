// The workbench's data: REAL output of gmpp (`gmpp project output|defines|includes|dryrun --json`) on a small synthetic
// space-like project (tests/fixtures/workbench; generated from the project text below), served by the mock host.
import { MockGmppHost } from '../../src/files/mockGmppHost';
import type { MockWorkbench, MockWorkbenchModel, WorkbenchVariant } from '../../src/files/mockWorkbench';
import { projectRef } from './gmppFixtures';
import outputBase from '../fixtures/workbench/output.base.json';
import outputInstall from '../fixtures/workbench/output.install.json';
import outputExisting from '../fixtures/workbench/output.existing.json';
import definesBase from '../fixtures/workbench/defines.base.json';
import definesInstall from '../fixtures/workbench/defines.install.json';
import definesExisting from '../fixtures/workbench/defines.existing.json';
import includesBase from '../fixtures/workbench/includes.base.json';
import includesInstall from '../fixtures/workbench/includes.install.json';
import includesExisting from '../fixtures/workbench/includes.existing.json';
import dryBase from '../fixtures/workbench/dryrun.base.json';
import dryInstall from '../fixtures/workbench/dryrun.install.json';
import dryExisting from '../fixtures/workbench/dryrun.existing.json';

export const SPACE_MUSH = `@@ A small space-like project: one upload file that includes the rest.
#ifndef INSTALL
#include "created.minc"
#endif
#include "space.minc"
\\COBRALAUNCH_USER: TASpace
#ifdef INSTALL
@create Ship Registry
@create Chip Hub
think INSTALL pass: NAME | #dbref
#else
&FN_NAME [SHIP_OBJ]=[name(%0)]
&DO_CHECK [REGISTRY_OBJ]=$check *:@pemit %#=[u([SHIP_OBJ]/FN_NAME,%0)]
#endif
#ifdef WITH_EXISTING
#include "existing/ALL.mush"
#endif
#ifndef NO_CHANGES
#include "changes/ALL.mush"
#endif
#include "chips.mush"
#include "gone.mush"
`;

export const PROJECT_FILES: Record<string, string> = {
  'proj/gmpp-project.json': '{"roots":["space.mush"]}\n',
  'proj/space.mush': SPACE_MUSH,
  'proj/space.minc': '#ifndef __SPACE_MINC__\n#define __SPACE_MINC__\n#define SHIP_OBJ #101\n#define REGISTRY_OBJ #102\n#endif\n',
  'proj/created.minc.stub': '#ifndef __CREATED_MINC__\n#define __CREATED_MINC__\n#define CHIPHUB_OBJ #-1\n#endif\n',
  'proj/chips.mush': '\\COBRALAUNCH_USER: TAIsoChip\n&CHIP_ID [CHIPHUB_OBJ]=7\n',
  'proj/changes/ALL.mush': '#include "ship-01.mush"\n#include "ship-02.mush"\n',
  'proj/changes/ship-01.mush': '\\COBRALAUNCH_USER: TACombat\n&FN_RANGE [SHIP_OBJ]=[mul(%0,2)]\n&FN_ARM [SHIP_OBJ]=[if(gt(%0,1),armed,idle)]\n',
  'proj/changes/ship-02.mush': '\\COBRALAUNCH_USER: TACombat\n&FN_SPEED [SHIP_OBJ]=[add(%0,[get(SHIP_OBJ/SPD)])]\n&FN_BAD [SHIP_OBJ]=[add(%0,1\n',
  'proj/existing/ALL.mush': '\\COBRALAUNCH_USER: TAGlobals\n&DATA_ONE [SHIP_OBJ]=one\n&DATA_TWO [SHIP_OBJ]=two\n',
  'other/loose.mush': '&A #1=x\n',
};

const v = (output: unknown, defines: unknown, includes: unknown, check: unknown, off: WorkbenchVariant['off']): WorkbenchVariant => ({ output, defines, includes, check, off });

export const MODEL: MockWorkbenchModel = {
  variants: {
    base: v(outputBase, definesBase, includesBase, dryBase, { 'space.mush': [{ from: 8, to: 10 }, { from: 16, to: 16 }] }),
    install: v(outputInstall, definesInstall, includesInstall, dryInstall, { 'space.mush': [{ from: 3, to: 3 }, { from: 12, to: 13 }, { from: 16, to: 16 }] }),
    existing: v(outputExisting, definesExisting, includesExisting, dryExisting, { 'space.mush': [{ from: 8, to: 10 }] }),
  },
  roots: ['space.mush', 'chips.mush'],
  presets: { install: { defines: ['INSTALL'], note: 'first run' }, full: { defines: ['WITH_EXISTING'] } },
  configText: '{"roots":["space.mush"]}\n',
};

/** A host that answers the text calls for the project, and the workbench's. */
export function workbenchHost(model: MockWorkbenchModel = MODEL): { host: MockGmppHost; wb: MockWorkbench } {
  const host = new MockGmppHost()
    .on('gmpp.detect', ({ head }) => ({ kind: String(head).includes('#') || String(head).startsWith('&') || String(head).startsWith('@') ? 'umpp-source' : 'other', confidence: 0.9, reasons: [] }))
    .on('gmpp.projectFor', ({ path }) => (String(path).startsWith('proj/') ? projectRef('proj', { configPath: 'proj/gmpp-project.json', config: { roots: ['space.mush'] } }) : { found: false, role: 'none' }))
    .reply('gmpp.session.current', { session: { id: 's', name: 'Space', state: 'connected' } })
    .reply('gmpp.files', ['space.mush', 'chips.mush'])
    .reply('gmpp.games.list', { games: [{ v: 1, id: 'test', name: 'Space test', role: 'test' }] })
    .reply('gmpp.updateFile', { update: { changed: [], fastPath: 0, recompiled: 0, parsed: 0, reused: 0, took: 0 }, diagnostics: [], generation: 1 })
    .on('gmpp.highlight', ({ text }) => ({ tokens: [], state: {}, fromLine: 1, toLine: String(text ?? '').split('\n').length }))
    .on('gmpp.highlight.lines', ({ fromLine, toLine }) => ({ tokens: [], state: {}, fromLine, toLine }))
    .reply('gmpp.lint', [])
    .on('gmpp.expand', ({ text }) => ({ text, messages: [] }))
    .on('gmpp.collapse', ({ text }) => ({ text, messages: [] }))
    .on('gmpp.format', ({ text }) => ({ text, changed: false, messages: [], cursorsAfter: [], mapOk: true, folds: [] }));
  const wb = host.workbench(model);
  return { host, wb };
}

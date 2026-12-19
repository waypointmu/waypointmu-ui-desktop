// Dev preview only: a small stateful game simulation on the mock host, so the Game tab, the baseline, the check, the
// upload and the verify can be walked through by hand (and by the screenshot script) with no Go side.
import { MockGmppHost } from '../../src/files/mockGmppHost';
import { F, clone, projectRef } from './gmppFixtures';

export interface PreviewGameState {
  tracked: string[];
  /** game profile id -> has a baseline */
  baselines: Record<string, { objects: number; created: string; moves: number }>;
  labeled: string | null;
  games: Record<string, { v: number; id: string; name?: string; role: string; defines?: string[]; baseRef?: string; hasBaseline?: boolean }>;
  uploads: number;
}

const fetchSummary = (n: string[]) => ({ requested: n, fetched: n, complete: true, problems: [], captures: 1, commands: 4, waitedMs: 0, dumpBytes: 100 });

export function scriptGame(host: MockGmppHost, opts: { upload?: 'ok' | 'fail'; tracked?: boolean; recog?: 'original' | 'close' | 'other' } = {}): PreviewGameState {
  const st: PreviewGameState = { tracked: opts.tracked ? ['#101', '#102'] : [], baselines: {}, labeled: null, games: {}, uploads: 0 };
  host.cache();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  host.on('gmpp.projectFor', ({ path }) => (String(path).startsWith('proj/') ? projectRef('proj', { configPath: 'proj/gmpp-project.json', config: { roots: ['space.mush'], objects: st.tracked } }) : { found: false, role: 'none' }));
  host.on('gmpp.add', ({ objects }) => { st.tracked = [...new Set([...st.tracked, ...(objects as string[])])]; return { ok: true }; });
  host.on('gmpp.remove', ({ objects }) => { st.tracked = st.tracked.filter((o) => !(objects as string[]).includes(o)); return { ok: true }; });
  host.on('gmpp.discover', () => ({
    discovery: {
      objects: [
        { object: '#101', dbref: 101, names: ['Ship Registry'], sources: ['existing', 'changes'], files: ['existing/ALL.mush'], tracked: st.tracked.includes('#101') },
        { object: '#102', dbref: 102, names: ['Registry'], sources: ['existing'], tracked: st.tracked.includes('#102') },
      ],
      tracked: st.tracked.length, new: 2 - st.tracked.length, counts: { existing: 2, changes: 1 },
    },
  }));
  host.on('gmpp.games.list', () => ({ games: Object.values(st.games) }));
  host.on('gmpp.games.save', ({ game }) => { st.games[(game as { id: string }).id] = game as never; return { game }; });
  const status = (game?: string) => ({
    status: { labeled: !!st.labeled, hasFiles: true, game: st.labeled ?? undefined, root: 'existing', files: st.labeled ? 3 : 2, created: '2026-12-19T09:00:00Z', edited: [], missing: [], extra: [] },
    store: true,
    game: game && st.baselines[game] ? { id: game, hasBaseline: true, snapshot: 's1', ...st.baselines[game] } : game ? { id: game, hasBaseline: false, objects: 0, moves: 0 } : undefined,
  });
  host.on('gmpp.baseline.status', ({ game }) => status(game as string | undefined));
  host.on('gmpp.baseline.bind', ({ game }) => {
    const g = game as string;
    const has = !!st.baselines[g];
    const previous = st.labeled ?? undefined;
    if (has) st.labeled = g;
    return { bind: { outcome: has ? 'switched' : 'no-baseline', game: g, previous, shown: st.labeled ?? 'default', hasBaseline: has, files: 3, savedPrevious: !!previous, written: has ? ['existing/ALL.mush'] : [], removed: [], defines: st.games[g]?.defines ?? [] } };
  });
  host.on('gmpp.baseline.create', async ({ game }, job) => {
    job.progress('fetch', 1, 2, '#101'); await sleep(300); job.progress('fetch', 2, 2, '#102');
    const g = game as string;
    const was = st.baselines[g];
    st.baselines[g] = { objects: 2, created: new Date().toISOString(), moves: (was?.moves ?? 0) + 1 };
    st.labeled = g;
    return { status: 'done', created: { outcome: 'created', game: g, objects: 2, fetched: 2, refresh: !!was, problems: [], bind: { outcome: 'switched', game: g, hasBaseline: true, files: 3, written: [], removed: [], defines: [] } } };
  });
  // is this game the one existing/ came from? (?recog=original|close|other, default original)
  host.on('gmpp.recognise', async (_p, job) => {
    const c = opts.recog ?? 'original';
    job.progress('fetch', 1, 2, '#101'); await sleep(500); job.progress('fetch', 2, 2, '#102');
    return { status: 'done', recognition: { class: c, identical: c === 'original' ? 298 : c === 'close' ? 281 : 3, similar: c === 'close' ? 2 : 0, total: 298, sampled: 20, found: c === 'other' ? 4 : 20, candidates: 128,
      differing: c === 'close' ? [{ object: '#6332', attr: 'MASS', kind: 'changed', sim: 0.5 }, { object: '#1686', attr: 'COL.DMG-AWAY', kind: 'missing' }] : [], differingTotal: c === 'close' ? 17 : 0, objects: ['#101', '#102'], summary: '' } };
  });
  host.on('gmpp.baseline.adoptExisting', ({ game, name, role }) => {
    const g = game as string;
    st.baselines[g] = { objects: 2, created: new Date().toISOString(), moves: 1 };
    st.labeled = g;
    st.games[g] = { v: 1, id: g, name: name as string, role: (role as string) ?? 'test', baseRef: `games/${g}/base` };
    return { adopted: { game: g, ref: `games/${g}/base`, files: 3, profileCreated: true } };
  });
  host.on('gmpp.baseline.compare', () => ({ diff: { changed: [{ key: '#101' }], added: [], removed: [], unchanged: 1, attrs: { '#101': { changed: ['FN_NAME'], added: [] } } } }));
  host.on('gmpp.baseline.restore', () => ({ restored: [] }));
  host.on('gmpp.suggestDefines', async (_p, job) => {
    job.progress('probe', 1, 3); await sleep(300); job.progress('probe', 3, 3);
    return { status: 'done', suggestion: {
      defines: ['WITH_EXISTING'], add: ['WITH_EXISTING'], remove: [], same: false, role: 'test', created: { checked: 2, exist: 2, missing: [] },
      reasons: ['All 2 objects the project creates exist in this game: INSTALL off.', 'The game\'s texts equal existing/: this game holds the original.'],
      candidates: [{ name: 'WITH_EXISTING', flags: ['WITH_EXISTING'], defines: ['WITH_EXISTING'], units: 3, equal: 3, differ: 0, absent: 0, score: 0.9, chosen: true }, { name: '(none)', flags: [], defines: [], units: 2, equal: 0, differ: 2, absent: 0, score: 0 }],
      fetched: ['#101'], problems: [],
    } };
  });
  host.on('gmpp.standing', async (_p, job) => {
    job.progress('fetch', 1, 2, '#10'); await sleep(400); job.progress('fetch', 2, 2, '#11');
    return { status: 'done', fetch: fetchSummary(['#10', '#11']), report: clone(F.standing) };
  });
  host.on('gmpp.upload.run', async (_p, job) => {
    job.progress('run', 1, 7, 'space.mush'); await sleep(500); job.progress('run', 7, 7);
    st.uploads++;
    if (opts.upload === 'fail') return { status: 'error', error: 'The game stopped answering after 4 of 7 commands.' };
    return { status: 'done', result: { ...clone(F.uploadResult), profileCreated: false } };
  });
  host.on('gmpp.upload.verify', async () => ({ status: 'done', report: clone(F.verify) }));
  return st;
}

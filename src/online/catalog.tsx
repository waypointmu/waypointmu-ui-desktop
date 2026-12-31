/**
 * World Catalog games in the world list, browsed as the web client shows them. The browse screen is
 * copied from webui/src/platform/catalog (Screen.tsx, ListSection.tsx); submitting, reports and the
 * editors' work stay on the website.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { rpc } from '@common/catalog/api';
import {
  codebaseName,
  connectionOf,
  freeName,
  getListed,
  keepLanguageChoice,
  search,
  separateTls,
  type Entry,
  type Facets,
  type Sort,
} from '@common/catalog/data';
import { filtersOf, noPicks, startPicks, type Picks } from '@common/catalog/picks';
import { connectTarget, followedWorld, worldOfEntry } from '@common/catalog/worlds';
import type { WorldManagerContext, WorldManagerExtension } from '@common/lib/ui';
import { RouteMenu, useRouteChoice } from '@common/components/online/RouteMenu';
import { WorldHead } from '@common/components/dialogs/WorldHead';
import { gameTypeName } from '@common/components/dialogs/WorldManager';
import { DayGraph } from './dayGraph';
import { onlineHost, PUBLIC_VIA, routeName } from '@common/lib/online';
import { showConnected } from '@common/state/controller';
import { useUi } from '@common/state/stores';
import { create } from 'zustand';
import { bindings } from './bindings';
import { About, CardRow, Facts } from './catalogEntry';
import { FilterPanel, activePicks } from './catalogFilters';
import './catalog.css';

/** What the browse screen opens on. */
interface View {
  sort?: Sort;
  featured?: boolean;
  id?: string;
}

/** null: closed. */
const useShown = create<{ at: View | null }>()(() => ({ at: null }));
const show = (at: View | null): void => useShown.setState({ at });
// closing the World manager leaves the catalog too
useUi.subscribe((s, before) => {
  if (before.dialog === 'worlds' && s.dialog !== 'worlds') show(null);
});

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A game's page on the website (reports and suggestions are made there), or its list of games. */
const openGamePage = (id: string): void => void bindings()?.OnlineGamePage(id).catch(() => undefined);

function Short({ title, items, open }: { title: string; items: Entry[]; open?: boolean }) {
  if (!items.length) return null;
  return (
    <details open={open}>
      <summary>{title}</summary>
      <ul>
        {items.map((e) => (
          <li key={e.id}>
            <button type="button" title={e.tagline || undefined} onClick={() => show({ id: e.id })}>
              {e.name}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** A catalog game's page in the World manager (a wpmu://world link, links.tsx). */
export function openCatalogGame(id: string): void {
  useUi.getState().openDialog('worlds');
  show(null);
  setTimeout(() => show({ id }), 0); // a screen already up takes the new game
}

function ListSection() {
  const [lists, setLists] = useState<{ featured: Entry[]; newest: Entry[]; popular: Entry[] }>({ featured: [], newest: [], popular: [] });
  useEffect(() => {
    let live = true;
    const get = (to: keyof typeof lists, p: ReturnType<typeof search>) =>
      p.then((r) => void (live && setLists((old) => ({ ...old, [to]: r.items })))).catch(() => undefined);
    void get('featured', search('', { featured: true }, 'popular', null, 20));
    void get('newest', search('', {}, 'newest', null, 5));
    void get('popular', search('', {}, 'popular', null, 5));
    return () => {
      live = false;
    };
  }, []);
  return (
    <section className="wpc-group" aria-label="World Catalog">
      <h2>World Catalog</h2>
      <button type="button" className="wpc-row wpc-search-row" onClick={() => show({})}>
        Search the catalog
      </button>
      <Short title="Featured" items={lists.featured} open />
      <Short title="Newly listed" items={lists.newest} />
      <Short title="Most followed" items={lists.popular} />
    </section>
  );
}

/**
 * A catalog game's route. Until one is picked, as the phone app offers it: the player's own relay
 * (the one new worlds open on, else the first paired), else the public relay if the account may use
 * it, else direct.
 */
function useGameRoute() {
  const host = onlineHost()!; // this module is installed with it
  const ready = host.useInfo().relay === 'ready';
  const squatters = useUi((s) => s.squatters);
  const engine = useUi((s) => s.engine);
  const [chosen, pick] = useState<string | null>(null);
  const [newWorlds, setNewWorlds] = useState('');
  useEffect(() => {
    let live = true;
    void engine
      ?.connectSettings()
      .then((cs) => live && setNewWorlds(cs.via ?? ''))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [engine]);
  const paired = squatters.filter((q) => q.paired);
  const can = (via: string): boolean => via === 'direct' || (via === PUBLIC_VIA ? ready : paired.some((q) => q.id === via));
  const own = paired.find((q) => q.id === newWorlds) ?? paired[0];
  const via = chosen && can(chosen) ? chosen : (own?.id ?? (ready ? PUBLIC_VIA : 'direct'));
  const choice = useRouteChoice(host, via);
  return { host, via, pick, choice };
}

/** A game's page: Connect in the header that stays put, the rest of what can be done with it below. */
function Detail({ ctx, e, onBack }: { ctx: WorldManagerContext; e: Entry; onBack(): void }) {
  const route = useGameRoute();
  const worlds = useUi((s) => s.worlds);
  const squatters = useUi((s) => s.squatters);
  const saved = followedWorld(worlds, e.id);
  const at = connectionOf(e);
  const [error, setError] = useState('');
  // the player's choice when a game's certificate is refused: the same game on its plain port
  const connect = async (plain = false): Promise<void> => {
    const engine = useUi.getState().engine;
    if (!engine) return;
    setError('');
    try {
      // the route is always said, so a saved world of the same name cannot decide it
      const info = await engine.connect({ ...connectTarget(e, plain), via: route.via });
      show(null);
      ctx.close();
      showConnected(engine, info);
    } catch (x) {
      setError(message(x));
    }
  };
  return (
    <div className="wpc-detail" role="group" aria-label={e.name}>
      <WorldHead
        name={e.name}
        sub={[`${at.host}:${at.port}${at.tls ? ' TLS' : ''}`, gameTypeName(at.gameType) || (e.codebase === 'other' ? '' : codebaseName(e.codebase))].filter(Boolean).join(' · ')}
        lead={
          <button type="button" className="wpc-to-list" onClick={onBack}>
            <span aria-hidden="true">&#8592; </span>Results
          </button>
        }
        note={
          error && (
            <p className="wpc-error" role="alert">
              {error}
            </p>
          )
        }
      >
      {route.choice ? (
        <span className="split wpc-split">
          <button type="button" className="primary wpc-play" onClick={() => void connect()}>
            Connect
          </button>
          <RouteMenu
            host={route.host}
            arrow
            label="Connect through"
            value={route.via}
            onPick={route.pick}
            onManage={() => {
              show(null);
              useUi.getState().openRelays();
            }}
          />
        </span>
      ) : (
        <button type="button" className="primary wpc-play" onClick={() => void connect()}>
          Direct Connect
        </button>
      )}
      {route.choice && <p className="wpc-hint">Connects through: {routeName(route.via, squatters)}</p>}
      </WorldHead>
      <div className="wpc-scroll wpc-detail-body">
        <div className="wpc-intro">
          {/* the history the website keeps under the game's own port */}
          <DayGraph host={e.host} port={e.port} />
          <About e={e} />
        </div>
      <div className="wpc-buttons">
        {separateTls(e) && (
          <button type="button" onClick={() => void connect(true)}>
            Connect without TLS
          </button>
        )}
        {saved ? (
          <button
            type="button"
            onClick={() => {
              show(null);
              ctx.edit(saved);
            }}
          >
            In my worlds
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              show(null);
              ctx.edit({ ...worldOfEntry(e, freeName(e.name, useUi.getState().worlds)), via: route.via });
            }}
          >
            Add to my worlds…
          </button>
        )}
        <button type="button" title="Opens this game's page in your web browser" onClick={() => openGamePage(e.id)}>
          Report a problem or suggest info
        </button>
      </div>
        <Facts e={e} />
      </div>
    </div>
  );
}

// ---- browse

const SORTS: readonly (readonly [Sort, string])[] = [
  ['relevance', 'Best match'], // offered while there is a search text
  // the website's orders, by its names (components/games/GameList.astro)
  ['activity', 'Most popular'],
  ['measured', 'Most active'],
  ['active', 'Most players online'],
  ['checked', 'Recently checked'],
  ['name', 'Name'],
  ['since', 'Open longest'],
];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** The width at which the list and a world are side by side (catalog.css has the same). */
const TWO_PANES = 680;

function Browse({ ctx, view }: { ctx: WorldManagerContext; view: View }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>(view.sort ?? 'activity');
  // while there is a search text the best match comes first, unless another order is picked for it
  const [searchSort, setSearchSort] = useState<Sort>('relevance');
  const [picks, setPicks] = useState(() => startPicks(!!view.featured));
  const [open, setOpen] = useState(false);
  const [facets, setFacets] = useState<Facets>({});
  const query = useDebounced(q.trim(), 250);
  const order = query ? searchSort : sort;

  const [items, setItems] = useState<Entry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Entry | null>(null);
  // whether the player (or a link) chose what is shown; until then it is the first result
  const chosen = useRef(!!view.id);
  const asked = useRef(0);
  const panes = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const isWide = () => (panes.current?.clientWidth ?? 0) >= TWO_PANES;

  const load = useCallback(
    async (after: string | null) => {
      const mine = ++asked.current;
      setLoading(true);
      setError('');
      try {
        const page = await search(query, filtersOf(picks, query), order, after);
        if (mine !== asked.current) return;
        setItems((old) => (after ? [...old, ...page.items] : page.items));
        setNext(page.next);
        if (!after) {
          if (box.current) box.current.scrollTop = 0;
          if (!chosen.current && isWide()) setSelected(page.items[0] ?? null);
        }
      } catch (x) {
        if (mine !== asked.current) return;
        setError(message(x));
        if (!after) setItems([]);
        setNext(null);
      }
      setLoading(false);
    },
    [query, order, picks],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  useEffect(() => {
    let live = true;
    void rpc<Facets>('catalog_facets', { q: query }).then((x) => live && setFacets(x ?? {}), () => undefined);
    return () => {
      live = false;
    };
  }, [query]);

  // the next page loads as the end of the list comes into view
  useEffect(() => {
    if (!next || loading || !sentinel.current) return;
    const io = new IntersectionObserver(
      (seen) => {
        if (seen.some((s) => s.isIntersecting)) {
          io.disconnect();
          void load(next);
        }
      },
      { root: box.current, rootMargin: '400px' },
    );
    io.observe(sentinel.current);
    return () => io.disconnect();
  }, [next, loading, load]);

  useEffect(() => {
    if (!view.id) return;
    let live = true;
    void getListed(view.id)
      .then((e) => live && setSelected(e))
      .catch((x) => live && setError(message(x)));
    return () => {
      live = false;
    };
  }, [view.id]);

  const change = (p: Picks) => {
    if (p.language !== picks.language) keepLanguageChoice(p.language);
    setPicks(p);
  };
  const close = () => {
    setOpen(false);
    filterButton.current?.focus();
  };
  const pick = (e: Entry | null) => {
    chosen.current = !!e;
    setSelected(e);
  };
  // using the detail pane keeps it: a fresh page does not swap it out from under a half-written report
  const keep = () => {
    chosen.current = true;
  };

  const shown = items;
  const chips = activePicks(picks, query);

  // up and down move through the results, from the search box too
  const arrows = (ev: KeyboardEvent<HTMLDivElement>) => {
    const step = ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
    if (!step || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || !shown.length) return;
    const t = ev.target as HTMLElement;
    const onRow = t.classList.contains('wpc-card-main');
    if (!onRow && t.getAttribute('type') !== 'search') return;
    ev.preventDefault();
    const at = shown.findIndex((e) => e.id === (onRow ? t.closest<HTMLElement>('[data-id]')?.dataset.id : selected?.id));
    const to = Math.max(0, Math.min(shown.length - 1, at + step));
    const row = box.current?.querySelectorAll<HTMLElement>('.wpc-card-main')[to];
    // in one column, choosing a world would take the list away: only the focus moves
    if (isWide()) pick(shown[to]);
    if (onRow || !isWide()) row?.focus();
    row?.scrollIntoView?.({ block: 'nearest' });
  };

  return (
    <div className="wpc" role="region" aria-label="World Catalog">
      <div className="wpc-head">
        <button type="button" onClick={() => show(null)}>
          <span aria-hidden="true">&#8592; </span>Back<span className="wpc-long"> to my worlds</span>
        </button>
        <h3>World Catalog</h3>
        <button type="button" className="wpc-suggest" title="Opens in your web browser" onClick={() => openGamePage('')}>
          Games on the website
        </button>
      </div>
      <div ref={panes} className={`wpc-panes${selected ? ' has-detail' : ''}`}>
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- arrow keys for the rows inside, which are buttons */}
        <div className="wpc-results" onKeyDown={arrows}>
          <div className="wpc-controls">
            <div className="wpc-top">
              <input
                type="search"
                aria-label="Search games"
                placeholder="Search name, initials, setting or address"
                value={q}
                autoFocus={!view.id && window.matchMedia('(pointer: fine)').matches}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (!e.target.value.trim()) setSearchSort('relevance');
                }}
              />
              <select aria-label="Sort" value={order} onChange={(e) => (query ? setSearchSort : setSort)(e.target.value as Sort)}>
                {SORTS.filter(([v]) => query || v !== 'relevance').map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <button ref={filterButton} type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
                Filters{chips.length ? ` (${chips.length})` : ''}
              </button>
            </div>
            {(chips.length > 0 || (query && picks.language !== 'all')) && (
              <div className="wpc-active">
                {chips.map((c) => (
                  <button key={c.key} type="button" className="wpc-chip" aria-label={`Remove filter ${c.label}`} onClick={() => change(c.without)}>
                    {c.label} <span aria-hidden="true">&times;</span>
                  </button>
                ))}
                {query && picks.language !== 'all' && <span className="wpc-hint">Searching all languages.</span>}
              </div>
            )}
          </div>
          <div className="wpc-below">
            <div className="wpc-scroll wpc-list wpc-browse" ref={box}>
              {error && <p className="wpc-error" role="alert">The list could not be loaded. {error}</p>}
              <ul aria-label="Games" aria-busy={loading}>
                {shown.map((e) => (
                  <CardRow key={e.id} e={e} selected={selected?.id === e.id} onSelect={() => pick(e)} />
                ))}
              </ul>
              {loading ? (
                <p className="wpc-hint" role="status">Loading…</p>
              ) : (
                !error && !items.length && <p className="wpc-hint" role="status">No games match. Try fewer filters or a shorter search.</p>
              )}
              {next && <div ref={sentinel} className="wpc-sentinel" />}
            </div>
            {open && (
              <FilterPanel picks={picks} facets={facets} query={query} onChange={change} onClear={() => change(noPicks)} onClose={close} />
            )}
          </div>
        </div>
        {selected ? (
          <div className="wpc-pane" onPointerDownCapture={keep} onFocusCapture={keep}>
            <Detail key={selected.id} ctx={ctx} e={selected} onBack={() => pick(null)} />
          </div>
        ) : (
          <p className="wpc-hint wpc-placeholder">{loading ? '' : 'Select a game to see it.'}</p>
        )}
      </div>
    </div>
  );
}

function Screen({ ctx }: { ctx: WorldManagerContext }) {
  const at = useShown((s) => s.at);
  return at ? <Browse key={at.id ?? ''} ctx={ctx} view={at} /> : null;
}

export const catalog: WorldManagerExtension = {
  useScreen: () => useShown((s) => s.at !== null),
  Screen,
  ListSection,
  EditorTop: () => null,
  lockedFields: () => [],
};

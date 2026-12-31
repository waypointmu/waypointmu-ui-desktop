/**
 * A catalog game as the web client shows it, in a row and on its page. Copied from
 * webui/src/platform/catalog/Screen.tsx; change the two together.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { gameTypeName } from '@common/components/dialogs/WorldManager';
import { rpc } from '@common/catalog/api';
import {
  ADULT,
  GENERAL_NOTE,
  NONE_OFFERED,
  activityFacts,
  codebaseName,
  codebaseText,
  connectionOf,
  encodingName,
  endpointText,
  enhancements,
  isAdult,
  languageText,
  onlineNow,
  playersText,
  safeUrl,
  statusText,
  type Activity,
  type Entry,
} from '@common/catalog/data';

function Enhancements({ e }: { e: Entry }) {
  const list = enhancements(e);
  return (
    <span className="wpc-chips wpc-enh" aria-label="Protocols">
      {list.map((p) => <span key={p}>{p}</span>)}
      {!list.length && <span>{NONE_OFFERED}</span>}
    </span>
  );
}

/** "Science Fiction · Star Trek"; a genre that only repeats the tagline is left out. */
function genreText(e: Entry): string {
  const theme = (e.tagline ?? '').trim().toLowerCase();
  return e.genres
    .map((g, i) => {
      const sub = e.subgenres?.[i] ?? '';
      const named = sub && sub !== 'Other' ? sub : '';
      if (g.toLowerCase() === theme) return named;
      return named ? `${g} · ${named}` : g;
    })
    .filter(Boolean)
    .join(', ');
}

function Badges({ e }: { e: Entry }) {
  return (
    <>
      {isAdult(e) && <span className="wpc-badge wpc-adult">{ADULT}</span>}
      {e.gui?.kind && <span className="wpc-badge">Graphical interface</span>}
    </>
  );
}

/** One result: name and players, the tagline, then what kind of game it is. `share` adds how many are active. */
export function CardRow({ e, share, selected, onSelect }: { e: Entry; share?: boolean; selected: boolean; onSelect(): void }) {
  const kind = [e.codebase === 'other' ? '' : codebaseName(e.codebase), genreText(e)].filter(Boolean).join(' · ');
  // as the website's rows: the percentage not idle, where a fresh count has anyone in it
  const active = share && (onlineNow(e) ?? 0) > 0 && Number.isInteger(e.active_percent) ? ` · ${e.active_percent}% active` : '';
  const players = playersText(e) + active;
  return (
    <li className={`wpc-card${selected ? ' sel' : ''}`} data-id={e.id}>
      <button type="button" className="wpc-card-main" aria-current={selected} onClick={onSelect}>
        <span className="wpc-line">
          <span className="wpc-name">{e.name}</span>
          {players && <span className="wpc-players" title={statusText(e)}>{players}</span>}
        </span>
        {e.tagline && <span className="wpc-tagline">{e.tagline}</span>}
        <span className="wpc-meta">
          <span>{kind}</span>
          <Badges e={e} />
        </span>
      </button>
    </li>
  );
}

const Outside = ({ url, children }: { url: string; children: ReactNode }) => (
  <a href={url} target="_blank" rel="noopener noreferrer nofollow">
    {children}
  </a>
);

/** What the game is, in its own words. */
export function About({ e }: { e: Entry }) {
  return (
    <div className="wpc-about">
      {(isAdult(e) || e.gui?.kind) && (
        <p className="wpc-meta">
          <Badges e={e} />
        </p>
      )}
      {e.tagline && <p className="wpc-lead">{e.tagline}</p>}
      {e.description && <p className="wpc-desc">{e.description}</p>}
    </div>
  );
}

export function Facts({ e }: { e: Entry }) {
  const c = connectionOf(e);
  const [activity, setActivity] = useState<Activity | null>(null);
  useEffect(() => {
    let live = true;
    // no statistics is not an error worth showing: the rest of the entry is still right
    void rpc<Activity>('catalog_activity', { p_id: e.id }).then((a) => live && setActivity(a), () => undefined);
    return () => {
      live = false;
    };
  }, [e.id]);
  const web = safeUrl(e.website);
  const discord = safeUrl(e.discord);
  const intel = e.intel ?? {};
  const links = (intel.links ?? []).map((l) => ({ label: l.label, url: safeUrl(l.url) })).filter((l) => l.url);
  const facts: [string, ReactNode][] = [
    ['Players', statusText(e)],
    ...activityFacts(activity),
    ['Connect with', `${c.host}:${c.port}${c.tls ? ' · TLS' : ''}${c.encoding !== 'utf-8' ? ` · ${encodingName(c.encoding)}` : ''}`],
    ['Server', codebaseText(e)],
    ['Game type', c.gameType ? gameTypeName(c.gameType) : ''],
    ['Genre', genreText(e)],
    ['Rating', isAdult(e) ? ADULT : <span key="general" title={GENERAL_NOTE}>General</span>],
    ['Graphical interface', e.gui?.kind ? [e.gui.kind, e.gui.evidence].filter(Boolean).join(': ') : ''],
    ['Protocols', <Enhancements key="enh" e={e} />],
    ['Roleplay', e.roleplay],
    ['Player combat', intel.pvp],
    ['Applications', intel.application],
    ['Cost', intel.cost],
    ['For newcomers', intel.newcomers],
    [
      'Features',
      !!intel.features?.length && (
        <ul key="features" className="wpc-notes">
          {intel.features.map((f, i) => <li key={i}>{f}</li>)}
        </ul>
      ),
    ],
    [
      'Clients & packages',
      !!intel.clients?.length && (
        <ul key="clients" className="wpc-notes">
          {intel.clients.map((k, i) => {
            const url = safeUrl(k.url);
            return (
              <li key={i}>
                {k.kind}
                {url && (
                  <>
                    {': '}
                    <Outside url={url}>{k.kind.toLowerCase() === 'web terminal' ? "Play in browser on the game's site" : url}</Outside>
                  </>
                )}
                {k.licence ? ` · licence: ${k.licence}` : ''}
                {k.note ? ` · ${k.note}` : ''}
              </li>
            );
          })}
        </ul>
      ),
    ],
    ['Website', web && <Outside key="web" url={web}>{web}</Outside>],
    ['Website updated', intel.website_updated],
    ['Discord', discord && <Outside key="discord" url={discord}>{discord}</Outside>],
    [
      'Links',
      !!links.length && (
        <span key="links" className="wpc-links">
          {links.map((l, i) => <Outside key={i} url={l.url}>{l.label}</Outside>)}
        </span>
      ),
    ],
    ['Open since', e.since_year ? String(e.since_year) : ''],
    ['Languages', languageText(e.language)],
    ['Registration', e.registration],
    ['Tags', e.tags.filter((t) => t !== 'pinned').join(', ')],
    ['Connections', endpointText(e.endpoints)],
    ['Recommended packages', (e.packages ?? []).map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(', ')],
  ];
  return (
    <div className="wpc-facts">
      <dl>
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

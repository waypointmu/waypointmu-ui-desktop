import { useEffect, useRef, useState } from 'react';
import { useSessions, useUi } from '@common/state/stores';
import { formatClock } from '@common/lib/humanize';
import type { SessionInfo } from '@common/api/types';
import { displayWorldName } from '@common/lib/worldName';

const LABEL = { connecting: 'Connecting', connected: 'Connected', ended: 'Ended' } as const;

/** What the pill says: a relay's session whose link to us is down is not "Connected", whatever the game side last said. */
export function pillState(s: Pick<SessionInfo, 'state' | 'link'>): { label: string; look: 'connected' | 'connecting' | 'ended' } {
  if (s.state === 'connected' && s.link === 'unreachable') return { label: 'Unreachable', look: 'ended' };
  if (s.state === 'connected' && s.link === 'detached') return { label: 'Detached', look: 'connecting' };
  return { label: LABEL[s.state], look: s.state };
}

/** Whether a host is on a Tailscale network: an address in 100.64.0.0/10 or a MagicDNS (.ts.net) name. */
export function isTailscaleHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (h.endsWith('.ts.net')) return true;
  const m = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127;
}

/** What the inspector lists for a session (exported for the tests). */
export function connectionFacts(s: SessionInfo, relayName?: string, relayHost?: string): [string, string][] {
  const rows: [string, string][] = [
    ['World', displayWorldName(s.name)],
    ['Address', `${s.host}:${s.port}`],
    ['Encryption', s.tls ? 'TLS: yes' : 'TLS: no'],
    ['State', LABEL[s.state]],
  ];
  if (s.via && s.via !== 'direct') {
    rows.push(['Runs on', `the relay ${relayName ?? s.viaName ?? s.via}`]);
    if (relayHost) rows.push(['Reached over', isTailscaleHost(relayHost) ? 'Tailscale' : 'the internet or your network']);
    if (s.link) rows.push(['Link', s.link]);
  } else rows.push(['Runs on', 'this computer']);
  if (s.startedAt) rows.push(['Connected since', formatClock(s.startedAt)]);
  if (s.lastSeq >= s.firstSeq) rows.push(['Lines kept', String(s.lastSeq - s.firstSeq + 1)]);
  if (s.gameTypeName) rows.push(['Game', s.gameTypeName]);
  return rows;
}

/** The connection pill: the state of the world in front, ⇄ when a relay holds it and 🔒 when the link is encrypted; a click opens the
 * inspector with the words (this computer, a relay, Tailscale). No latency: the engine does not report one. */
export function StatusPill() {
  const fg = useSessions((s) => s.fg);
  const sessions = useSessions((s) => s.sessions);
  const consoleOpen = useUi((s) => s.consoleOpen);
  const squatters = useUi((s) => s.squatters);
  const cur = fg && !consoleOpen ? sessions[fg] : undefined;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (!cur) return null;
  const squatter = squatters.find((q) => q.id === cur.via);
  const relay = squatter?.name;
  const onRelay = !!cur.via && cur.via !== 'direct';
  const relayWords = `Runs on the relay ${relay ?? cur.viaName ?? cur.via}${squatter?.host && isTailscaleHost(squatter.host) ? ', over Tailscale' : ''}`;
  return (
    <span className="dh-statuswrap" ref={ref}>
      <button
        type="button"
        className="dh-status"
        data-state={pillState(cur).look}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`${displayWorldName(cur.name)} (${cur.host}:${cur.port})`}
        onClick={() => setOpen((v) => !v)}
      >
        <i className="dh-dot" aria-hidden="true" />
        {pillState(cur).label}
        {onRelay && (
          <span className="dh-sym dh-sym-relay" role="img" aria-label={relayWords} title={relayWords}>
            ⇄
          </span>
        )}
        {cur.tls && (
          <span className="dh-sym" role="img" aria-label="Encrypted (TLS)" title="Encrypted (TLS)">
            🔒
          </span>
        )}
      </button>
      {open && (
        <div className="dh-inspect" role="dialog" aria-label="Connection">
          <dl>
            {connectionFacts(cur, relay, squatter?.host).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </span>
  );
}

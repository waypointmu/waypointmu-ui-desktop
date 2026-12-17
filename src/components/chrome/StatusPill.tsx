import { useEffect, useRef, useState } from 'react';
import { useSessions, useUi } from '@common/state/stores';
import { formatClock } from '@common/lib/humanize';
import type { SessionInfo } from '@common/api/types';

const LABEL = { connecting: 'Connecting', connected: 'Connected', ended: 'Ended' } as const;

/** What the inspector lists for a session (exported for the tests). */
export function connectionFacts(s: SessionInfo, relayName?: string): [string, string][] {
  const rows: [string, string][] = [
    ['World', s.name],
    ['Address', `${s.host}:${s.port}`],
    ['Encryption', s.tls ? 'TLS: yes' : 'TLS: no'],
    ['State', LABEL[s.state]],
  ];
  if (s.via && s.via !== 'direct') {
    rows.push(['Runs on', `the relay ${relayName ?? s.viaName ?? s.via}`]);
    if (s.link) rows.push(['Link', s.link]);
  } else rows.push(['Runs on', 'this computer']);
  if (s.startedAt) rows.push(['Connected since', formatClock(s.startedAt)]);
  if (s.lastSeq >= s.firstSeq) rows.push(['Lines kept', String(s.lastSeq - s.firstSeq + 1)]);
  if (s.gameTypeName) rows.push(['Game', s.gameTypeName]);
  return rows;
}

/** The connection pill: state and TLS of the world in front; a click opens the inspector. No latency: the engine does not report one. */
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
  const relay = squatters.find((q) => q.id === cur.via)?.name;
  return (
    <span className="dh-statuswrap" ref={ref}>
      <button
        type="button"
        className="dh-status"
        data-state={cur.state}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={`${cur.name} (${cur.host}:${cur.port})`}
        onClick={() => setOpen((v) => !v)}
      >
        <i className="dh-dot" aria-hidden="true" />
        {LABEL[cur.state]}
        <span className="dh-status-tls"> · {cur.tls ? 'TLS' : 'plain'}</span>
      </button>
      {open && (
        <div className="dh-inspect" role="dialog" aria-label="Connection">
          <dl>
            {connectionFacts(cur, relay).map(([k, v]) => (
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

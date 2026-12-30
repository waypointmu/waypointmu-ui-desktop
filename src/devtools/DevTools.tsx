// The Developer Tools panel (waypointmu docs/design/17-devtools.md): docked on the right of the
// world's output, or alone in its own window when popped out. Console, Network, Events and Sources
// (the debugger, a client of the debug protocol) work; the other tabs say what is coming. A world
// attached from another engine (`@host/world`) is shown from that engine, over its link.
import { useEffect, useMemo, useRef, useState } from 'react';
import { dtApi, isPoppedWindow } from '@common/devtools/api';
import { DT_TABS, useDevTools, type DtTab } from '@common/devtools/store';
import { ObjectTree, fromJSON } from './ObjectTree';
import { bytes, clock, hexDump, matches, summary } from './format';
import type { Frame, LogEntry, Msg, Result, Snapshot, StackFrame } from '@common/devtools/types';
import { focusPlace, openDevTools, winnav } from '@common/devtools/winnav';
import { useSessions, useUi } from '@common/state/stores';
import { errText } from './errtext';
import { proto, targetOf } from './proto';
import { SourcesPanel, useDebugFeed } from './Sources';
import { debugKey } from './debugStore';
import { debuggerCommand } from './consoleDebug';
import './devtools.css';

export { errText };

/** A failed action, said (a toast) rather than dropped. */
const showFailure =
  (what: string) =>
  (e: unknown): void =>
    useUi.getState().toast('error', `${what}: ${errText(e)}`);

let attachGen = 0;

/** Attaches to the engine's hub and loads its snapshot; a failure is shown in the panel (with
 * Retry), never swallowed: an empty panel must mean "nothing happened", not "not connected". */
export function attachDevTools(): Promise<void> {
  const gen = ++attachGen;
  useDevTools.getState().setError(null);
  const world = useDevTools.getState().world;
  const target = targetOf(world);
  const attach: Promise<Snapshot> = target
    ? proto.call<Snapshot>(target, 'Stream.subscribe', { session: world })
    : dtApi.attach();
  const local = target ? attachLocalRelay(world, gen) : Promise.resolve();
  return attach.then(
    (s) => {
      if (gen === attachGen) useDevTools.getState().load(s);
      return local;
    },
    (e: unknown) => {
      if (gen !== attachGen) return;
      const st = useDevTools.getState();
      if (!target) {
        st.setAttached(false);
        st.setError(`Developer Tools could not attach to the engine: ${errText(e)}`);
        return;
      }
      // the host would not (or could not) be debugged: what this client itself receives of the
      // world is still shown, from this window's own engine
      return local.then(() => {
        if (gen !== attachGen) return;
        const s = useDevTools.getState();
        s.setAttached(true);
        s.setError(`Developer Tools could not reach ${hostName(target)}: ${remoteHelp(errText(e), hostName(target))}`);
      });
    },
  );
}

/** Frames of a relay's world seen by this client carry their own sequence: apart from the host's. */
const RELAY_SEQ = 1e9;

/** Adds the frames this window's engine recorded for a relay world ("seen by this client"), in
 * time order among the host's own. */
function addRelayFrames(world: string, frames: Frame[]): void {
  const mine = frames.filter((f) => f.session === world && f.via).map((f) => ({ ...f, seq: f.seq + RELAY_SEQ }));
  if (!mine.length) return;
  useDevTools.setState((st) => {
    const have = new Set(st.net.map((f) => f.seq));
    const add = mine.filter((f) => !have.has(f.seq));
    if (!add.length) return st;
    const net = [...st.net, ...add].sort((a, b) => a.t - b.t || a.seq - b.seq);
    return { net: net.length > 20000 ? net.slice(net.length - 20000) : net };
  });
}

/** Attaches to this window's own engine for what it sees of a relay's world. */
function attachLocalRelay(world: string, gen: number): Promise<void> {
  return dtApi.attach().then(
    (s) => {
      if (gen === attachGen) addRelayFrames(world, s.net ?? []);
    },
    () => undefined, // the host's own stream (or its error) is what the panel then shows
  );
}

/** What the host's refusal means for the player, and what to type there. */
export function remoteHelp(text: string, host: string): string {
  if (!text.includes('devtools_remote')) return text;
  return (
    `${host} does not allow remote debugging. To see its raw telnet traffic here, type /set devtools_remote=admin ` +
    `on ${host} (or devtools_remote=operator to let operators too; off, the default, allows nobody), and pair ` +
    `this client with it as admin or operator, then Retry. Meanwhile the Network panel shows what this client ` +
    `itself receives of the world: lines, GMCP and MSDP, not the raw telnet bytes.`
  );
}

/** A squatter's name as the window shows it. */
export function hostName(target: string): string {
  return useUi.getState().squatters.find((q) => q.id === target)?.name ?? target;
}

/** The Console's evaluation, on the engine the world lives on. */
function evalOn(lang: string, world: string, code: string): Promise<Result> {
  const target = targetOf(world);
  return target
    ? proto.call<Result>(target, 'Runtime.evaluate', { lang, session: world, code })
    : dtApi.eval(lang, world, code);
}

/** Clears a panel's ring on the engine the panel looks at. */
function clearPanel(panel: string): void {
  const target = targetOf(useDevTools.getState().world);
  if (target) {
    void proto.call(target, 'Stream.clear', { panel }).catch(showFailure('Clear'));
    return;
  }
  void dtApi.clear(panel);
}

/** Saves a capture of this window's own traffic (a host's captures are made on the host). */
async function exportCapture(world: string): Promise<void> {
  if (targetOf(world)) {
    useUi.getState().toast('info', `Export a capture of a host's world on ${hostName(targetOf(world))} (/devtools there).`);
    return;
  }
  await dtApi.export(world).catch(showFailure('Export'));
}

function setRecordingOn(on: boolean): void {
  const target = targetOf(useDevTools.getState().world);
  if (target) {
    void proto.call(target, 'Stream.setRecording', { on }).catch(showFailure('Record always'));
    return;
  }
  void dtApi.setRecording(on);
}

/** Evaluates code in the Console. The result is shown from the call's own answer (the hub's
 * Console entry for it is not shown twice), and a call that fails is shown as an error. */
export async function evaluate(lang: string, world: string, code: string): Promise<void> {
  const st = useDevTools.getState();
  try {
    const r = await evalOn(lang, world, code);
    if (!r) throw new Error('the engine sent no result');
    st.addResult({
      ...r,
      lang: r.lang || lang,
      session: r.session ?? world,
      code: r.code || code,
      micros: r.micros ?? 0,
    });
  } catch (e) {
    st.addResult({
      lang,
      session: world,
      code,
      micros: 0,
      error: { message: `the evaluation did not reach the engine: ${errText(e)}` },
    });
  }
}

/** Keeps the panel fed while it is shown: the hub's batches (subscribed first, so nothing sent
 * between the attach and the subscription is lost), then a snapshot. */
export function useDevToolsFeed(active: boolean): void {
  const world = useDevTools((s) => s.world);
  const target = targetOf(world);
  // a host's streams are per world (Stream.subscribe{session}); this window's hub has them all
  const key = target ? world : '';
  useEffect(() => {
    if (!active) return;
    let off: () => void;
    if (target) {
      useDevTools.getState().reset();
      const offRemote = proto.onEvent((t, method, params) => {
        if (t === target && method === 'Stream.msg') useDevTools.getState().take([params as Msg]);
      });
      // and what this window's own engine sees of the world (the relay's lines, GMCP, MSDP)
      const offLocal = dtApi.onMessages((b) => {
        const fs = b.flatMap((m) => (m.net ? [m.net] : []));
        if (fs.length) addRelayFrames(world, fs);
      });
      off = () => {
        offRemote();
        offLocal();
      };
    } else {
      off = dtApi.onMessages((b) => useDevTools.getState().take(b));
    }
    void attachDevTools();
    if (!target) {
      void dtApi
        .worlds()
        .then((ws) => {
          const st = useDevTools.getState();
          // this window's own engine is the default: a world attached from a relay ("@<squatter>/<id>", which
          // the local engine lists too) is looked at on its host only when the person picks it
          const own = ws.find((n) => !targetOf(n));
          if (!st.world && own) st.setWorld(own);
        })
        .catch(() => undefined); // the attach above reports an engine that is not there
    }
    return () => {
      attachGen++; // a snapshot still on its way is not for this panel any more
      off();
      useDevTools.getState().setAttached(false);
      if (target) {
        useDevTools.getState().reset();
        void proto.call(target, 'Stream.unsubscribe').catch(() => undefined);
      }
      void dtApi.detach();
    };
  }, [active, target, key]);
}

/** The foreground world when it is attached from another engine and DevTools looks elsewhere. */
function useRemoteWorld(): { id: string; name: string; host: string } | null {
  const fg = useSessions((s) => (s.fg ? s.sessions[s.fg] : undefined));
  const squatters = useUi((s) => s.squatters);
  const world = useDevTools((s) => s.world);
  if (!fg || !fg.via || fg.via === 'direct' || world === fg.id) return null;
  const q = squatters.find((x) => x.id === fg.via);
  return { id: fg.id, name: fg.name || fg.id, host: q ? q.name : fg.via };
}

/** What the panel cannot show, said in the panel: the attach failed, the world in front is
 * another engine's and not picked, or the picked world is a host's (shown over the link). */
function Notices({ tab }: { tab: DtTab }) {
  const { error, attached, world } = useDevTools();
  const remote = useRemoteWorld();
  const target = targetOf(world);
  return (
    <>
      {error && (
        <div className="dt-notice dt-notice-error" role="alert">
          <span>{error}</span>
          <button onClick={() => void attachDevTools()}>Retry</button>
        </div>
      )}
      {remote && (
        <div className="dt-notice" role="note">
          <b>{remote.name}</b> is attached from <b>{remote.host}</b>: its connection and its scripts run on
          that engine, so they are not shown here.{' '}
          <button onClick={() => useDevTools.getState().setWorld(remote.id)}>Show it from {remote.host}</button>
          {tab === 'console' ? ` (the Console then evaluates on ${remote.host}).` : ''}
        </div>
      )}
      {target && !error && (
        <div className="dt-notice dt-dim" role="status">
          Showing <b>{worldLabel(world)}</b> from <b>{hostName(target)}</b>, over its link.
        </div>
      )}
      {!error && !attached && <div className="dt-notice dt-dim">Attaching to the engine…</div>}
    </>
  );
}

/** An empty list, said: what would appear and when. */
function Empty({ children }: { children: React.ReactNode }) {
  return <div className="dt-empty dt-dim">{children}</div>;
}

const stackText = (f: StackFrame): string => {
  let s = f.file ?? '';
  if (f.line) s += `:${f.line}`;
  return f.func ? `${f.func} (${s})` : s;
};

function Stack({ stack }: { stack?: StackFrame[] }) {
  if (!stack?.length) return null;
  return (
    <div className="dt-stack">
      {stack.map((f, i) => (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- pointer shortcut; the keyboard route is the owning listbox, tree or palette (aria-activedescendant or roving focus)
        <div
          key={i}
          className="dt-stack-line"
          title="Copy the location"
          onClick={() =>
            void navigator.clipboard?.writeText(`${f.file ?? ''}:${f.line ?? ''}`).catch(() => undefined)
          }
        >
          at {stackText(f)}
        </div>
      ))}
    </div>
  );
}

function ConsoleEntry({ l }: { l: LogEntry }) {
  const r = l.result;
  if (r) {
    return (
      <div className="dt-entry dt-eval">
        <div className="dt-code">
          <span className="dt-lang">{r.lang}</span>› {r.code}
          <span className="dt-time">{(r.micros / 1000).toFixed(1)} ms</span>
        </div>
        {r.error ? (
          <div className="dt-err">
            ✖ {r.error.message}
            <Stack stack={r.error.stack} />
          </div>
        ) : r.values?.length ? (
          r.values.map((v, i) => <ObjectTree key={i} value={v} />)
        ) : (
          <div className="dt-dim">(no value)</div>
        )}
      </div>
    );
  }
  return (
    <div className={`dt-entry dt-level-${l.level}`}>
      <span className="dt-time">{clock(l.t)}</span>{' '}
      <span className="dt-src">
        {l.source}
        {l.owner && l.owner !== 'console' ? ' ' + l.owner : ''}
      </span>{' '}
      {l.text}
      <Stack stack={l.stack} />
    </div>
  );
}

function ConsolePanel() {
  const { logs, lang, langs, world, filters, setLang, setFilter } = useDevTools();
  const [code, setCode] = useState('');
  const [hist, setHist] = useState<string[]>([]);
  const [hpos, setHpos] = useState(-1);
  const end = useRef<HTMLDivElement>(null);
  const f = (filters.console ?? '').toLowerCase();
  const shown = f
    ? logs.filter((l) => `${l.level} ${l.source} ${l.owner} ${l.text}`.toLowerCase().includes(f))
    : logs;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [shown.length]);
  const run = (): void => {
    const c = code.trim();
    if (!c) return;
    setHist([...hist.filter((h) => h !== c), c].slice(-100));
    setHpos(-1);
    setCode('');
    // a line starting with / is TinyFugue's (so /quit, /winnav and /devtools always work): Lua
    // and JavaScript never start a line with /
    // the debugger's commands are the Console's own; any other line is evaluated
    if (debuggerCommand(c, world)) return;
    void evaluate(c.startsWith('/') ? 'tf' : lang, world, c);
  };
  return (
    <div className="dt-body dt-console">
      <div className="dt-toolbar">
        <div className="dt-seg" role="radiogroup" aria-label="Language">
          {langs.map((l) => (
            <button
              key={l}
              role="radio"
              aria-checked={l === lang}
              className={l === lang ? 'on' : ''}
              onClick={() => setLang(l)}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </div>
        <WorldPicker />
        <input
          className="dt-filter"
          placeholder="Filter"
          value={filters.console ?? ''}
          onChange={(e) => setFilter('console', e.target.value)}
        />
        <button title="Clear the console" onClick={() => clearPanel('console')}>
          Clear
        </button>
      </div>
      <div className="dt-scroll">
        {!shown.length && (
          <Empty>
            {logs.length
              ? 'Nothing matches the filter.'
              : 'Nothing logged yet: script errors, warnings and messages appear here. Evaluate TF, Lua or JavaScript below (a line starting with / is TF; /devtools break, cont, step... drive the debugger).'}
          </Empty>
        )}
        {shown.map((l) => (
          <ConsoleEntry key={l.seq} l={l} />
        ))}
        <div ref={end} />
      </div>
      <div className="dt-prompt">
        <span className="dt-prompt-tag">
          {lang}@{world ? worldLabel(world) : '-'}›
        </span>
        <textarea
          className="dt-console-input"
          rows={1}
          value={code}
          spellCheck={false}
          placeholder={`Evaluate ${lang.toUpperCase()} in ${world ? worldLabel(world) : 'no world'}`}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              run();
            } else if (e.key === 'ArrowUp' && !code.includes('\n') && hist.length) {
              e.preventDefault();
              const p = hpos < 0 ? hist.length - 1 : Math.max(0, hpos - 1);
              setHpos(p);
              setCode(hist[p]);
            } else if (e.key === 'ArrowDown' && hpos >= 0) {
              e.preventDefault();
              const p = hpos + 1;
              setHpos(p >= hist.length ? -1 : p);
              setCode(p >= hist.length ? '' : hist[p]);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              focusPlace('world');
            }
          }}
        />
      </div>
    </div>
  );
}

/** A world as the picker names it: a host's world by its name and host. */
export function worldLabel(id: string): string {
  const t = targetOf(id);
  if (!t) return id;
  const s = useSessions.getState().sessions[id];
  return `${s?.name || id.slice(id.indexOf('/') + 1)} @ ${hostName(t)}`;
}

/** The worlds attached from other engines: picking one shows it from that engine. */
function useHostWorlds(): string[] {
  const order = useSessions((s) => s.order);
  const sessions = useSessions((s) => s.sessions);
  return order.filter((id) => targetOf(id) && sessions[id]?.via && sessions[id].via !== 'direct');
}

function WorldPicker({ all }: { all?: boolean }) {
  const { world, sessions, setWorld } = useDevTools();
  const [worlds, setWorlds] = useState<string[]>([]);
  const hosts = useHostWorlds();
  useEffect(() => {
    void dtApi.worlds().then(setWorlds);
  }, [sessions.length]);
  const target = targetOf(world);
  // a host world's stream names only that world: the local list is this window's own worlds
  const local = Array.from(
    new Set([...worlds, ...(target ? [] : sessions.map((s) => s.name)), ...(world && !target ? [world] : [])]),
  )
    .filter((n) => !targetOf(n))
    .sort();
  const remote = Array.from(new Set([...hosts, ...(target ? [world] : [])]));
  return (
    <select className="dt-world" value={world} onChange={(e) => setWorld(e.target.value)} aria-label="World">
      {all && <option value="">{target ? 'This window’s worlds' : 'All worlds'}</option>}
      {!all && !local.length && !remote.length && <option value="">No world</option>}
      {local.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
      {remote.length > 0 && (
        <optgroup label="Attached from other engines">
          {remote.map((n) => (
            <option key={n} value={n}>
              {worldLabel(n)}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

function NetworkPanel() {
  const { net, world, filters, paused, held, recording, dropped, sessions, setFilter, setPaused } =
    useDevTools();
  const [sel, setSel] = useState<number | null>(null);
  const [follow, setFollow] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(
    () => net.filter((f) => (!world || f.session === world) && matches(f, filters.net ?? '')),
    [net, world, filters.net],
  );
  useEffect(() => {
    if (follow && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [shown.length, follow]);
  const frame: Frame | undefined = shown.find((f) => f.seq === sel);
  const opts = sessions.find((s) => s.name === world)?.options ?? [];
  return (
    <div className="dt-body dt-net">
      <div className="dt-toolbar">
        <button
          className={paused ? 'on' : ''}
          title="Pause following new traffic (it is still recorded)"
          onClick={() => setPaused(!paused)}
        >
          {paused ? `Resume (${held.length})` : 'Pause'}
        </button>
        <button onClick={() => clearPanel('net')}>Clear</button>
        <button
          title="Save the traffic as a capture a test can replay"
          onClick={() => void exportCapture(world)}
        >
          Export…
        </button>
        <label
          className="dt-check"
          title="Keep recording while the tools are closed (from the first negotiation)"
        >
          <input
            type="checkbox"
            checked={recording}
            onChange={(e) => setRecordingOn(e.target.checked)}
          />{' '}
          Record always
        </label>
        <WorldPicker all />
        <input
          className="dt-filter"
          placeholder="Filter: gmcp, out, neg, -text"
          value={filters.net ?? ''}
          onChange={(e) => setFilter('net', e.target.value)}
        />
      </div>
      {opts.length > 0 && (
        <div className="dt-opts">
          Options:{' '}
          {opts.map((o) => (
            <span key={o.opt} className="dt-opt">
              {o.optName}
              <small>{o.us && o.them ? 'both' : o.us ? 'us' : 'them'}</small>
            </span>
          ))}
        </div>
      )}
      <div
        className="dt-scroll dt-frames"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollTop + el.clientHeight >= el.scrollHeight - 4);
        }}
      >
        {dropped > 0 && <div className="dt-dim">{dropped} older entries dropped</div>}
        {!shown.length && (
          <Empty>
            {net.length
              ? 'No traffic of this world matches.'
              : recording
                ? 'No traffic yet: frames appear as the game and this client send them.'
                : 'No traffic yet. Traffic is recorded while DevTools is open (tick Record always to record while it is closed too); a world connected before shows from its next frame.'}
          </Empty>
        )}
        {shown.map((f) => (
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- pointer shortcut; the keyboard route is the owning listbox, tree or palette (aria-activedescendant or roving focus)
          <div
            key={f.seq}
            className={`dt-frame dt-${f.dir} dt-k-${f.kind}${f.seq === sel ? ' sel' : ''}`}
            onClick={() => setSel(f.seq === sel ? null : f.seq)}
          >
            <span className="dt-time">{clock(f.t)}</span>
            <span className="dt-arrow">{f.dir === 'in' ? '←' : '→'}</span>
            {f.via && (
              <span className="dt-dim" title="Seen by this client: what the relay delivered here, not the raw telnet bytes">
                via {f.via}
              </span>
            )}
            <span className="dt-sum">{summary(f)}</span>
            {!!f.wire && <span className="dt-wire">{f.wire} B wire</span>}
          </div>
        ))}
      </div>
      {frame && (
        <div className="dt-detail">
          <div className="dt-detail-head">
            {frame.via ? `Seen by this client via ${frame.via} (not the raw telnet bytes)` : frame.dir === 'in' ? 'From the game' : 'To the game'} · {frame.kind}
            {frame.optName ? ` · ${frame.optName}` : ''}
            {frame.proto ? ` · ${frame.proto}` : ''}
            <button onClick={() => setSel(null)}>×</button>
          </div>
          {frame.value !== undefined && frame.value !== null && (
            <ObjectTree value={fromJSON(frame.value)} label={frame.name || 'value'} open />
          )}
          {frame.raw && <pre className="dt-hex">{hexDump(bytes(frame.raw)).join('\n')}</pre>}
        </div>
      )}
    </div>
  );
}

function EventsPanel() {
  const { events, world, filters, paused, held, setFilter, setPaused } = useDevTools();
  const end = useRef<HTMLDivElement>(null);
  const f = (filters.events ?? '').toLowerCase();
  const shown = events.filter(
    (e) =>
      (!world || !e.session || e.session === world) &&
      (!f ||
        `${e.source} ${e.name} ${(e.args ?? []).map((a) => a.text).join(' ')}`.toLowerCase().includes(f)),
  );
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [shown.length]);
  return (
    <div className="dt-body dt-events">
      <div className="dt-toolbar">
        <button className={paused ? 'on' : ''} onClick={() => setPaused(!paused)}>
          {paused ? `Resume (${held.length})` : 'Pause'}
        </button>
        <button onClick={() => clearPanel('events')}>Clear</button>
        <WorldPicker all />
        <input
          className="dt-filter"
          placeholder="Filter"
          value={filters.events ?? ''}
          onChange={(e) => setFilter('events', e.target.value)}
        />
      </div>
      <div className="dt-scroll">
        {!shown.length && (
          <Empty>
            {events.length
              ? 'No event of this world matches.'
              : 'No events yet: hooks, GMCP messages, connections and script events appear as they are raised.'}
          </Empty>
        )}
        {shown.map((e) => (
          <div key={e.seq} className="dt-event">
            <span className="dt-time">{clock(e.t)}</span> <span className="dt-src">{e.source}</span>{' '}
            <b>{e.name}</b>
            {(e.args ?? []).map((a, i) => (
              <ObjectTree key={i} value={a} label={String(i + 1)} />
            ))}
          </div>
        ))}
        <div ref={end} />
      </div>
    </div>
  );
}

const COMING: Partial<Record<DtTab, [string, string]>> = {
  elements: [
    'The window tree, like a page’s elements.',
    'Coming: every window manager, screen, window and element of a world as a tree, with its live properties and bindings and the package or script that owns it. Hovering a node outlines it in the window.',
  ],
  storage: [
    'What packages keep.',
    'Coming: each package’s key/value store, localStorage and database tables, to read, edit and delete.',
  ],
  perf: [
    'Where the time goes.',
    'Coming: time per trigger and per script call, calls stopped for running too long, screen updates held back, and the memory each world’s Lua and JavaScript use.',
  ],
};

export function DevToolsPanel() {
  const { tab, setTab, focus, focusMode, hints, popped, menu, arrange } = useDevTools();
  const inWindow = isPoppedWindow();
  useDevToolsFeed(true);
  useDebugFeed(true);
  const focused = inWindow || focus === 'devtools';
  const st = useDevTools.getState;
  // window mode (^X w): arrows size the panel, Enter keeps, Esc restores; every other key is swallowed
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (arrange === null) {
      if (debugKey(e)) e.stopPropagation(); // F8, F10, F11, Shift-F11 while paused
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const s = st();
    if (e.key === 'ArrowLeft' || e.key === 'h') s.setWidth(s.width + 20);
    else if (e.key === 'ArrowRight') s.setWidth(s.width - 20);
    else if (/^[1-9]$/.test(e.key)) s.setWidth((window.innerWidth * Number(e.key)) / 10);
    else if (e.key === '=') s.setWidth(480);
    else if (e.key === 'Enter') s.setArrange(null);
    else if (e.key === 'Escape') {
      s.setWidth(arrange);
      s.setArrange(null);
    }
  };
  const menuItems: [string, () => void][] = [
    ...DT_TABS.map((t): [string, () => void] => [t.label, () => setTab(t.id)]),
    ['Clear', () => clearPanel(tab === 'net' ? 'net' : tab === 'events' ? 'events' : 'console')],
    ['Pause / Resume', () => st().setPaused(!st().paused)],
    ['Export capture…', () => void exportCapture(st().world)],
    ['Arrange (window mode)', () => winnav('mode')],
    [
      'Pop out',
      () =>
        void dtApi
          .popOut()
          .then(() => st().setPopped(true))
          .catch(showFailure("Pop out")),
    ],
    ['Back to the world', () => winnav('world')],
    ['Close', () => openDevTools(false)],
  ];
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- key handling for a composite widget (dialog, region, toolbar, splitter); focus stays on its children and this only implements the pattern keys
    <section
      className={`dt-panel${focused ? ' dt-focused' : ''}${focused && focusMode ? ' dt-glow' : ''}${arrange !== null ? ' dt-arrange' : ''}`}
      aria-label="Developer Tools"
      tabIndex={-1}
      onKeyDownCapture={onKeyDown}
      onMouseDown={() => !inWindow && focus !== 'devtools' && useDevTools.getState().setFocus('devtools')}
    >
      {hints && !inWindow && <span className="dt-badge">2</span>}
      {arrange !== null && (
        <div className="dt-arrange-bar">
          -- WINDOW -- ←→ size · 1–9 preset · = reset · Enter keep · Esc cancel
        </div>
      )}
      {menu && (
        <div className="dt-menu" role="menu">
          {menuItems.map(([label, run]) => (
            <button
              key={label}
              role="menuitem"
              onClick={() => {
                st().setMenu(false);
                run();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <header className="dt-head">
        <span className="dt-title">{focused ? '▶ ' : ''}DevTools</span>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role -- a list or listitem that the owning widget (a tree or listbox) makes interactive with the matching role and keyboard handling */}
        <nav className="dt-tabs" role="tablist">
          {DT_TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.id === tab}
              className={t.id === tab ? 'on' : ''}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <span className="dt-actions">
          {inWindow ? (
            <button title="Dock in the main window" onClick={() => void dtApi.dock()}>
              ⇤ Dock
            </button>
          ) : (
            !popped && (
              <button
                title="Pop out into its own window"
                onClick={() =>
                  void dtApi
                    .popOut()
                    .then(() => useDevTools.getState().setPopped(true))
                    .catch(showFailure("Pop out"))
                }
              >
                ⧉
              </button>
            )
          )}
          {!inWindow && (
            <button title="Close (Ctrl-X 0)" onClick={() => openDevTools(false)}>
              ×
            </button>
          )}
        </span>
      </header>
      {(tab === 'console' || tab === 'net' || tab === 'events') && <Notices tab={tab} />}
      {tab === 'console' && <ConsolePanel />}
      {tab === 'net' && <NetworkPanel />}
      {tab === 'events' && <EventsPanel />}
      {tab === 'sources' && <SourcesPanel />}
      {COMING[tab] && (
        <div className="dt-body dt-coming">
          <h3>{COMING[tab]![0]}</h3>
          <p>{COMING[tab]![1]}</p>
        </div>
      )}
      <footer className="dt-foot">
        {focused
          ? 'Esc Esc world · ^X m menu · ^X w arrange · ^X -/+ size · /cmd is TF'
          : '^X n focus here · ^X 0 close (when focused) · /help devtools'}
      </footer>
    </section>
  );
}

/** The docked panel with its resize handle, on the right of the world's output. */
export function DevToolsDock() {
  const { open, popped, width, setWidth } = useDevTools();
  if (!open || popped) return null;
  const drag = (e: React.PointerEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: PointerEvent): void => setWidth(startW + (startX - ev.clientX));
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div className="dt-dock" style={{ width }}>
      <div
        className="dt-resize"
        onPointerDown={drag}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the Developer Tools"
      />
      <DevToolsPanel />
    </div>
  );
}

// DevTools' Sources panel: the debugger (waypointmu docs/design/24-execution-contexts.md, section
// 5). On the left the execution contexts (with "Stop this script"), the selected context's scripts
// and the breakpoints; on the right the source with its breakpoint gutter, the paused view (stack,
// scopes, watches, steps) and the trace. TfScript and Lua pause where they can be suspended;
// elsewhere, and in JavaScript, a "would pause" is logged instead (section 3.4), shown as a grey
// marker.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ObjectTree } from './ObjectTree';
import { useDevTools } from '@common/devtools/store';
import { proto, targetOf, TRACE_KINDS, type Breakpoint, type ContextInfo, type Location } from './proto';
import {
  bpAt,
  enableBreakpoint,
  locKey,
  openScript,
  refresh,
  removeBreakpoint,
  scriptLabel,
  selectContext,
  selectFrame,
  setBreakpoint,
  setWatchExprs,
  startTrace,
  step,
  stopScript,
  stopTrace,
  switchTarget,
  takeEvent,
  toggleBreakpoint,
  traceRows,
  useDebug,
} from './debugStore';

let everOn = false;

/** Keeps the debugger fed while DevTools is shown, once Sources has been opened: the protocol's
 * events, and the contexts of the engine the panel's world lives on. */
export function useDebugFeed(shown: boolean): void {
  const tab = useDevTools((s) => s.tab);
  const world = useDevTools((s) => s.world);
  if (tab === 'sources') everOn = true;
  const on = shown && everOn;
  const target = targetOf(world);
  useEffect(() => {
    if (!on) return;
    return proto.onEvent(takeEvent);
  }, [on]);
  useEffect(() => {
    if (on) void switchTarget(target);
  }, [on, target]);
}

const stateLabel: Record<string, string> = {
  idle: 'idle',
  running: 'running',
  paused: 'paused',
  stopped: 'stopped',
};

function ContextList() {
  const { contexts, ctx } = useDebug();
  if (!contexts.length) return <div className="dt-dim dt-src-empty">No script contexts yet.</div>;
  return (
    <ul className="dt-ctx-list" aria-label="Contexts">
      {contexts.map((c: ContextInfo) => (
        <li key={c.id} className={`dt-ctx${c.id === ctx ? ' sel' : ''} dt-ctx-${c.state}`}>
          <button className="dt-ctx-name" onClick={() => void selectContext(c.id)} title={c.id}>
            <span className="dt-ctx-kind">{c.kind}</span> {c.name}
            {c.langs.length > 0 && <small> {c.langs.join(' ')}</small>}
          </button>
          <span className={`dt-ctx-state dt-state-${c.state}`}>{stateLabel[c.state] ?? c.state}</span>
          <button
            className="dt-ctx-stop"
            title="Stop this script: interrupt what runs in this context now"
            aria-label={`Stop this script in ${c.name}`}
            onClick={() => void stopScript(c.id)}
          >
            ■
          </button>
        </li>
      ))}
    </ul>
  );
}

function ScriptList() {
  const { scripts, script, ctx } = useDebug();
  if (!ctx) return null;
  if (!scripts.length) return <div className="dt-dim dt-src-empty">No scripts in this context.</div>;
  return (
    <ul className="dt-script-list" aria-label="Scripts">
      {scripts.map((s) => (
        <li key={s.id}>
          <button
            className={s.id === script ? 'sel' : ''}
            onClick={() => void openScript(s.id)}
            title={s.path ?? s.id}
          >
            <span className="dt-lang">{s.lang}</span> {s.name}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A breakpoint's place in words. */
export function bpWhere(b: Breakpoint): string {
  if (b.location) {
    const s = scriptLabel(b.location.script);
    return b.location.row !== undefined ? `${s} row ${b.location.row + 1}` : `${s}:${b.location.line}`;
  }
  if (b.function) return `${b.function.lang} function ${b.function.name}`;
  if (b.tfMacro) return `macro ${b.tfMacro.name}`;
  if (b.tfCommand) return `command /${b.tfCommand.name}`;
  return b.id;
}

function BreakpointList() {
  const { bps } = useDebug();
  return (
    <div role="group" className="dt-bp-list" aria-label="Breakpoints">
      <div className="dt-src-head">
        Breakpoints
        {bps.length > 0 && (
          <button title="Remove every breakpoint" onClick={() => void removeBreakpoint('*')}>
            Remove all
          </button>
        )}
      </div>
      {!bps.length && <div className="dt-dim dt-src-empty">Click a line number to add one.</div>}
      {bps.map((b) => (
        <div key={b.id} className="dt-bp-item">
          <input
            type="checkbox"
            checked={b.enabled}
            aria-label={`Enable ${bpWhere(b)}`}
            onChange={(e) => void enableBreakpoint(b, e.target.checked)}
          />
          <button
            className="dt-bp-where"
            onClick={() => b.location && void openScript(b.location.script)}
            title={b.ctx ? `in ${b.ctx}` : 'in every context'}
          >
            {b.logMessage ? '◆ ' : b.condition ? '◐ ' : '● '}
            {bpWhere(b)}
          </button>
          {b.condition && <small className="dt-dim"> if {b.condition}</small>}
          {b.logMessage && <small className="dt-dim"> log {b.logMessage}</small>}
          <button
            className="dt-bp-x"
            aria-label={`Remove ${bpWhere(b)}`}
            onClick={() => void removeBreakpoint(b.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

type Edit = { loc: Location; kind: 'condition' | 'log'; text: string };

function SourceView() {
  const { source, sourceError, script, paused, ctx, frame, would, bps } = useDebug();
  const [edit, setEdit] = useState<Edit | null>(null);
  const hit = useRef<HTMLDivElement>(null);
  const rows = source?.rows;
  const lines = useMemo(
    () => rows ?? (source?.text ?? '').replace(/\n$/, '').split('\n'),
    [rows, source?.text],
  );
  const p = paused[ctx];
  const f = p?.frames[frame];
  const synthetic = !!source?.synthetic;
  const pausedAt = (i: number): boolean =>
    !!f && f.script === script && (synthetic ? f.stmt === lines[i] : rows ? f.row === i : f.line === i + 1);
  useEffect(() => {
    hit.current?.scrollIntoView?.({ block: 'center' });
  }, [f?.line, f?.row, script, source]);
  if (!script) return <div className="dt-dim dt-src-empty">Pick a script on the left.</div>;
  if (!source) return <div className="dt-dim dt-src-empty">{sourceError ?? 'Loading…'}</div>;
  void bps; // the gutter follows the breakpoints
  const locOf = (i: number): Location => (rows ? { script, row: i } : { script, line: i + 1 });
  const editAt = (i: number, kind: Edit['kind']): void => {
    const loc = locOf(i);
    const b = bpAt(loc.script, loc.line, loc.row);
    setEdit({ loc, kind, text: (kind === 'log' ? b?.logMessage : b?.condition) ?? '' });
  };
  return (
    <div className="dt-code-view" role="list" aria-label={`Source of ${scriptLabel(script)}`}>
      {lines.map((text, i) => {
        const loc = locOf(i);
        const b = bpAt(loc.script, loc.line, loc.row);
        const w = would[locKey(script, loc.line, loc.row)];
        const here = pausedAt(i);
        return (
          <div key={i} role="listitem">
            <div className={`dt-code-line${here ? ' dt-paused-line' : ''}`} ref={here ? hit : undefined}>
              <button
                className={`dt-gutter${b ? (b.enabled ? ' dt-bp' : ' dt-bp dt-bp-off') : ''}${b?.logMessage ? ' dt-bp-log' : b?.condition ? ' dt-bp-cond' : ''}`}
                title={
                  b
                    ? `${b.logMessage ? 'Logpoint' : 'Breakpoint'}: click removes it; Alt-click or right-click edits it`
                    : 'Click: breakpoint. Alt-click or right-click: a conditional breakpoint or a logpoint'
                }
                aria-label={`${rows ? 'Row' : 'Line'} ${i + 1}${b ? ', breakpoint' : ''}`}
                disabled={synthetic}
                onClick={(e) => {
                  if (e.altKey) editAt(i, b?.logMessage ? 'log' : 'condition');
                  else void toggleBreakpoint(loc);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  editAt(i, b?.logMessage ? 'log' : 'condition');
                }}
              >
                {i + 1}
              </button>
              {w && (
                <button
                  className="dt-would"
                  title={`Would pause here${w.why ? ` (${w.why})` : ''}: click for what it saw`}
                  aria-label="Would pause here"
                  onClick={() => useDebug.setState({ wouldSel: w })}
                >
                  ⏸
                </button>
              )}
              <code className="dt-code-text">{text || ' '}</code>
            </div>
            {edit &&
              locKey(edit.loc.script, edit.loc.line, edit.loc.row) === locKey(script, loc.line, loc.row) && (
                <form
                  className="dt-bp-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = edit.text.trim();
                    void setBreakpoint({
                      id: b?.id,
                      location: edit.loc,
                      ...(edit.kind === 'log' ? { logMessage: t } : { condition: t }),
                    });
                    setEdit(null);
                  }}
                >
                  <select
                    value={edit.kind}
                    aria-label="Kind"
                    onChange={(e) => setEdit({ ...edit, kind: e.target.value as Edit['kind'] })}
                  >
                    <option value="condition">Breakpoint if</option>
                    <option value="log">Logpoint</option>
                  </select>
                  <input
                    // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog opens with focus on its safe or primary control on purpose; the dialog restores focus when it closes
                    autoFocus
                    value={edit.text}
                    placeholder={
                      edit.kind === 'log'
                        ? 'message: hp={hp} (Lua, JS) or %1 %{x} (TF)'
                        : 'condition, in the script’s language'
                    }
                    onChange={(e) => setEdit({ ...edit, text: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setEdit(null);
                      }
                    }}
                  />
                  <button type="submit">Set</button>
                  <button type="button" onClick={() => setEdit(null)}>
                    Cancel
                  </button>
                </form>
              )}
          </div>
        );
      })}
    </div>
  );
}

function Watches() {
  const { watchExprs, watches } = useDebug();
  const [expr, setExpr] = useState('');
  return (
    <div className="dt-watches">
      <div className="dt-src-head">Watches</div>
      {watchExprs.map((x) => {
        const w = watches.find((v) => v.expr === x);
        return (
          <div key={x} className="dt-watch">
            {w?.value ? (
              <ObjectTree value={w.value} label={x} />
            ) : (
              <div className="dt-tree-row">
                <span className="dt-key">{x}: </span>
                <span className={w?.error ? 'dt-err' : 'dt-dim'}>
                  {w?.error ? w.error.message : '(not paused)'}
                </span>
              </div>
            )}
            <button
              className="dt-bp-x"
              aria-label={`Remove the watch ${x}`}
              onClick={() => setWatchExprs(watchExprs.filter((e) => e !== x))}
            >
              ×
            </button>
          </div>
        );
      })}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const x = expr.trim();
          if (x && !watchExprs.includes(x)) setWatchExprs([...watchExprs, x]);
          setExpr('');
        }}
      >
        <input
          className="dt-filter"
          placeholder="Add a watch expression"
          value={expr}
          onChange={(e) => setExpr(e.target.value)}
        />
      </form>
    </div>
  );
}

function PausedView() {
  const { paused, ctx, frame, scopes, wouldSel } = useDebug();
  const p = paused[ctx];
  if (!p && wouldSel) {
    const f = wouldSel.frame;
    return (
      <div className="dt-paused">
        <div className="dt-src-head">
          Would pause at {f.script ? scriptLabel(f.script) : 'a typed line'}
          {f.row !== undefined ? ` row ${f.row + 1}` : f.line ? `:${f.line}` : ''}
          <button aria-label="Close" onClick={() => useDebug.setState({ wouldSel: null })}>
            ×
          </button>
        </div>
        <div className="dt-dim">
          {wouldSel.why ? `It could not pause: ${wouldSel.why}.` : 'It could not pause here.'}
          {wouldSel.text ? ` ${wouldSel.text}` : ''}
        </div>
        {f.stmt && <code className="dt-stmt">{f.stmt}</code>}
        {(wouldSel.scopes ?? []).map((s) => (
          <ObjectTree key={s.kind} value={s.value} label={s.kind} open />
        ))}
      </div>
    );
  }
  if (!p) return null;
  return (
    <div className="dt-paused">
      <div className="dt-src-head">
        Paused ({p.reason}) in {p.ctx}
      </div>
      <div role="group" className="dt-stack" aria-label="Call stack">
        {p.frames.map((fr) => (
          <button
            key={fr.index}
            className={`dt-frame-row${fr.index === frame ? ' sel' : ''}`}
            onClick={() => selectFrame(fr.index)}
          >
            {fr.name || (fr.script ? '(anonymous)' : '(typed command)')}{' '}
            <small>
              {fr.script ? scriptLabel(fr.script) : ''}
              {fr.row !== undefined ? ` row ${fr.row + 1}` : fr.line ? `:${fr.line}` : ''}
            </small>
          </button>
        ))}
      </div>
      {p.frames[frame] && !p.frames[frame].script && p.frames[frame].stmt && (
        <code className="dt-stmt">{p.frames[frame].stmt}</code>
      )}
      <div role="group" className="dt-scopes" aria-label="Scopes">
        {scopes.map((s) => (
          <ObjectTree
            key={s.kind}
            value={s.value}
            label={s.kind}
            open={s.kind === 'local' || s.kind === 'tf-params'}
          />
        ))}
      </div>
      <Watches />
    </div>
  );
}

function StepBar() {
  const { paused, ctx, contexts } = useDebug();
  const p = paused[ctx];
  const c = contexts.find((x) => x.id === ctx);
  return (
    <div className="dt-toolbar dt-step-bar">
      {p ? (
        <>
          <button title="Resume (F8)" onClick={() => void step('resume')}>
            ▶ Resume
          </button>
          <button title="Step over (F10)" onClick={() => void step('stepOver')}>
            Step over
          </button>
          <button title="Step into (F11)" onClick={() => void step('stepInto')}>
            Step into
          </button>
          <button title="Step out (Shift-F11)" onClick={() => void step('stepOut')}>
            Step out
          </button>
        </>
      ) : (
        <button
          title="Pause at the next place the context can pause (TfScript and Lua; JavaScript logs instead)"
          disabled={!ctx}
          onClick={() => void step('pause')}
        >
          ⏸ Pause
        </button>
      )}
      <span className="dt-dim">{c ? `${c.name}: ${c.state}` : ''}</span>
      <button title="List the contexts and breakpoints again" onClick={() => void refresh()}>
        Refresh
      </button>
    </div>
  );
}

function TraceView() {
  const { tracing, kinds, traceFilter, trace, traceNote } = useDebug();
  const [show, setShow] = useState('');
  const rows = useMemo(() => traceRows(trace), [trace]);
  const f = show.toLowerCase();
  const shown = f
    ? rows.filter((r) => `${r.ev.kind} ${r.ev.name} ${r.ev.args ?? ''}`.toLowerCase().includes(f))
    : rows;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [shown.length]);
  return (
    <div className="dt-trace">
      <div className="dt-toolbar">
        {TRACE_KINDS.map((k) => (
          <label key={k} className="dt-check">
            <input
              type="checkbox"
              checked={kinds.includes(k)}
              disabled={tracing}
              onChange={(e) =>
                useDebug.setState({ kinds: e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k) })
              }
            />{' '}
            {k}
          </label>
        ))}
      </div>
      <div className="dt-toolbar">
        <input
          className="dt-filter"
          placeholder="Only names containing (set before Start)"
          value={traceFilter}
          disabled={tracing}
          onChange={(e) => useDebug.setState({ traceFilter: e.target.value })}
        />
        {tracing ? (
          <button className="on" onClick={() => void stopTrace()}>
            ■ Stop
          </button>
        ) : (
          <button disabled={!kinds.length} onClick={() => void startTrace()}>
            ● Start
          </button>
        )}
        <button onClick={() => useDebug.setState({ trace: [], traceNote: '' })}>Clear</button>
        <input
          className="dt-filter"
          placeholder="Filter"
          value={show}
          onChange={(e) => setShow(e.target.value)}
        />
      </div>
      {traceNote && <div className="dt-notice">{traceNote}</div>}
      <div className="dt-scroll dt-trace-list">
        {!shown.length && (
          <div className="dt-empty dt-dim">
            {tracing ? 'Tracing: calls appear as they run.' : 'Pick what to trace and press Start.'}
          </div>
        )}
        {shown.map((r, i) => (
          <div
            key={i}
            className={`dt-trace-row dt-trace-${r.ev.phase}`}
            style={{ paddingLeft: 6 + r.ev.depth * 14 }}
          >
            <span className="dt-lang">{r.ev.kind}</span> <b>{r.ev.name}</b>
            {r.ev.args && <span className="dt-dim"> ({r.ev.args})</span>}
            {r.result && <span className="dt-dim"> → {r.result}</span>}
            {r.dur !== undefined && <span className="dt-time">{(r.dur / 1000).toFixed(2)} ms</span>}
            {r.ev.where && <small className="dt-dim"> {r.ev.where}</small>}
          </div>
        ))}
        <div ref={end} />
      </div>
    </div>
  );
}

export function SourcesPanel() {
  const { error, note, view } = useDebug();
  return (
    <div className="dt-body dt-sources">
      <div className="dt-src-left">
        <div className="dt-src-head">Contexts</div>
        <ContextList />
        <div className="dt-src-head">Scripts</div>
        <ScriptList />
        <BreakpointList />
      </div>
      <div className="dt-src-main">
        <div className="dt-toolbar">
          <div className="dt-seg" role="radiogroup" aria-label="View">
            <button
              role="radio"
              aria-checked={view === 'source'}
              className={view === 'source' ? 'on' : ''}
              onClick={() => useDebug.setState({ view: 'source' })}
            >
              Source
            </button>
            <button
              role="radio"
              aria-checked={view === 'trace'}
              className={view === 'trace' ? 'on' : ''}
              onClick={() => useDebug.setState({ view: 'trace' })}
            >
              Trace
            </button>
          </div>
        </div>
        {error && (
          <div className="dt-notice dt-notice-error" role="alert">
            <span>{error}</span>
            <button onClick={() => void refresh()}>Retry</button>
          </div>
        )}
        {note && (
          <div className="dt-notice" role="status">
            {note}{' '}
            <button aria-label="Dismiss" onClick={() => useDebug.setState({ note: null })}>
              ×
            </button>
          </div>
        )}
        {view === 'source' ? (
          <>
            <StepBar />
            <div className="dt-scroll dt-src-code">
              <SourceView />
            </div>
            <PausedView />
          </>
        ) : (
          <TraceView />
        )}
      </div>
    </div>
  );
}

// The remote-control marker (remotecontrol.go): shown while the local server is on, with the command
// that adds it to Claude Code and the latest requests. It switches nothing on. It also hides what a
// screenshot must not carry: password fields, and the texts the app says hold a secret.
import { useEffect, useState } from 'react';
import './remote.css';
import { dropZones } from './zones';
import { a11yTree, actClick, actDrag, actFocus, actHover, actKey, actScroll, actType, type DragArgs, type Where, domHtml, domQuery, installConsoleCapture, rectOf, shellLogs, shellState } from './probe';

installConsoleCapture(); // from the first import: an error before remote control is on is still there to read

interface Call {
  t: number;
  name: string;
  world?: string;
  ok: boolean;
}

interface State {
  asked: boolean;
  on: boolean;
  act: boolean;
  address: string;
  command: string;
  error?: string;
  calls: Call[] | null;
}

interface Bridge {
  go?: { main?: { App?: { RemoteState?: () => Promise<State>; RemoteReply?: (id: number, data: string) => Promise<void> } } };
  runtime?: { EventsOn(event: string, cb: (data: unknown) => void): () => void };
}

/** The elements whose text or value a screenshot would show, in the order their texts were given. */
let seen: HTMLElement[] = [];
let hidden: HTMLElement[] = [];

function texts(): string[] {
  const found = new Set<HTMLElement>();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim()) continue;
    // the line the text is in: the nearest ancestor that is not inline
    let el = n.parentElement;
    while (el && el.parentElement && getComputedStyle(el).display.startsWith('inline')) el = el.parentElement;
    if (el) found.add(el);
  }
  document.querySelectorAll<HTMLElement>('input, textarea').forEach((el) => found.add(el));
  seen = [...found];
  return seen.map((el) =>
    el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? ''),
  );
}

function unmask() {
  hidden.forEach((el) => el.classList.remove('rc-hidden'));
  hidden = [];
}

function mask(hide: number[]) {
  unmask();
  hidden = hide.map((i) => seen[i]).filter((el): el is HTMLElement => !!el);
  hidden.push(...document.querySelectorAll<HTMLElement>('input[type="password"]'));
  hidden.forEach((el) => el.classList.add('rc-hidden'));
}

type ProbeArgs = { name?: string; role?: string; text?: string; chord?: string; clear?: boolean; submit?: boolean; selector?: string; limit?: number; visibleOnly?: boolean; depth?: number; since?: number; level?: string };

/** The answer to a probe op: the result, or {error} (a bad selector must not leave the call hanging). */
export function probe(op: string, a: ProbeArgs): unknown | Promise<unknown> {
  try {
    switch (op) {
      case 'dom.query':
        return domQuery(a.selector ?? '*', a.limit, a.visibleOnly);
      case 'dom.tree':
        return a11yTree(a.selector || 'body', a.depth);
      case 'dom.html':
        return domHtml(a.selector ?? 'body');
      case 'act.click':
        return actClick(a);
      case 'act.type':
        return actType(a, a.text ?? '', a.clear ?? true, a.submit ?? false);
      case 'act.key':
        return actKey(a);
      case 'act.drag':
        return actDrag(a as unknown as DragArgs);
      case 'act.hover':
        return actHover(a as Where);
      case 'act.scroll':
        return actScroll(a, (a as { dx?: number }).dx, (a as { dy?: number }).dy, (a as { to?: { top?: number; left?: number } }).to);
      case 'act.focus':
        return actFocus(a);
      case 'zones':
        return dropZones((a as { session?: string }).session);
      case 'rect':
        return rectOf(a.selector ?? 'body');
      case 'shell':
        return shellState();
      case 'console':
        return shellLogs(a.since, a.limit, a.level);
    }
    return { error: `unknown probe ${op}` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export function RemoteControl() {
  const [st, setSt] = useState<State | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const w = window as unknown as Bridge;
    const app = w.go?.main?.App;
    if (!app?.RemoteState || !w.runtime) return undefined;
    void app
      .RemoteState()
      .then(setSt)
      .catch(() => undefined);
    const offState = w.runtime.EventsOn('remote:state', (s) => setSt(s as State));
    const offReq = w.runtime.EventsOn('remote:req', (data) => {
      const q = data as { id: number; op: string; args?: { hide?: number[]; name?: string; role?: string; text?: string; chord?: string; clear?: boolean; submit?: boolean; selector?: string; limit?: number; visibleOnly?: boolean; depth?: number; since?: number; level?: string } };
      if (q.op === 'unmask') {
        unmask();
        return;
      }
      if (q.op.startsWith('dom.') || q.op.startsWith('act.') || q.op === 'zones' || q.op === 'shell' || q.op === 'console' || q.op === 'rect') {
        void Promise.resolve(probe(q.op, q.args ?? {})).then((r) => app.RemoteReply?.(q.id, JSON.stringify(r)));
        return;
      }
      if (q.op === 'texts') void app.RemoteReply?.(q.id, JSON.stringify(texts()));
      if (q.op === 'closeDialog') {
        const all = document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button[aria-label="Close dialog"]');
        const top = all[all.length - 1];
        top?.click();
        void app.RemoteReply?.(q.id, JSON.stringify(!!top));
      }
      if (q.op === 'mask') {
        mask(q.args?.hide ?? []);
        // let the page paint before the picture is taken; a picture never taken does not leave it masked
        setTimeout(() => void app.RemoteReply?.(q.id, 'true'), 120);
        setTimeout(unmask, 8000);
      }
    });
    return () => {
      offState();
      offReq();
    };
  }, []);

  if (!st || (!st.on && !st.error)) return null;
  const calls = st.calls ?? [];
  const last = calls[calls.length - 1];
  return (
    <div className={`rc-marker${st.error ? ' rc-failed' : st.act ? ' rc-act' : ''}`} role="status">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {st.error ? 'Remote control could not start' : `Remote control ON: ${st.act ? 'FULL CONTROL (inspect and act)' : 'inspect'}`}
        {!st.error && last && <span className="rc-last"> {`${last.name} ${new Date(last.t).toLocaleTimeString()}`}</span>}
      </button>
      {open && (
        <div className="rc-panel">
          {st.error ? (
            <p>{st.error}</p>
          ) : (
            <>
              <p>{st.address}. Type /remote off to stop it. To add it to Claude Code (once):</p>
              <code>{st.command}</code>
              <ul>
                {calls
                  .slice(-8)
                  .reverse()
                  .map((c, i) => (
                    <li key={`${c.t}-${i}`}>
                      {new Date(c.t).toLocaleTimeString()} {c.name} {c.world} {c.ok ? '' : '(refused)'}
                    </li>
                  ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// SPDX-License-Identifier: GPL-3.0-or-later
//
// Small parts the gmpp screens share: the environment they run in, the job runner (progress and cancel),
// the progress bar, a modal box, and the words for errors.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { GmppError, type GmppBridge } from '../gmppBridge';
import type { GmppProgress } from '../gmppTypes';
import './gmpp.css';

/** What a gmpp screen needs to reach the host and the project. */
export interface GmppEnv {
  bridge: GmppBridge;
  /** the root id the File Manager shows */
  root: string;
  /** the project folder, root-relative ("" or "." is the root) */
  dir: string;
  /** the app's way to open a world (the Worlds dialog), for "Open a world..." */
  connect?: () => void;
}

const Ctx = createContext<GmppEnv | null>(null);
export const GmppEnvProvider = Ctx.Provider;
export function useGmppEnv(): GmppEnv {
  const e = useContext(Ctx);
  if (!e) throw new Error('no gmpp environment');
  return e;
}

/** The words for an error, in the terms of what the player can do about it. */
export function sayError(e: unknown): string {
  if (!(e instanceof GmppError)) return e instanceof Error ? e.message : String(e);
  switch (e.code) {
    case 'busy':
      return 'Another call is using this project right now. Try again when it has finished.';
    case 'no-session':
      return 'No game is connected. Connect to a game, then try again.';
    case 'connection-lost':
      return 'The connection to the game was lost.';
    case 'cancelled':
      return 'Stopped.';
    case 'unsupported':
      return 'This build of the app cannot do that yet.';
    case 'read-only':
      return 'This location is read only.';
    case 'permission':
      return `Not allowed: ${e.message}`;
    default:
      return e.message;
  }
}

/** A code the page can switch on, or '' for a plain error. */
export const codeOf = (e: unknown): string => (e instanceof GmppError ? e.code : '');

export interface Runner {
  running: boolean;
  progress: GmppProgress | null;
  /** the id of the call in flight */
  id: string | null;
  /** Runs one long call: fn gets the id to put in the request. Progress of that id is followed until it returns. */
  run<T>(fn: (id: string) => Promise<T>): Promise<T>;
  /** Asks the call in flight to stop; it replies with what it reached. */
  cancel(): void;
  cancelling: boolean;
}

/** Follows one long call at a time: its progress events (in order, never going back) and its cancel. */
export function useRunner(bridge: GmppBridge): Runner {
  const [progress, setProgress] = useState<GmppProgress | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const idRef = useRef<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(
    async <T,>(fn: (id: string) => Promise<T>): Promise<T> => {
      const jid = bridge.newId();
      idRef.current = jid;
      setId(jid);
      setProgress(null);
      setCancelling(false);
      const off = bridge.onProgress((p) => {
        if (p.id !== jid || !alive.current) return;
        // events of one call come in order; a late or repeated one never moves the bar back
        setProgress((prev) => (prev && (p.at < prev.at || (p.phase === prev.phase && p.done < prev.done && prev.phase !== 'done')) ? prev : p));
      });
      try {
        return await fn(jid);
      } finally {
        off();
        idRef.current = null;
        if (alive.current) {
          setId(null);
          setCancelling(false);
        }
      }
    },
    [bridge],
  );
  const cancel = useCallback(() => {
    const jid = idRef.current;
    if (!jid) return;
    setCancelling(true);
    void bridge.cancel(jid).catch(() => {});
  }, [bridge]);
  return { running: id !== null, progress, id, run, cancel, cancelling };
}

/** What the last progress event says, in words. */
export function progressText(p: GmppProgress | null, what: string): string {
  if (!p) return `${what}...`;
  switch (p.phase) {
    case 'start':
      return `Starting ${what}...`;
    case 'connect':
      return p.done >= 1 ? `Connected to ${p.current ?? 'the game'}.` : `Connecting to ${p.current ?? 'the game'}...`;
    case 'done':
      return p.status === 'done' ? 'Finished.' : `Ended: ${p.status ?? 'stopped'}.`;
    default: {
      const where = p.current ? `${p.current}: ` : '';
      return p.total > 0 ? `${where}${p.phase} ${Math.min(p.done, p.total)} of ${p.total}` : `${where}${p.phase}...`;
    }
  }
}

/** The bar and the Cancel button of a long call. */
export function ProgressBar({ runner, what }: { runner: Runner; what: string }) {
  if (!runner.running) return null;
  const p = runner.progress;
  const total = p && p.phase !== 'connect' && p.phase !== 'start' && p.phase !== 'done' ? p.total : 0;
  return (
    <div className="wpg-progress" role="status" aria-live="polite">
      <progress aria-label={`Progress of ${what}`} max={total || undefined} value={total ? Math.min(p!.done, total) : undefined} />
      <span>{runner.cancelling ? 'Stopping... what was reached is kept.' : progressText(p, what)}</span>
      <button type="button" onClick={runner.cancel} disabled={runner.cancelling}>
        Cancel
      </button>
    </div>
  );
}

/** A modal box: Escape closes it (unless `locked`), Tab stays inside, focus goes in and comes back. */
export function Modal({ title, onClose, locked, children, wide }: { title: string; onClose(): void; locked?: boolean; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  useEffect(() => {
    back.current = document.activeElement;
    box.current?.querySelector<HTMLElement>('input,select,textarea,button:not([data-close])')?.focus();
    return () => (back.current as HTMLElement | null)?.focus?.();
  }, []);
  const onKey = (e: React.KeyboardEvent): void => {
    e.stopPropagation();
    if (e.key === 'Escape' && !locked) {
      e.preventDefault();
      onClose();
    }
    if (e.key === 'Tab' && box.current) {
      const f = [...box.current.querySelectorAll<HTMLElement>('input,select,textarea,button,a[href],[tabindex="0"]')].filter((x) => !x.hasAttribute('disabled'));
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- pointer or key handling delegated to a container whose focusable children carry the semantics; there is a keyboard route (Esc, arrows) for every action here
    <div className="wpg-scrim" onKeyDown={onKey}>
      <div ref={box} className={`wpg-modal${wide ? ' wpg-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button type="button" data-close aria-label="Close" onClick={onClose} disabled={locked}>
            Close
          </button>
        </header>
        <div className="wpg-body">{children}</div>
      </div>
    </div>
  );
}

/** "#12" -> 12 for sorting; NaN when it is not a dbref */
export const dbrefOf = (s: string): number => (/^#\d+$/.test(s) ? Number(s.slice(1)) : NaN);

/** Splits a typed list of objects ("#1, #2 #3") into dbrefs; `bad` are the words that are not. */
export function parseObjects(text: string): { ok: string[]; bad: string[] } {
  const ok: string[] = [];
  const bad: string[] = [];
  for (const w of text.split(/[\s,;]+/).filter(Boolean)) {
    const m = /^#?(\d+)$/.exec(w);
    if (m) {
      const d = `#${Number(m[1])}`;
      if (!ok.includes(d)) ok.push(d);
    } else bad.push(w);
  }
  return { ok, bad };
}

/** A dbref list as the game's own order. */
export const sortObjects = (xs: string[]): string[] => [...xs].sort((a, b) => dbrefOf(a) - dbrefOf(b));

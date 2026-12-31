import { create } from 'zustand';
import { useSessions, useUi } from '@common/state/stores';
import { PUBLIC_VIA, type AccountRelay } from '@common/lib/online';
import type { Bindings, OnlineState } from './bindings';
import { onChanged } from './bindings';

export interface Store extends OnlineState {
  /** The dialog of ours that is open. */
  view: null | 'account' | 'signout';
  /** The relays the account lists; empty while signed out. */
  relays: readonly AccountRelay[];
  /** The relay whose passphrase is being asked. */
  pairing: null | { relay: string; replace: string; done?(id: string): void };
}

export const useOnline = create<Store>()(() => ({
  signedIn: false,
  signingIn: false,
  email: '',
  relay: 'signin',
  view: null,
  relays: [],
  pairing: null,
}));

let app: Bindings;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const failed = (e: unknown): void => useUi.getState().toast('error', message(e));

async function read(): Promise<void> {
  const s = await app.OnlineState();
  useOnline.setState({ signedIn: s.signedIn, signingIn: s.signingIn, email: s.email, relay: s.relay });
  refreshRelays();
}

export function refreshRelays(): void {
  if (!app.OnlineRelays) return;
  if (!useOnline.getState().signedIn) {
    useOnline.setState({ relays: [], pairing: null });
    return;
  }
  // a list that cannot be read now keeps the last one
  app
    .OnlineRelays()
    .then((l) => useOnline.getState().signedIn && useOnline.setState({ relays: l ?? [] }))
    .catch(() => undefined);
}

export const pairRelay = (relay: string, opts?: { replace?: string; done?(id: string): void }): void =>
  useOnline.setState({ pairing: { relay, replace: opts?.replace ?? '', done: opts?.done } });

export function start(b: Bindings): void {
  app = b;
  onChanged(() => void read().catch(() => undefined));
  void read().catch(() => undefined);
}

export const api = (): Bindings => app;

/** Opens the browser; the app writes what happens in the console. */
export function signIn(): void {
  app.OnlineSignIn().then(read).catch(failed);
}

/** Games the public relay holds end with the sign-in, so say so first. */
export const publicGames = (): number => {
  const { sessions } = useSessions.getState();
  return Object.values(sessions).filter((s) => s.via === PUBLIC_VIA && s.state !== 'ended').length;
};

export function signOut(confirmed = false): void {
  if (!confirmed && publicGames() > 0) {
    useOnline.setState({ view: 'signout' });
    return;
  }
  useOnline.setState({ view: null });
  app.OnlineSignOut().then(read).catch(failed);
}

export const openAccount = (): void => useOnline.setState({ view: 'account' });

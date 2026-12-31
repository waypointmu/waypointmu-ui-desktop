/** The app's Waypoint Online methods (internal/app/app_online.go). The sign-in's tokens stay in Go. */
export interface OnlineState {
  signedIn: boolean;
  signingIn: boolean;
  email: string;
  relay: 'ready' | 'signin' | 'unavailable';
}

export interface Account {
  email: string;
  roles: { name: string; label: string; until: string | null }[] | null;
  max_sessions: number;
  per_device: number;
  idle: number;
}

export interface Bindings {
  OnlineState(): Promise<OnlineState>;
  OnlineSignIn(): Promise<void>;
  OnlineSignOut(): Promise<void>;
  OnlineAccount(): Promise<Account>;
  OnlineOpen(page: 'password' | 'account'): Promise<void>;
  OnlineReportAbuse(game: string, when: string, what: string, contact: string): Promise<void>;
  OnlineCatalog(fn: string, args: object): Promise<unknown>;
  OnlineGamePage(id: string): Promise<void>;
  /** The relays listed in the account (internal/app/app_accountrelays.go). */
  OnlineRelays(): Promise<{ relay: string; name: string; fingerprint: string }[] | null>;
  PairAccountRelay(relay: string, passphrase: string, replace: string): Promise<{ id: string; name?: string }>;
}

interface Wails {
  go?: { main?: { App?: Partial<Bindings> } };
  runtime?: { EventsOn(name: string, cb: () => void): void };
}

/** Null where the app has no Waypoint Online (a browser preview, an older app). */
export function bindings(): Bindings | null {
  const app = (window as unknown as Wails).go?.main?.App;
  return app?.OnlineState ? (app as Bindings) : null;
}

export const onChanged = (cb: () => void): void => (window as unknown as Wails).runtime?.EventsOn('online', cb);

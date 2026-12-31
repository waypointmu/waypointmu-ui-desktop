/** Waypoint Online for the desktop app: sign-in, the account, the public relay and the World Catalog. */
import { setCatalogApi } from '@common/catalog/api';
import type { OnlineHost } from '@common/lib/online';
import { setUIOverrides } from '@common/lib/ui';
import { UpdateBar } from '../update/UpdateBar';
import { bindings } from './bindings';
import { catalog } from './catalog';
import { Dialogs } from './Dialogs';
import { openAccount, pairRelay, refreshRelays, signIn, signOut, start, useOnline } from './store';
import { syncBindings } from './sync/controller';
import { startSync } from './sync/service';
import './online.css';

const host: OnlineHost = {
  useInfo: () => {
    const signedIn = useOnline((s) => s.signedIn);
    const signingIn = useOnline((s) => s.signingIn);
    const relay = useOnline((s) => s.relay);
    return { signedIn, signingIn, relay };
  },
  signIn,
  signOut: () => signOut(),
  openAccount,
  menu: () =>
    useOnline.getState().signedIn
      ? [
          { label: 'Account…', run: openAccount },
          { label: 'Sign Out', run: () => signOut() },
        ]
      : [{ label: 'Sign In to Waypoint Online', run: signIn }],
  Dialogs,
  relays: {
    useList: () => useOnline((s) => s.relays),
    refresh: refreshRelays,
    pair: pairRelay,
  },
};

/** Before the app renders. Does nothing where the app has no Waypoint Online. */
export function installOnline(): void {
  const app = bindings();
  if (!app) return;
  start(app);
  const files = syncBindings();
  if (files) startSync(files);
  setCatalogApi({
    rpc: <T>(fn: string, args: object = {}) => app.OnlineCatalog(fn, args) as Promise<T>,
    rows: () => Promise.reject(new Error('Not available in the desktop app.')),
  });
  setUIOverrides({ online: host, worldManager: catalog, pinnedHeader: true, TopNotice: UpdateBar });
}

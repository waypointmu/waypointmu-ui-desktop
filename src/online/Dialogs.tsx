import { useEffect, useState, type FormEvent } from 'react';
import { Dialog, Field } from '@common/components/dialogs/Dialog';
import { PUBLIC_RELAY } from '@common/lib/online';
import { useUi } from '@common/state/stores';
import type { Account } from './bindings';
import { api, failed, publicGames, refreshRelays, signOut, useOnline, type Store } from './store';

const close = (): void => useOnline.setState({ view: null });

function SignOutQuestion() {
  const n = publicGames();
  return (
    <Dialog
      title="Sign out?"
      onClose={close}
      footer={
        <>
          <button type="button" onClick={close}>
            Stay signed in
          </button>
          <button type="button" className="danger" onClick={() => signOut(true)}>
            Sign Out
          </button>
        </>
      }
    >
      <p>
        {n === 1 ? 'A game is' : `${n} games are`} connected through the {PUBLIC_RELAY}. Signing out disconnects{' '}
        {n === 1 ? 'it' : 'them'}.
      </p>
    </Dialog>
  );
}

const minutes = (s: number): string =>
  s <= 0 ? 'No limit' : s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`;

function ReportAbuse() {
  const [game, setGame] = useState('');
  const [when, setWhen] = useState('');
  const [what, setWhat] = useState('');
  const [contact, setContact] = useState('');
  const [state, setState] = useState<'' | 'sending' | 'sent'>('');
  const [error, setError] = useState('');
  const send = (e: FormEvent): void => {
    e.preventDefault();
    setState('sending');
    setError('');
    api()
      .OnlineReportAbuse(game.trim(), when.trim(), what.trim(), contact.trim())
      .then(() => setState('sent'))
      .catch((err: unknown) => {
        setState('');
        setError(err instanceof Error ? err.message : String(err));
      });
  };
  if (state === 'sent') return <p role="status">The report was sent. Thank you.</p>;
  return (
    <form onSubmit={send}>
      <Field label="Game or address">
        <input value={game} onChange={(e) => setGame(e.target.value)} maxLength={200} required />
      </Field>
      <Field label="When">
        <input value={when} onChange={(e) => setWhen(e.target.value)} maxLength={100} />
      </Field>
      <Field label="What happened">
        <textarea value={what} onChange={(e) => setWhat(e.target.value)} rows={4} maxLength={4000} required />
      </Field>
      <Field label="How to reach you (optional)">
        <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} />
      </Field>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="submit" disabled={state !== ''}>
          Send report
        </button>
      </div>
    </form>
  );
}

function AccountDialog() {
  const email = useOnline((s) => s.email);
  const relay = useOnline((s) => s.relay);
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api()
      .OnlineAccount()
      .then((a) => live && setAccount(a))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);
  const level = (account?.roles ?? []).map((r) => r.label || r.name).join(', ');
  return (
    <Dialog title="Account" onClose={close}>
      <dl className="online-facts">
        <dt>Email</dt>
        <dd>{email}</dd>
        <dt>Level</dt>
        <dd>{account ? level || 'None' : error ? 'Not known' : 'Reading…'}</dd>
        {account && (
          <>
            <dt>Games at once</dt>
            <dd>{account.max_sessions}</dd>
            <dt>On each device</dt>
            <dd>{account.per_device}</dd>
            <dt>Connected after you leave</dt>
            <dd>{minutes(account.idle)}</dd>
          </>
        )}
        <dt>{PUBLIC_RELAY}</dt>
        <dd>{relay === 'ready' ? 'Available' : 'Not available to this account'}</dd>
      </dl>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" onClick={() => void api().OnlineOpen('password').catch(failed)}>
          Change password on the web…
        </button>
        <button
          type="button"
          onClick={() => {
            close();
            useUi.getState().openRelays();
          }}
        >
          Manage Relays…
        </button>
        <button type="button" onClick={() => signOut()}>
          Sign Out
        </button>
      </div>
      <details>
        <summary>Report abuse</summary>
        <ReportAbuse />
      </details>
    </Dialog>
  );
}

/** A relay's passphrase, asked once: it gives this device its own key for that relay. */
function PairRelay({ pairing }: { pairing: NonNullable<Store['pairing']> }) {
  const name = useOnline((s) => s.relays.find((r) => r.relay === pairing.relay)?.name ?? 'the relay');
  const engine = useUi((s) => s.engine);
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stop = (): void => useOnline.setState({ pairing: null });
  const send = (e: FormEvent): void => {
    e.preventDefault();
    setBusy(true);
    setError('');
    api()
      .PairAccountRelay(pairing.relay, passphrase, pairing.replace)
      .then(async (p) => {
        if (engine) useUi.getState().setSquatters(await engine.listSquatters());
        stop();
        pairing.done?.(p.id);
        refreshRelays();
      })
      .catch((err: unknown) => {
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      });
  };
  return (
    <Dialog title={`Pair ${name}`} onClose={stop}>
      <form onSubmit={send}>
        <Field label="Relay passphrase">
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off" data-autofocus required />
        </Field>
        <p className="hint">Set on the relay with /relay passphrase. It is not sent to Waypoint Online.</p>
        {error && <p role="alert" className="err">{error}</p>}
        <div className="actions">
          <button type="button" onClick={stop}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Pairing…' : 'Pair'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Dialogs() {
  const view = useOnline((s) => s.view);
  const pairing = useOnline((s) => s.pairing);
  if (pairing) return <PairRelay key={pairing.relay} pairing={pairing} />;
  if (view === 'signout') return <SignOutQuestion />;
  if (view === 'account') return <AccountDialog />;
  return null;
}

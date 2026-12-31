/**
 * wpmu:// links (internal/app/app_wpmulink.go). The app reads a link and holds it; here the player is
 * shown what it names and asked. Answering yes only shows it: a game's page, Quick connect filled in,
 * the package's page, or an art library to look at (artview.tsx). Connecting and installing stay the player's own buttons there.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { connectionOf, getListed } from '@common/catalog/data';
import { Dialog } from '@common/components/dialogs/Dialog';
import { usePkgNav } from '@common/components/dialogs/PackageDialogs';
import { setUIOverrides, uiOverrides } from '@common/lib/ui';
import { useUi } from '@common/state/stores';
import { ArtDialog, type ArtView } from './artview';
import { openCatalogGame } from './catalog';

interface WpmuLink {
  kind: 'world' | 'telnet' | 'art' | 'package' | '';
  slug?: string;
  host?: string;
  port?: number;
  tls?: boolean;
  id?: string;
  error?: string;
}

interface Bindings {
  TakeWpmuLink(): Promise<WpmuLink | null>;
  WpmuLinkGame(slug: string): Promise<string>;
  WpmuArt(id: string): Promise<ArtView>;
  WpmuStudio(): Promise<boolean>;
  WpmuOpenInStudio(id: string): Promise<string>;
}

interface Wails {
  go?: { main?: { App?: Partial<Bindings> } };
  runtime?: { EventsOn(name: string, cb: () => void): void };
}

let app: Bindings;

/** `n` tells one link's dialog from the next one's. */
const usePending = create<{ link: WpmuLink | null; n: number }>()(() => ({ link: null, n: 0 }));
const dismiss = (): void => usePending.setState({ link: null });
/** The art library being looked at. */
const useArt = create<{ load: (() => Promise<ArtView>) | null }>()(() => ({ load: null }));

const message = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/^Error: /, '');

/** What the player is asked, and what a yes does. */
interface Question {
  title: string;
  facts: [string, string][];
  note: string;
  open(): void;
  /** true when a yes closes nothing, so there is nothing to ask a second time about */
  keeps?: boolean;
  /** "Open in Studio", when it is installed: the folder the copy went to, "" when no folder was picked */
  studio?: () => Promise<string>;
}

/** Once whatever was open has closed, so that focus and the dialog under it settle first. */
const after = (f: () => void): void => void setTimeout(f, 0);

/** The window's engine, which a link that started the app may arrive ahead of. */
const engineReady = () =>
  new Promise<NonNullable<ReturnType<typeof useUi.getState>['engine']>>((done) => {
    const now = useUi.getState().engine;
    if (now) return done(now);
    const off = useUi.subscribe((s) => {
      if (!s.engine) return;
      off();
      done(s.engine);
    });
  });

async function ask(l: WpmuLink): Promise<Question> {
  switch (l.kind) {
    case 'world': {
      const id = await app.WpmuLinkGame(l.slug!);
      const e = await getListed(id);
      if (!e?.host) throw new Error('The World Catalog has no game of that name.');
      const c = connectionOf(e);
      return {
        title: 'Open this game?',
        facts: [
          ['Game', e.name],
          ['Address', `${c.host}:${c.port}${c.tls ? ' · TLS' : ''}`],
        ],
        note: 'This opens its World Catalog page. Nothing connects until you choose Connect.',
        open: () => {
          useUi.getState().openDialog(null);
          after(() => openCatalogGame(id));
        },
      };
    }
    case 'telnet':
      return {
        title: 'Open this address?',
        facts: [
          ['Host', l.host!],
          ['Port', String(l.port)],
          ['TLS', l.tls ? 'Yes' : 'No'],
        ],
        note: 'This fills in Quick connect. Nothing connects until you choose Connect.',
        open: () => {
          useUi.getState().openDialog(null);
          after(() => useUi.getState().openQuick(l.host!, l.port!, l.tls));
        },
      };
    case 'art':
    case 'package': {
      const engine = await engineReady();
      const list = await engine.registryPackages();
      const item = list.items.find((i) => i.id.toLowerCase() === l.id);
      if (!item) {
        throw new Error(list.fromCache ? 'The package registry cannot be reached right now.' : `The package registry has no package ${l.id}.`);
      }
      if (l.kind === 'art') {
        if (item.kind !== 'library') throw new Error(`${l.id} is not an art library.`);
        return {
          title: 'View this art?',
          facts: [
            ['Art', item.title],
            ['Publisher', item.namespace],
            ['Name', item.id],
          ],
          note: 'This downloads it, checks its signatures and shows it. Nothing is installed or saved.',
          open: () => useArt.setState({ load: () => app.WpmuArt(item.id) }),
          keeps: true,
        };
      }
      const studio = await app.WpmuStudio().catch(() => false);
      return {
        title: 'Show this package?',
        facts: [
          ['Package', item.title],
          ['Publisher', item.namespace],
          ['Name', item.id],
        ],
        note: studio
          ? 'Open shows it in the Package Manager; nothing is installed until you choose to. Open in Studio checks its signatures and puts a copy in an empty folder you choose; changes to the copy do not change the package.'
          : 'This opens it in the Package Manager. Nothing is installed until you choose to.',
        studio: studio ? () => app.WpmuOpenInStudio(item.id) : undefined,
        open: () => {
          useUi.getState().openDialog(null);
          after(() => {
            usePkgNav.getState().open();
            usePkgNav.getState().set({ browse: item.id });
          });
        },
      };
    }
    default:
      throw new Error('This link cannot be opened.');
  }
}

/** Windows with nothing of the player's to lose: a link may close them without a second question. */
const NOTHING_TO_LOSE: readonly string[] = ['about', 'away', 'diagnostics', 'diaglog', 'help', 'history', 'relayhistory', 'scriptlog'];

function LinkDialog({ link }: { link: WpmuLink }) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [error, setError] = useState(link.error ?? '');
  useEffect(() => {
    if (link.error) return;
    let live = true;
    ask(link).then(
      (q) => live && setQuestion(q),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [link]);
  // A window that opens after this one (While you were away, at a start) holds what is under it inert,
  // this question included: the question is then put up again, over it.
  const dialog = useUi((s) => s.dialog);
  const [over, setOver] = useState(dialog);
  useEffect(() => after(() => setOver(dialog)), [dialog]);
  // Following a link closes the window that is open. Where that could lose something not saved, the player
  // is asked first; keeping the window drops the link and leaves everything as it was.
  const [losing, setLosing] = useState(false);
  // The copy for Studio: under way, or where it went.
  const [copying, setCopying] = useState(false);
  const [copy, setCopy] = useState('');
  const toStudio = (): void => {
    if (!question?.studio) return;
    setCopying(true);
    question
      .studio()
      .then(setCopy, (e: unknown) => setError(message(e)))
      .finally(() => setCopying(false));
  };
  const yes = (): void => {
    const open = useUi.getState().dialog;
    if (!losing && !question?.keeps && open && !NOTHING_TO_LOSE.includes(open)) return setLosing(true);
    dismiss();
    after(() => question?.open());
  };
  return (
    <Dialog
      key={over ?? ''}
      title={error ? 'Link not opened' : copy ? 'Copy opened in Studio' : losing ? 'Close the open window?' : (question?.title ?? 'Opening a link')}
      onClose={copying ? () => undefined : dismiss}
      footer={
        <>
          {/* first in line, so that a key already on its way when the question appears opens nothing */}
          {/* a new button for the second question, so that it takes no key meant for the first */}
          <button key={losing ? 'keep' : 'no'} type="button" data-autofocus disabled={copying} ref={(b) => void (losing && b?.focus())} onClick={dismiss}>
            {error || copy ? 'Close' : losing ? 'Keep it open' : 'Cancel'}
          </button>
          {question?.studio && !error && !copy && !losing && (
            <button type="button" disabled={copying} onClick={toStudio}>
              Open in Studio
            </button>
          )}
          {question && !error && !copy && (
            <button key={losing ? 'drop' : 'yes'} type="button" className={losing ? 'danger' : 'primary'} disabled={copying} onClick={yes}>
              {losing ? 'Close it and open' : 'Open'}
            </button>
          )}
        </>
      }
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : copy ? (
        <>
          <p style={{ overflowWrap: 'anywhere' }}>A copy is in {copy}.</p>
          <p className="hint">It is a copy: changes to it do not change the installed package or the published one.</p>
        </>
      ) : losing ? (
        <p>Opening this link closes the window you have open. Anything in it that is not saved will be lost.</p>
      ) : question ? (
        <>
          <dl className="online-facts">
            {question.facts.map(([k, v]) => (
              <div key={k} style={{ display: 'contents' }}>
                <dt>{k}</dt>
                <dd style={{ overflowWrap: 'anywhere' }}>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="hint">{question.note}</p>
          {copying && <p role="status">Getting a copy…</p>}
        </>
      ) : (
        <p role="status">Looking it up…</p>
      )}
    </Dialog>
  );
}

function Links() {
  const { link, n } = usePending();
  const load = useArt((s) => s.load);
  return (
    <>
      {load && <ArtDialog load={load} onClose={() => useArt.setState({ load: null })} />}
      {link && <LinkDialog key={n} link={link} />}
    </>
  );
}

const pull = (): void =>
  void app
    .TakeWpmuLink()
    .then((link) => link && usePending.setState((s) => ({ link, n: s.n + 1 })))
    .catch(() => undefined);

/** After installOnline: the question is drawn beside its dialogs. */
export function installLinks(): void {
  const w = window as unknown as Wails;
  const bound = w.go?.main?.App;
  const ui = uiOverrides();
  const online = ui.online;
  if (!bound?.TakeWpmuLink || !online) return;
  app = bound as Bindings;
  const Dialogs = online.Dialogs;
  setUIOverrides({
    ...ui,
    online: {
      ...online,
      Dialogs: () => (
        <>
          <Dialogs />
          <Links />
        </>
      ),
    },
  });
  w.runtime?.EventsOn('wpmulink', pull);
  pull();
}

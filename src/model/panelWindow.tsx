// A world's panel popped out into its own window (panelwin.go): a second process of the app that
// draws the one panel from the main window's model stream, which the main window forwards, and
// sends its clicks back. Closing the window puts the panel back in the main window.
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { NodeView, themeProps } from '@packages/model-view/src';
import { AppHost } from '@common/model/appHost';
import { followModel, treeById, useModel } from '@common/model/store';
import type { Activation, ModelState } from '@common/model/types';
import { applyTheme, fallbackTheme } from '@common/themes';
import { installWindowCycleKeys } from '@common/lib/windowCycle';
import '@common/styles/app.css';
import '@common/components/brand/theme-waypointmu.css';
import '@common/model/model.css';
import '@common/devtools/hints.css';

export interface PanelAppAPI {
  Info(): Promise<{ session: string; window: string; title: string }>;
  Model(): Promise<ModelState | null>;
  Activate(id: string, a: Activation): Promise<void>;
  Dock(): Promise<void>;
  /** Ctrl-` (Windows, Linux): the app's next or previous window (winlist.go). */
  CycleWindow?(dir: number): Promise<void>;
  /** The window's title, here and in the app's window list. */
  SetWindowTitle?(title: string): Promise<void>;
}

interface Runtime {
  EventsOn(event: string, cb: (...data: unknown[]) => void): () => void;
}

function PoppedPanel({ app, session, window: win, title }: { app: PanelAppAPI; session: string; window: string; title: string }) {
  const layout = useModel((s) => s.layouts[session]);
  const trees = useModel((s) => s.trees);
  const tid = layout?.trees?.[win] ?? '';
  const t = treeById(trees, tid);
  const name = layout?.titles?.[win] || t?.surface.title || title || win;
  useEffect(() => {
    document.title = name;
    void app.SetWindowTitle?.(name)?.catch(() => undefined);
  }, [app, name]);
  return (
    // eslint-disable-next-line jsx-a11y/no-redundant-roles -- role=list kept on purpose: list-style none removes the list semantics in Safari and VoiceOver
    <section className="model-window mw-popped" role="region" aria-label={name} style={{ height: '100vh', overflow: 'auto' }}>
      <header className="mw-window-title" style={{ cursor: 'default' }}>
        <span className="mw-title-text">{name}</span>
        <button type="button" aria-label="Dock in the main window" title="Dock in the main window" onClick={() => void app.Dock()}>
          ⇤ Dock
        </button>
      </header>
      {t?.root ? (
        <div {...themeProps(layout?.theme, layout?.state)} className="mw-root">
          <AppHost>
            <NodeView
              node={t.root}
              tree={tid}
              window={win}
              session={session}
              activate={(sid, a) => void app.Activate(sid, a).catch(() => undefined)}
            />
          </AppHost>
        </div>
      ) : (
        <p className="mw-unknown">This panel is closed.</p>
      )}
    </section>
  );
}

export async function startPanelWindow(app: PanelAppAPI): Promise<void> {
  applyTheme(fallbackTheme);
  const info = await app.Info();
  document.title = info.title || info.window;
  if (app.CycleWindow) installWindowCycleKeys((d) => app.CycleWindow?.(d));
  if (info.window.startsWith('gplus:')) {
    const m = await import('@common/gplus/PoppedWidget');
    m.startPoppedWidget(app as unknown as import('@common/gplus/PoppedWidget').PoppedApp, info);
    return;
  }
  const rt = (window as unknown as { runtime: Runtime }).runtime;
  followModel({
    model: async () => {
      const m = await app.Model();
      return { snapshot: { trees: m?.snapshot?.trees ?? [] }, layouts: m?.layouts ?? [] };
    },
    on: ((event: string, cb: (p: unknown) => void) => rt.EventsOn(event, (...d: unknown[]) => cb(d[0]))) as never,
  });
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <div className="app" style={{ height: '100vh' }}>
        <PoppedPanel app={app} session={info.session} window={info.window} title={info.title} />
      </div>
    </StrictMode>,
  );
}

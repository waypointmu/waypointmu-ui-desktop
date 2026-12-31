import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createEngine, hasWails } from '@common/api';
import { App } from '@common/App';
// after the app, not before: stylesheets apply in import order, and the app's own come first
import './desktopParts';
import { ErrorBoundary } from '@common/components/ErrorBoundary';
import { installProblemCapture } from '@common/lib/problems';
import { initTitleBar } from '@common/lib/titlebar';
import { installOnline } from './online';
import { installLinks } from './online/links';

installProblemCapture();
// macOS uses an integrated title bar (ADR 0002): reserve the traffic-light area.
// macOS uses an integrated title bar by default (titlebar.go): reserve the traffic-light area at once;
// initTitleBar then applies the title bar the window really has (Preferences > Appearance > Title bar).
if (hasWails() && /Mac/.test(navigator.userAgent)) document.documentElement.classList.add('mac-titlebar');
// dev only (vite serve): lets a browser preview reach the stores
if (import.meta.env.DEV || import.meta.env.MODE === 'hook') {
  void import('@common/state/stores').then((st) => {
    (window as unknown as Record<string, unknown>).__squat = {
      sessions: st.useSessions,
      settings: st.useSettings,
      ui: st.useUi,
    };
  });
}
// the popped-out Developer Tools window's own process (devtoolswin.go)
const devToolsApp = (window as unknown as { go?: { main?: { DevToolsApp?: unknown } } }).go?.main
  ?.DevToolsApp;
// the help window's own process (helpwin.go): only the help browser
const helpApp = (
  window as unknown as { go?: { main?: { HelpApp?: { InitialTopic: () => Promise<string> } } } }
).go?.main?.HelpApp;
// a world's panel popped out into its own process (panelwin.go)
const panelApp = (window as unknown as { go?: { main?: { PanelApp?: unknown } } }).go?.main?.PanelApp;
if (panelApp) {
  void import('./model/panelWindow').then((m) => m.startPanelWindow(panelApp as never));
} else if (devToolsApp) {
  void import('./devtools/window').then((m) => m.startDevToolsWindow());
} else if (helpApp) {
  void import('./help/window').then((m) => m.startHelpWindow(helpApp));
} else {
  initTitleBar();
  installOnline();
  installLinks();
  const engine = createEngine();
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <ErrorBoundary>
        <App engine={engine} />
      </ErrorBoundary>
    </StrictMode>,
  );
}

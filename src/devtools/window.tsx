// The popped-out Developer Tools window (devtoolswin.go): a second process of the app showing only
// the DevTools panel; its calls and the hub's messages go through the main window.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DevToolsPanel } from './DevTools';
import { useDevTools } from '@common/devtools/store';
import { applyTheme, fallbackTheme } from '@common/themes';
import { installWindowCycleKeys } from '@common/lib/windowCycle';
import '@common/styles/app.css';
import '@common/components/brand/theme-waypointmu.css';

export function startDevToolsWindow(): void {
  applyTheme(fallbackTheme);
  document.title = 'WaypointMU Developer Tools';
  const app = (
    window as unknown as { go?: { main?: { DevToolsApp?: { CycleWindow?: (d: number) => Promise<void> } } } }
  ).go?.main?.DevToolsApp;
  if (app?.CycleWindow) installWindowCycleKeys((d) => app.CycleWindow?.(d));
  useDevTools.setState({ open: true, focus: 'devtools' });
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <div className="app" style={{ height: '100vh', display: 'flex' }}>
        <DevToolsPanel />
      </div>
    </StrictMode>,
  );
}

// The help window (helpwin.go): a second process of the app showing only the help browser, so it can
// be moved anywhere, another monitor included, and kept open beside the game. Topics arrive from the
// main window as "help-topic" events; examples go back to its input line (help/command.ts).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HelpWindow } from '@common/components/help/HelpBrowser';
import { useHelp } from '@common/help/store';
import { applyTheme, fallbackTheme } from '@common/themes';
import { installWindowCycleKeys } from '@common/lib/windowCycle';
import '@common/styles/app.css';

interface Runtime {
  EventsOn(name: string, cb: (...d: unknown[]) => void): () => void;
}

export async function startHelpWindow(app: {
  InitialTopic: () => Promise<string>;
  CycleWindow?: (dir: number) => Promise<void>;
}): Promise<void> {
  applyTheme(fallbackTheme);
  document.title = 'WaypointMU Help';
  if (app.CycleWindow) installWindowCycleKeys((d) => app.CycleWindow?.(d));
  useHelp.getState().request((await app.InitialTopic().catch(() => '')) ?? '');
  const rt = (window as unknown as { runtime?: Runtime }).runtime;
  rt?.EventsOn('help-topic', (q) => useHelp.getState().request(typeof q === 'string' ? q : ''));
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <HelpWindow />
    </StrictMode>,
  );
}

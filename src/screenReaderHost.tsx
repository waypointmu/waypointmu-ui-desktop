// The desktop app's side of wp-screenreader: the adapter that gives the accessible shell what it needs from this application, and nothing
// else. The package is loaded by a dynamic import, only while Accessibility mode is on (desktopParts.ts).
import type { ScreenReaderHost } from 'wp-screenreader';
import * as announceMod from '@common/a11y/announce';
import { uiOverrides } from '@common/lib/ui';
import * as cue from '@common/a11y/cue';
import * as activity from '@common/a11y/activity';
import * as forward from '@common/a11y/forward';
import * as a11yStore from '@common/a11y/store';
import * as verbosity from '@common/a11y/verbosity';
import * as reconnect from '@common/a11y/reconnect';
import * as speechfilter from '@common/a11y/speechfilter';
import * as filterCatalog from '@common/a11y/filter/catalog';
import * as filterDraft from '@common/a11y/filter/draft';
import * as filterSettings from '@common/a11y/filter/settings';
import * as filterSources from '@common/a11y/filter/sources';
import * as filterView from '@common/a11y/filter/view';
import * as filterSuggestions from '@common/a11y/filter/suggestions';
import { markLog, openManager, runAccessibilityCommand } from '@common/a11y/commands';
import * as debuglog from '@common/a11y/debuglog';
import * as debuglogio from '@common/a11y/debuglogio';
import { DEFAULT_SETTINGS } from '@common/api/types';
import { Dialog } from '@common/components/dialogs/Dialog';
import { DEFAULT_TEMPLATE, blank, validateWorld } from '@common/components/dialogs/WorldManager';
import { ConsoleView } from '@common/components/console/ConsoleView';
import { InputLine } from '@common/components/input/InputLine';
import { SessionOutput } from '@common/components/session/SessionView';
import { StatusBar } from '@common/components/statusbar/StatusBar';
import { detectPlatform } from '@common/lib/platform';
import { canType } from '@common/lib/tfcontrol';
import { useTitleBar } from '@common/lib/titlebar';
import { handleMenuAction, showConnected } from '@common/state/controller';
import { useControllerRef } from '@common/state/controller-context';
import { useSessions, useSettings, useUi } from '@common/state/stores';
import { allThemes } from '@common/themes';
import { contrastRatio } from '@common/themes/contrast';
import { WindowControls } from './components/window/WindowControls';

/** The window buttons of a frameless window (Windows and Linux with the integrated title bar); nothing where the system draws them. */
function WindowChrome() {
  const tb = useTitleBar();
  const frameless = tb.known && tb.mode === 'integrated' && tb.os !== 'darwin';
  return frameless ? <WindowControls /> : null;
}

export function buildHost(): ScreenReaderHost {
  return {
    components: { Dialog, InputLine, SessionOutput, ConsoleView, StatusBar, WindowChrome },
    capabilities: { quit: true, checkForUpdates: true, bugReport: true },
    menuExtra: () => uiOverrides().online?.menu() ?? [],
    stores: { useSessions, useUi, useSettings },
    controller: { showConnected, handleMenuAction, useControllerRef },
    a11y: {
      announce: announceMod.announce,
      store: a11yStore,
      commands: { openManager, runAccessibilityCommand, markLog },
      debuglog,
      debuglogio,
      forward,
      cue,
      activity,
      verbosity,
      reconnect,
      speechfilter,
      filter: { catalog: filterCatalog, draft: filterDraft, settings: filterSettings, sources: filterSources, view: filterView, suggestions: filterSuggestions },
    },
    app: {
      DEFAULT_SETTINGS,
      worlds: { DEFAULT_TEMPLATE, blank, validateWorld },
      themes: { allThemes, contrastRatio },
      quickAccessModifier: detectPlatform() === 'mac' ? 'meta' : 'ctrl',
      canType,
    },
  };
}

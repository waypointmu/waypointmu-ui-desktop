/** "WaypointMU <version> is available", under the top of the window until dismissed or until a newer one. */
import { useCallback, useEffect, useState } from 'react';
import type { UpdateInfo } from '@common/api/types';
import { useUi } from '@common/state/stores';
import './updateBar.css';

const DISMISSED = 'wpmu.updateDismissed';

type Wails = {
  runtime?: { EventsOn?(name: string, cb: () => void): (() => void) | void };
  go?: { main?: { App?: { OpenDownloadPage?(): Promise<void> } } };
};
const wails = (): Wails => window as unknown as Wails;

const dismissedVersion = (): string => {
  try {
    return localStorage.getItem(DISMISSED) ?? '';
  } catch {
    return '';
  }
};

export function UpdateBar() {
  const engine = useUi((s) => s.engine);
  const dialog = useUi((s) => s.dialog);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(dismissedVersion);
  // reading is offline: what the app's own daily look found
  const read = useCallback(() => {
    void engine
      ?.updateInfo?.()
      .then(setInfo)
      .catch(() => undefined);
  }, [engine]);
  // again when a dialog closes: Settings may have changed the channel or turned the look off
  useEffect(read, [read, dialog]);
  useEffect(() => {
    const off = wails().runtime?.EventsOn?.('update', read);
    const timer = window.setInterval(read, 10 * 60_000);
    return () => {
      off?.();
      window.clearInterval(timer);
    };
  }, [read]);

  if (!info?.auto || !info.available || !info.latest || info.staged || info.latest === dismissed) return null;
  const latest = info.latest;
  const dismiss = (): void => {
    setDismissed(latest);
    try {
      localStorage.setItem(DISMISSED, latest);
    } catch {
      /* it stays dismissed for this run */
    }
  };
  return (
    <div className="update-bar" role="status">
      <span>WaypointMU {latest} is available</span>
      {info.supported ? (
        <button type="button" onClick={() => useUi.getState().openPrefs('updates')}>
          Update…
        </button>
      ) : (
        <button type="button" onClick={() => void wails().go?.main?.App?.OpenDownloadPage?.()}>
          Download…
        </button>
      )}
      <button type="button" className="update-bar-close" aria-label="Dismiss" title="Dismiss until a newer version" onClick={dismiss}>
        ✕
      </button>
    </div>
  );
}

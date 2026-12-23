import { useEffect, useState } from 'react';
import { handleMenuAction } from '@common/state/controller';
import { useControllerRef } from '@common/state/controller-context';
import { useSessions, useUi } from '@common/state/stores';
import { FolderIcon, PackageIcon, WidgetsIcon } from '@common/components/icons';
import { useFilesFlag } from '../../files/filesFlag';

/**
 * What macOS keeps in the launcher that the other platforms have in their toolbar: the Package,
 * Widget and File managers as tiles, and the Developer Mode switch (the old brand popover's entries).
 */
export function MacLauncherExtras({ close }: { close(): void }) {
  const controller = useControllerRef();
  const engine = useUi((s) => s.engine);
  const filesOn = useFilesFlag((s) => s.enabled);
  const [dev, setDev] = useState(false);
  useEffect(() => {
    if (!engine) return undefined;
    void engine
      .developerMode()
      .then((d) => setDev(d.on))
      .catch(() => undefined);
    return engine.on('gplus.developer', (d) => setDev(d.on));
  }, [engine]);
  const act = (a: string): void => {
    close();
    if (controller) handleMenuAction(a, controller);
  };
  const toggleDev = (): void => {
    const world = useSessions.getState().fg ?? '';
    void engine?.setDeveloperMode(world, !dev).catch((e: unknown) => useUi.getState().toast('error', String(e)));
    close();
  };
  return (
    <>
      <div className="lp-tiles" role="group" aria-label="Managers">
        <button type="button" onClick={() => act('packages')}>
          <PackageIcon />
          <span>Packages</span>
        </button>
        <button type="button" onClick={() => act('widget-manager')}>
          <WidgetsIcon />
          <span>Widgets</span>
        </button>
        {filesOn && (
          <button type="button" onClick={() => act('files')}>
            <FolderIcon />
            <span>Files</span>
          </button>
        )}
      </div>
      <button type="button" className="lp-row" aria-pressed={dev} onClick={toggleDev}>
        <span className="lp-ico">{dev ? '✓' : ''}</span>
        <span className="lp-name">Developer Mode</span>
      </button>
    </>
  );
}

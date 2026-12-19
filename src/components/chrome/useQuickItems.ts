import { useEffect, useMemo, useState } from 'react';
import { showConnected, handleMenuAction } from '@common/state/controller';
import { useControllerRef } from '@common/state/controller-context';
import { useSessions, useSettings, useUi } from '@common/state/stores';
import type { WorldConfig } from '@common/api/types';
import { MENUS } from '../menu/MenuBar';
import { menuCommands, useMenuModel } from '@common/components/menu/worldMenus';
import { useMenuSections } from '@common/components/menu/menuSections';
import type { MenuItem } from '../menu/MenuBar';
import { collectsScriptErrors } from '@common/lib/scriptErrors';
import { buildQuickItems } from './quickItems';
import { openWidgetMenu, showSnapRegions } from '@common/widgets/store';
import type { QuickItem } from './quickItems';
import { openAddMenu } from '@common/widgets/userWidgets';
import { noted, UNAVAILABLE_TEXT } from '@common/a11y/gate';
import { useA11yOn } from '@common/a11y/store';
import { announce } from '@common/a11y/announce';
import { TOOLBAR_ITEMS } from '@common/a11y/Toolbar';
import { runAccessibilityCommand } from '@common/a11y/commands';

/** Menu actions the palette offers, reusing the menus' own labels, shortcuts and handler (handleMenuAction). */
const OFFER = [
  'quick-connect',
  'worlds',
  'settings',
  'session-settings',
  'search',
  'help',
  'packages',
  'widget-manager',
  'libraries',
  'scriptlog',
  'layouts',
  'devtools',
  'editor',
  'diagnostics',
  'bugreport',
  'about',
];

const clean = (s: string): string => s.replace(/\.\.\.$/, '');

/** The palette's items: commands (the menus' actions), saved worlds (loaded when it opens) and open tabs. */
export function useQuickItems(open: boolean): QuickItem[] {
  const a11y = useA11yOn();
  const controller = useControllerRef();
  const engine = useUi((s) => s.engine);
  const order = useSessions((s) => s.order);
  const sessions = useSessions((s) => s.sessions);
  const [worlds, setWorlds] = useState<WorldConfig[]>([]);
  // the items packages added to the menus: the model changes while a package adds, updates or removes one
  const model = useMenuModel();
  const packageCommands = useMemo(() => menuCommands(model), [model]);
  const sections = useMenuSections();
  const logged = useSettings((s) => collectsScriptErrors(s.settings));

  useEffect(() => {
    if (!open || !engine) return;
    let live = true;
    void engine
      .listWorlds()
      .then((w) => live && setWorlds(w))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, engine]);

  return useMemo(() => {
    const hasSession = order.length > 0;
    const commands: QuickItem[] = [];
    for (const m of MENUS)
      for (const it of m.items) {
        if (it === 'sep') continue;
        const mi: MenuItem = it;
        if (!mi.action || !OFFER.includes(mi.action) || (mi.needsSession && !hasSession)) continue;
        if (mi.action === 'scriptlog' && !logged) continue;
        const action = mi.action;
        commands.push({
          id: `cmd:${action}`,
          group: 'Commands',
          label: noted(clean(action === 'search' ? 'Search scrollback' : mi.label), action),
          hint: mi.shortcut,
          words: m.label,
          run: () => {
            if (action === 'search') useUi.getState().setSearch(true);
            else if (controller) handleMenuAction(action, controller);
          },
        });
      }
    if (hasSession) {
      // Accessibility mode has no widgets: the entries stay and say so
      const w = (name: string, run: () => void): (() => void) =>
        a11y
          ? () => {
              const t = UNAVAILABLE_TEXT(name);
              announce(t);
              useUi.getState().toast('info', t);
            }
          : run;
      commands.push(
        { id: 'cmd:snap-regions', group: 'Commands', label: noted('Edit snap regions', 'snap-regions'), words: 'show snap regions widgets layout', run: w('Widget snap regions', showSnapRegions) },
        { id: 'cmd:add-widget', group: 'Commands', label: noted('Add a widget to this world', 'add-widget'), words: 'widget add on off map plus', run: w('Widgets', openAddMenu) },
        { id: 'cmd:widgets', group: 'Commands', label: noted('Widget layout', 'widgets'), words: 'widgets snap free lock reopen closed layout', run: w('Widgets', openWidgetMenu) },
      );
    }
    if (a11y)
      // everything on the accessible toolbar is here too (Switch world and Quick Access are this list itself)
      for (const it of TOOLBAR_ITEMS)
        if (it.id !== 'worlds' && it.id !== 'quick')
          commands.push({
            id: `a11y:${it.id}`,
            group: 'Commands',
            label: `Accessibility: ${it.label}`,
            hint: it.keys?.replace(' Meta+K', ''),
            words: `accessibility screen reader ${it.what} /accessibility ${it.slash}`,
            run: () => runAccessibilityCommand(it.slash),
          });
    commands.push({
      id: 'cmd:mute',
      group: 'Commands',
      label: 'Toggle sound (mute all)',
      hint: 'Alt+Shift+M',
      words: 'sound audio mute unmute',
      run: () => {
        const st = useSettings.getState();
        const next = { ...st.settings, soundMuted: !st.settings.soundMuted };
        st.set(next);
        void engine?.saveSettings(next).catch((e: unknown) => useUi.getState().toast('error', String(e instanceof Error ? e.message : e)));
      },
    });
    return buildQuickItems({
      commands,
      worlds,
      packageCommands,
      sections,
      runSection: (pkg, section, item) => void engine?.runMenuSection(pkg, section, item).catch(() => undefined),
      runPackage: (world, id) => void engine?.runMenuItem(world, id).catch(() => undefined),
      tabs: order.filter((id) => sessions[id]).map((id) => ({ id, name: sessions[id].name })),
      switchTab: (id) => controller?.switchTo(id),
      openWorld: (worldId) => {
        const open = Object.values(useSessions.getState().sessions).find((s) => s.worldId === worldId && s.state !== 'ended');
        if (open) {
          controller?.switchTo(open.id);
          return;
        }
        if (!engine) return;
        void engine
          .connect({ worldId })
          .then((info) => showConnected(engine, info))
          .catch((e: unknown) => useUi.getState().toast('error', String(e instanceof Error ? e.message : e)));
      },
    });
  }, [controller, engine, order, sessions, worlds, packageCommands, sections, logged, a11y]);
}

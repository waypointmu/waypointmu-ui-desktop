import { collectsScriptErrors } from '@common/lib/scriptErrors';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { handleMenuAction } from '@common/state/controller';
import { useControllerRef } from '@common/state/controller-context';
import { useSessions, useUi, useSettings } from '@common/state/stores';
import { NOT_OFFERED, useEditorOffered } from '@common/screens/objectEditor';
import type { Platform } from '@common/lib/platform';
import type { EngineAPI as Engine, MenuEntry, MenuModel, WindowEntry } from '@common/api/types';
import { ownerOf, useMenuModel } from '@common/components/menu/worldMenus';
import { host } from '@common/lib/host';
import { useWindowList, windowTitles } from '@common/components/menu/windowList';
import { useFilesFlag } from '../../files/filesFlag';
import { noted } from '@common/a11y/gate';
import { useA11yOn } from '@common/a11y/store';

export interface MenuItem {
  label: string;
  /** Underlined access key (press the letter inside the open menu). */
  key?: string;
  shortcut?: string;
  action?: string;
  run?: () => void;
  needsSession?: boolean;
  /** a submenu (world menus: Tools > <world> > <package>) */
  children?: Entry[];
  /** the hover text: who owns a package's item */
  hover?: string;
  disabled?: boolean;
  checked?: boolean;
  /** right-click > Remove (a package's items only) */
  remove?: () => void;
}
export type Entry = MenuItem | 'sep';
export interface Menu {
  label: string;
  key: string;
  items: Entry[];
  hover?: string;
}

const exec = (cmd: string) => () => {
  try {
    document.execCommand(cmd);
  } catch {
    /* the webview refused (clipboard access): nothing to do */
  }
};

/** The menus of the Windows and Linux builds (macOS uses the native menu bar). */
export const MENUS: readonly Menu[] = [
  {
    label: 'File',
    key: 'F',
    items: [
      { label: 'New Connection...', key: 'N', shortcut: 'Ctrl+Shift+N', action: 'quick-connect' },
      { label: 'Worlds...', key: 'W', shortcut: 'Ctrl+O', action: 'worlds' },
      {
        label: 'Connection Settings...',
        key: 'C',
        shortcut: 'Alt+Enter',
        action: 'session-settings',
        needsSession: true,
      },
      'sep',
      { label: 'Waypoint Relay...', key: 'a', action: 'squatters' },
      { label: 'Suspend (detach from relays)', key: 'S', shortcut: 'Ctrl+Shift+D', action: 'suspend' },
      { label: 'Resume', key: 'R', shortcut: 'Ctrl+Shift+R', action: 'resume' },
      'sep',
      {
        label: 'Close Session',
        key: 'l',
        shortcut: 'Ctrl+Shift+W',
        action: 'close-session',
        needsSession: true,
      },
      'sep',
      { label: 'Settings...', key: 'e', shortcut: 'Ctrl+,', action: 'settings' },
      'sep',
      { label: 'Exit', key: 'x', shortcut: 'Ctrl+Q', action: 'quit' }, // Windows: Alt+F4 (the window system)
    ],
  },
  {
    label: 'Edit',
    key: 'E',
    items: [
      { label: 'Undo', key: 'U', shortcut: 'Ctrl+Z', action: 'undo' },
      { label: 'Redo', key: 'R', shortcut: 'Ctrl+Shift+Z', action: 'redo' },
      'sep',
      { label: 'Cut', key: 't', shortcut: 'Ctrl+X', run: exec('cut') },
      { label: 'Copy', key: 'C', shortcut: 'Ctrl+C', run: exec('copy') },
      { label: 'Paste', key: 'P', shortcut: 'Ctrl+V', run: exec('paste') },
      { label: 'Select All', key: 'A', shortcut: 'Ctrl+A', run: exec('selectAll') },
    ],
  },
  {
    label: 'View',
    key: 'V',
    items: [
      { label: 'Find...', key: 'F', shortcut: 'Ctrl+Shift+F', action: 'search' },
      { label: 'Object Editor', key: 'O', shortcut: 'Ctrl+E', action: 'editor', needsSession: true },
      { label: 'Script Log...', key: 'S', action: 'scriptlog' },
      'sep',
      { label: 'Next Panel', key: 'N', action: 'winnav-next' },
      { label: 'Previous Panel', key: 'v', action: 'winnav-prev' },
      { label: 'Back to World', key: 'W', action: 'winnav-world' },
      { label: 'Close Panel', key: 'C', action: 'winnav-close' },
      { label: 'Arrange Panel', key: 'A', action: 'winnav-mode' },
    ],
  },
  {
    label: 'Tools',
    key: 'T',
    items: [
      { label: 'Developer Tools', key: 'D', shortcut: 'Ctrl+Alt+I', action: 'devtools' },
      'sep',
      // packages and libraries: what runs in the worlds (View keeps what shows or hides)
      { label: 'Package Manager...', key: 'P', action: 'packages' },
      { label: 'Widget Manager...', key: 'W', action: 'widget-manager' },
      { label: 'Libraries...', key: 'L', action: 'libraries' },
      // flag-gated (files/filesFlag.ts): useMenus drops it while the File Manager is off
      { label: 'File Manager...', key: 'F', action: 'files' },
      'sep',
      { label: 'Report a Bug...', key: 'R', action: 'bugreport' },
    ],
  },
  {
    label: 'Help',
    key: 'H',
    items: [
      { label: 'WaypointMU Help', key: 'H', shortcut: 'F1', action: 'help' },
      'sep',
      { label: 'Diagnostics...', key: 'D', action: 'diagnostics' },
      { label: 'Restart in Safe Mode', key: 'R', action: 'safe-restart' },
      { label: 'Send Diagnostics Log...', key: 'S', action: 'diaglog' },
      { label: 'About WaypointMU', key: 'A', action: 'about' },
    ],
  },
];

/** Asks, then removes: right-click > Remove on a package's item or submenu (25 3.6). */
function remover(engine: Engine | null, world: string, e: MenuEntry): (() => void) | undefined {
  if (!engine) return undefined;
  if (e.command) {
    const c = e.command;
    return () => {
      if (window.confirm(`Remove the menu item "${c.name}" (${ownerOf(e.hover)})?`))
        void engine.removeMenuItem(c.world ?? '', c.id).catch(() => undefined);
    };
  }
  const pkg = firstPackage(e);
  if (pkg === undefined || !world) return undefined;
  return () => {
    if (window.confirm(`Remove the menu items of ${e.hover || e.title}?`))
      void engine.removePackageMenuItems(world, pkg).catch(() => undefined);
  };
}

function firstPackage(e: MenuEntry): string | undefined {
  if (e.command) return e.command.package ?? '';
  for (const c of e.children ?? []) {
    const p = firstPackage(c);
    if (p !== undefined) return p;
  }
  return undefined;
}

/** Model entries as menu items. */
function itemsOf(es: MenuEntry[] | undefined, engine: Engine | null, world: string): Entry[] {
  return (es ?? []).map((e): Entry => {
    if (e.separator) return 'sep';
    if (e.command) {
      const c = e.command;
      return {
        label: c.name,
        shortcut: c.shortcut,
        hover: e.hover,
        disabled: !c.enabled,
        checked: c.checked,
        run: () => void engine?.runMenuItem(c.world ?? '', c.id).catch(() => undefined),
        remove: remover(engine, world, e),
      };
    }
    return {
      label: e.title,
      hover: e.hover,
      children: itemsOf(e.children, engine, world),
      remove: remover(engine, world, e),
    };
  });
}

/**
 * The menus with the world menus of m: app-wide items appended to the menu of their title (no path:
 * Tools), new app-wide menus and the world's own menus before Help, and Tools > <world> at the end
 * of Tools.
 */
export function composeMenus(base: readonly Menu[], m: MenuModel, engine: Engine | null): Menu[] {
  const menus: Menu[] = base.map((x) => ({ ...x, items: [...x.items] }));
  const help = (): number => {
    const i = menus.findIndex((x) => x.label === 'Help');
    return i < 0 ? menus.length : i;
  };
  const tools = menus.find((x) => x.label === 'Tools');
  for (const e of m.app ?? []) {
    if (e.command || e.separator) {
      tools?.items.push(...(tools.items.length ? ['sep' as const] : []), ...itemsOf([e], engine, ''));
      continue;
    }
    const same = menus.find((x) => x.label.toLowerCase() === e.title.toLowerCase());
    if (same) same.items.push('sep', ...itemsOf(e.children, engine, ''));
    else
      menus.splice(help(), 0, {
        label: e.title,
        key: '',
        hover: e.hover,
        items: itemsOf(e.children, engine, ''),
      });
  }
  if (m.tools && tools) {
    tools.items.push('sep', {
      label: m.tools.title,
      hover: m.tools.hover,
      children: (m.tools.children ?? []).map((p): Entry => ({
        label: p.title,
        hover: p.hover,
        children: itemsOf(p.children, engine, m.focus),
        remove: remover(engine, m.focus, p),
      })),
    });
  }
  for (const t of m.top ?? [])
    menus.splice(help(), 0, {
      label: t.title,
      key: '',
      hover: t.hover,
      items: itemsOf(t.children, engine, m.focus),
    });
  return applyProfileMenus(menus);
}

/** applyProfileMenus drops the actions the browser profile hides (desktop-only items). */
function applyProfileMenus(menus: Menu[]): Menu[] {
  const h = host();
  return h?.filterMenus ? (h.filterMenus(menus) as Menu[]) : menus;
}

/**
 * The menus with the Window menu before Help: Next and Previous Window (Ctrl-`, Ctrl-Shift-`), then
 * every window of the app (winlist.go), this one (the main window) checked.
 */
/** The editor's menu item is off, with a hint, while its package does not offer a screen to the foreground world. */
export function gateEditorItems(menus: Menu[], offered: boolean): Menu[] {
  if (offered) return menus;
  const gate = (it: Entry): Entry => (it !== 'sep' && it.action === 'editor' ? { ...it, disabled: true, hover: NOT_OFFERED } : it);
  return menus.map((m) => ({ ...m, items: m.items.map(gate) }));
}

export function withWindowMenu(menus: Menu[], list: WindowEntry[], engine: Engine | null): Menu[] {
  const titles = windowTitles(list);
  const win: Menu = {
    label: 'Window',
    key: 'W',
    items: [
      {
        label: 'Next Window',
        key: 'N',
        shortcut: 'Ctrl+`',
        disabled: list.length < 2,
        run: () => void engine?.cycleWindow(1).catch(() => undefined),
      },
      {
        label: 'Previous Window',
        key: 'P',
        shortcut: 'Ctrl+Shift+`',
        disabled: list.length < 2,
        run: () => void engine?.cycleWindow(-1).catch(() => undefined),
      },
      ...(list.length ? ['sep' as const] : []),
      ...list.map((w, i): MenuItem => ({
        label: titles[i],
        checked: w.id === 'main',
        run: () => void engine?.raiseWindow(w.id).catch(() => undefined),
      })),
    ],
  };
  const out = [...menus];
  const help = out.findIndex((m) => m.label === 'Help');
  out.splice(help < 0 ? out.length : help, 0, win);
  return out;
}

/** A submenu: opens on hover, a click or the right arrow. */
function SubMenu({
  it,
  choose,
  hasSession,
}: {
  it: MenuItem;
  choose(it: MenuItem): void;
  hasSession: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- pointer or key handling delegated to a container whose focusable children carry the semantics; there is a keyboard route (Esc, arrows) for every action here
    <div
      className="mb-subwrap"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' && !open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        } else if (e.key === 'ArrowLeft' && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        title={it.hover}
        onClick={() => setOpen(true)}
        onContextMenu={(e: ReactMouseEvent) => {
          if (!it.remove) return;
          e.preventDefault();
          it.remove();
        }}
      >
        <span className="mb-text">{it.label}</span>
        <span className="mb-key">▸</span>
      </button>
      {open && (
        <div className="mb-drop mb-sub" role="menu" aria-label={it.label}>
          <Items items={it.children ?? []} choose={choose} hasSession={hasSession} />
        </div>
      )}
    </div>
  );
}

export function Items({
  items,
  choose,
  hasSession,
}: {
  items: Entry[];
  choose(it: MenuItem): void;
  hasSession: boolean;
}) {
  return (
    <>
      {items.map((it, i) =>
        it === 'sep' ? (
          <hr key={i} />
        ) : it.children ? (
          <SubMenu key={`${it.label}-${i}`} it={it} choose={choose} hasSession={hasSession} />
        ) : (
          <button
            key={`${it.label}-${i}`}
            type="button"
            role={it.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={it.checked === undefined ? undefined : it.checked}
            title={it.hover}
            disabled={!!it.disabled || (!!it.needsSession && !hasSession)}
            onClick={() => choose(it)}
            onContextMenu={(e: ReactMouseEvent) => {
              if (!it.remove) return;
              e.preventDefault();
              it.remove();
            }}
          >
            <span className="mb-text">
              {it.checked ? '✓ ' : ''}
              {it.label}
            </span>
            {it.shortcut && <span className="mb-key">{it.shortcut}</span>}
          </button>
        ),
      )}
    </>
  );
}

/**
 * An in-window menu bar in the style of the platform ('windows' or 'linux'): drawn by the page so it
 * looks the same everywhere and can be themed. Click, hover while open, arrow keys, Enter, Escape,
 * access keys and Alt+letter all work.
 */
/** The menus of the in-window menu bar, composed from the world menus and the window list (shared by the bar and the header's dropdown). */
/** View > Script Log is offered only while script errors are collected (Preferences > Scripting > Errors). */
function gateScriptLog(menus: Menu[], collected: boolean): Menu[] {
  if (collected) return menus;
  return menus.map((m) => ({ ...m, items: m.items.filter((it) => it === 'sep' || it.action !== 'scriptlog') }));
}

/** The File Manager entry is there only while the flag is on. */
export function gateFiles(menus: Menu[], on: boolean): Menu[] {
  if (on) return menus;
  return menus.map((m) => ({ ...m, items: m.items.filter((i) => i === 'sep' || i.action !== 'files') }));
}

/** Accessibility mode: entries it has switched off say so in their label (choosing one explains, handleMenuAction). */
export function noteUnavailable(menus: Menu[]): Menu[] {
  return menus.map((m) => ({
    ...m,
    items: m.items.map((it) => (it === 'sep' || !it.action ? it : { ...it, label: noted(it.label, it.action) })),
  }));
}

export function useMenus(): Menu[] {
  const a11y = useA11yOn();
  const logged = useSettings((s) => collectsScriptErrors(s.settings));
  const engine = useUi((s) => s.engine);
  const editorOffered = useEditorOffered();
  const filesOn = useFilesFlag((s) => s.enabled);
  const model = useMenuModel();
  const windows = useWindowList();
  return useMemo(
    () => {
      const menus = gateFiles(
        gateScriptLog(
          gateEditorItems(withWindowMenu(composeMenus(MENUS, model, engine), windows, engine), editorOffered),
          logged,
        ),
        filesOn,
      );
      return a11y ? noteUnavailable(menus) : menus;
    },
    [model, windows, engine, editorOffered, logged, filesOn, a11y],
  );
}

/** Optional hooks for a host that shows the bar only when asked (the desktop header, components/chrome). */
export interface MenuBarExtras {
  /** Open this menu (by index) when the bar appears or the value changes. */
  openMenu?: { index: number; n: number } | null;
  /** An item was chosen or the last menu closed with Escape. */
  onDone?(): void;
}

export function MenuBar({ platform, openMenu, onDone }: { platform: Exclude<Platform, 'mac'> } & MenuBarExtras) {
  const controller = useControllerRef();
  const hasSession = useSessions((s) => s.order.length > 0);
  const menus = useMenus();
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const diagAvailable = useUi((s) => s.diagAvailable); // false in a build with diagnostics compiled out
  useEffect(() => {
    if (openMenu) setOpen(openMenu.index);
  }, [openMenu]);

  useEffect(() => {
    if (open === null) return;
    const away = (e: MouseEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [open]);

  // Alt+letter opens a menu (Alt alone is left to the window system)
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.key.length !== 1) return;
      const i = menus.findIndex((m) => m.key.toLowerCase() === e.key.toLowerCase());
      if (i < 0) return;
      e.preventDefault();
      setOpen(i);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menus]);

  useEffect(() => {
    if (open !== null)
      root.current?.querySelector<HTMLButtonElement>('.mb-drop button:not(:disabled)')?.focus();
  }, [open]);

  const choose = (it: MenuItem): void => {
    setOpen(null);
    onDone?.();
    if (it.run) it.run();
    else if (it.action && controller) handleMenuAction(it.action, controller);
  };

  const onKey = (e: KeyboardEvent): void => {
    if (open === null) return;
    const btns = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('.mb-drop button:not(:disabled)') ?? []),
    ];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(null);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setOpen((open + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length);
    } else if (e.key.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const m = menus[open].items.find(
        (x): x is MenuItem => x !== 'sep' && !x.children && x.key?.toLowerCase() === e.key.toLowerCase(),
      );
      if (m && !(m.needsSession && !hasSession)) {
        e.preventDefault();
        choose(m);
      }
    }
  };

  return (
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- focus is managed by the owner (roving tabindex or aria-activedescendant); the element is a composite container
    <div
      ref={root}
      className={`menubar ${platform}`}
      role="menubar"
      aria-label="Application menu"
      onKeyDown={onKey}
    >
      {menus.map((m, mi) => (
        <div key={m.label} className="mb-menu">
          <button
            type="button"
            role="menuitem"
            aria-label={m.label}
            aria-haspopup="menu"
            aria-expanded={open === mi}
            title={m.hover}
            className={open === mi ? 'mb-top on' : 'mb-top'}
            onClick={() => setOpen(open === mi ? null : mi)}
            onMouseEnter={() => open !== null && setOpen(mi)}
          >
            <span className="mb-label">
              {m.label.split('').map((c, i) => (c === m.key && i === 0 ? <u key={i}>{c}</u> : c))}
            </span>
          </button>
          {open === mi && (
            <div className="mb-drop" role="menu" aria-label={m.label}>
              <Items
                items={m.items.filter((it) => it === 'sep' || it.action !== 'diaglog' || diagAvailable)}
                choose={choose}
                hasSession={hasSession}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

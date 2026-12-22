import { useEffect, useRef, useState } from 'react';
import { useCallback } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { openHelp } from '@common/help/command';
import { detectPlatform } from '@common/lib/platform';
import { isTitleBarDrag, titleBarDoubleClick, titleBarMenu, useTitleBar } from '@common/lib/titlebar';
import { OBJECT_EDITOR, fgHasModule } from '@common/lib/modules';
import { toggleObjectEditor, useEditorOffered } from '@common/screens/objectEditor';
import { useSessions, useUi } from '@common/state/stores';
import { GlobalMuteButton } from '@common/components/SoundButtons';
import { MenuBar, useMenus } from '../menu/MenuBar';
import { TabBar } from '@common/components/tabs/TabBar';
import { WindowControls } from '../window/WindowControls';
import { MenuDropdown, MacPopover } from './AppMenu';
import { QuickPalette } from './QuickPalette';
import { useQuickItems } from './useQuickItems';
import { useA11yOn } from '@common/a11y/store';
import { EditorIcon, GearIcon, GlobeIcon, HelpIcon, LogoIcon, SearchIcon } from '@common/components/icons';
import { useChromePrefs } from './prefs';
import { LayoutToolButton } from '@common/widgets/LayoutButton';
import { AddWidgetButton } from '@common/widgets/AddWidgetButton';
import { StatusPill } from './StatusPill';
import { SlotRow } from '@common/slots/SlotRow';
import './chrome.css';

/**
 * The desktop's single-row header (docs/desktop-header.md): the WaypointMU pill, the world tabs as
 * pills, and the tools. In the integrated title bar mode the row IS the title bar (macOS: room for
 * the traffic lights; Windows and Linux: our own window buttons); in themed and system modes it sits
 * under the system's title bar. Mounted by App.tsx on the desktop only: the browser build has its
 * own header (waypointmu-web) and never reaches this file.
 */
export function DesktopHeader() {
  const tb = useTitleBar();
  const platform = detectPlatform();
  const mac = platform === 'mac';
  const view = useUi((s) => s.view);
  const editorOffered = useEditorOffered();
  const canEdit = useSessions(fgHasModule(OBJECT_EDITOR)) && editorOffered;
  const fgWorld = useSessions((s) => (s.fg && s.sessions[s.fg] ? s.fg : ''));
  const always = useChromePrefs((s) => s.alwaysMenuBar);
  const menus = useMenus();
  const [menuOpen, setMenuOpen] = useState(false);
  const [bar, setBar] = useState<{ index: number; n: number } | null>(null);
  const [barShown, setBarShown] = useState(false);
  const a11y = useA11yOn();
  const [quick, setQuick] = useState(false);
  const quickItems = useQuickItems(quick);
  const closeQuick = useCallback(() => setQuick(false), []);
  const touchOnly = typeof window.matchMedia === 'function' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const hint = mac ? '⌘K' : 'Ctrl K';
  const wrap = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const integrated = tb.known && tb.mode === 'integrated';
  const frameless = integrated && tb.os !== 'darwin';
  const lights = integrated && tb.os === 'darwin';
  const showBar = !mac && (always || barShown);

  // the pill's menu closes on a click elsewhere and on Escape
  useEffect(() => {
    if (!menuOpen) return undefined;
    const away = (e: MouseEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        wrap.current?.querySelector<HTMLButtonElement>('.dh-brand')?.focus();
      }
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);

  // Cmd+K (macOS) / Ctrl+K opens Quick access. In the input line Ctrl+K stays kill-to-end (the terminal-style
  // editing keys); Cmd+K there is free. Not over another dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'k' || e.shiftKey || e.altKey) return;
      if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return;
      if (!mac && (e.target as HTMLElement | null)?.closest?.('.inputline')) return;
      if (useUi.getState().dialog) return;
      e.preventDefault();
      setMenuOpen(false);
      setQuick((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mac]);

  // Accessibility mode's toolbar (and /accessibility worlds, quick) ask for Quick Access
  useEffect(() => {
    const open = (e: Event): void => {
      (e as CustomEvent<{ handled: boolean }>).detail.handled = true;
      setMenuOpen(false);
      setQuick(true);
    };
    window.addEventListener('wpmu:quick-access', open);
    return () => window.removeEventListener('wpmu:quick-access', open);
  }, []);

  // Windows and Linux: Alt alone shows the classic bar, Alt+letter opens that menu in it, Escape hides it
  useEffect(() => {
    if (mac) return undefined;
    let altAlone = false;
    const down = (e: KeyboardEvent): void => {
      if (e.key === 'Alt') {
        altAlone = !e.repeat && !e.ctrlKey && !e.metaKey && !e.shiftKey;
        return;
      }
      altAlone = false;
      if (e.key === 'Escape' && barShown && !always && !barRef.current?.querySelector('.mb-drop')) {
        setBarShown(false);
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.key.length !== 1) return;
      const i = menus.findIndex((m) => m.key.toLowerCase() === e.key.toLowerCase());
      if (i < 0) return;
      e.preventDefault();
      setMenuOpen(false);
      setBarShown(true);
      setBar({ index: i, n: Date.now() });
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key !== 'Alt' || !altAlone) return;
      altAlone = false;
      if (useUi.getState().dialog) return;
      setMenuOpen(false);
      setBarShown((v) => !v);
      setBar(null);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [mac, menus, barShown, always]);
  useEffect(() => {
    if (!barShown || always) return undefined;
    const away = (e: MouseEvent): void => {
      if (!barRef.current?.contains(e.target as Node)) setBarShown(false);
    };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [barShown, always]);

  // an empty part of the title bar: double-click does what the system does; right-click (Windows) opens the system menu
  const onDouble = (e: ReactMouseEvent): void => {
    if (integrated && isTitleBarDrag(e.target as Element)) titleBarDoubleClick();
  };
  const onMenu = (e: ReactMouseEvent): void => {
    if (tb.os !== 'windows' || !integrated || !isTitleBarDrag(e.target as Element)) return;
    e.preventDefault();
    titleBarMenu();
  };
  const act = (d: 'worlds' | 'settings'): void => useUi.getState().openDialog(d);

  const cls = ['dh-row', integrated ? 'dh-integrated' : 'dh-under', lights ? 'dh-lights' : '', frameless ? 'dh-frameless' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <header className={cls} onDoubleClick={onDouble} onContextMenu={onMenu}>
      <div className="dh-main">
        {tb.known && frameless && tb.buttons === 'left' && <WindowControls />}
        <span className="dh-menuwrap" ref={wrap}>
          <button
            type="button"
            className="dh-brand"
            aria-label="Main menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => {
              setBarShown(false);
              setMenuOpen((v) => !v);
            }}
          >
            <LogoIcon className="dh-mark" />
            <span className="dh-brand-name">WaypointMU</span>
            <span className="dh-chev" aria-hidden="true">
              ▾
            </span>
          </button>
          {menuOpen && (mac ? <MacPopover close={() => setMenuOpen(false)} /> : <MenuDropdown close={() => setMenuOpen(false)} />)}
        </span>

        <button
          type="button"
          className="dh-quick"
          aria-label="Quick access"
          title={`Quick access to commands and worlds (${hint})`}
          onClick={() => setQuick(true)}
        >
          <SearchIcon />
          <span className="dh-quick-text">Quick</span>
          {!touchOnly && <kbd>{hint}</kbd>}
        </button>

        {view === 'terminal' && (
          <div className="dh-track">
            <TabBar variant="header" />
          </div>
        )}
        <span className="dh-grow" />

        <button type="button" className="dh-worlds" onClick={() => act('worlds')} title="Worlds (Ctrl-O)">
          <GlobeIcon />
          <span>Worlds</span>
        </button>
        {!a11y && (canEdit || view === 'screen') && (
          <button
            type="button"
            className={`dh-tool${view === 'screen' ? ' is-active' : ''}`}
            aria-label="Object Editor"
            title="Object Editor (Cmd+E)"
            onClick={() => toggleObjectEditor()}
          >
            <EditorIcon />
            <span>Object Editor</span>
          </button>
        )}
        <GlobalMuteButton header />
        {fgWorld && <SlotRow session={fgWorld} slot="header.right" className="dh-slot" />}
        <button
          type="button"
          className="dh-icon"
          aria-label="Search scrollback"
          title={`Search scrollback (${mac ? '⌘F' : 'Ctrl+Shift+F'})`}
          onClick={() => useUi.getState().setSearch(true)}
        >
          <SearchIcon />
        </button>
        {!a11y && <AddWidgetButton />}
        {!a11y && <LayoutToolButton />}
        <button type="button" className="dh-icon" aria-label="Settings" title={`Settings (${mac ? '⌘,' : 'Ctrl+,'})`} onClick={() => act('settings')}>
          <GearIcon />
        </button>
        <button type="button" className="dh-icon" aria-label="Help" title="Help (F1)" onClick={() => openHelp()}>
          <HelpIcon />
        </button>
        <StatusPill />
        {tb.known && frameless && tb.buttons !== 'left' && <WindowControls />}
      </div>
      {quick && <QuickPalette items={quickItems} onClose={closeQuick} />}
      {showBar && (
        <div ref={barRef} className={`dh-barwrap ${always ? 'flow' : 'overlay'}`}>
          <MenuBar platform={platform as 'windows' | 'linux'} openMenu={bar} onDone={() => setBarShown(false)} />
        </div>
      )}
    </header>
  );
}

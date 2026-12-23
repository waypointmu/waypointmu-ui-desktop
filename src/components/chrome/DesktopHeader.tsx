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
import { MenuDropdown } from './AppMenu';
import { MacLauncherExtras } from './MacLauncherExtras';
import { Launcher } from '@common/components/chrome/Launcher';
import { ChromeToolbar } from '@common/components/chrome/Toolbar';
import { useCommands } from '@common/components/chrome/commands';
import { runChromeCmd } from '@common/components/chrome/runCommand';
import { desktopEnvOf, resolveMenuStyle, useMenuStylePref, useWindowWidth, widthClassOf } from '@common/components/chrome/chromeStyle';
import { useFilesFlag } from '../../files/filesFlag';
import { useControllerRef } from '@common/state/controller-context';
import { QuickPalette } from './QuickPalette';
import { useQuickItems } from './useQuickItems';
import { useA11yOn } from '@common/a11y/store';
import { EditorIcon, GearIcon, GlobeIcon, HelpIcon, LogoIcon, MenuIcon, SearchIcon } from '@common/components/icons';
import { LayoutToolButton } from '@common/widgets/LayoutButton';
import { AddWidgetButton } from '@common/widgets/AddWidgetButton';
import { StatusPill } from './StatusPill';
import { SlotRow } from '@common/slots/SlotRow';
import './chrome.css';

/**
 * The desktop's header (docs/platform-chrome.md). macOS keeps the single row (the WaypointMU
 * button, Quick, Home and the world pills, the tools) under the native menu bar. Windows and Linux
 * have two rows below the title strip: the toolbar row (the brand button, Worlds, Quick, then the
 * registry's labelled buttons folding into » from the right) and the session row (Home, the world
 * pills, +, Object Editor, the status pill). The title strip carries the menu bar (Windows, KDE:
 * Alt mnemonics and F10, folding into the hamburger below 720 px) or, with no menu bar (GNOME, the
 * Hamburger setting), the hamburger sits at the right end of the toolbar row. In the integrated
 * title bar mode the strip (or, without a menu bar, the toolbar row) is the title bar and carries the
 * window buttons; in themed and system modes the header sits under the system's title bar. The brand
 * button opens the shared launcher everywhere. Mounted by App.tsx on the desktop only.
 */
export function DesktopHeader() {
  const tb = useTitleBar();
  const platform = detectPlatform();
  const mac = platform === 'mac';
  const view = useUi((s) => s.view);
  const editorOffered = useEditorOffered();
  const canEdit = useSessions(fgHasModule(OBJECT_EDITOR)) && editorOffered;
  const fgWorld = useSessions((s) => (s.fg && s.sessions[s.fg] ? s.fg : ''));
  const controller = useControllerRef();
  const filesOn = useFilesFlag((s) => s.enabled);
  const commands = useCommands(filesOn);
  const stylePref = useMenuStylePref((s) => s.pref);
  const width = useWindowWidth();
  const style = resolveMenuStyle(stylePref, platform, desktopEnvOf(tb.desktop), width);
  const widthClass = widthClassOf(width);
  const menus = useMenus();
  const [menuOpen, setMenuOpen] = useState(false); // the launcher
  const [hamburger, setHamburger] = useState<{ index: number | null; n: number } | null>(null);
  const [bar, setBar] = useState<{ index: number; n: number } | null>(null);
  const a11y = useA11yOn();
  const [quick, setQuick] = useState(false);
  const quickItems = useQuickItems(quick);
  const closeQuick = useCallback(() => setQuick(false), []);
  const touchOnly = typeof window.matchMedia === 'function' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const hint = mac ? '⌘K' : 'Ctrl K';
  const wrap = useRef<HTMLSpanElement>(null);
  const hamWrap = useRef<HTMLSpanElement>(null);

  const integrated = tb.known && tb.mode === 'integrated';
  const frameless = integrated && tb.os !== 'darwin';
  const lights = integrated && tb.os === 'darwin';
  const showBar = !mac && style === 'menubar';
  const showHamburger = !mac && style === 'hamburger';
  // the window buttons live in the menu strip, or in the toolbar row when there is no strip
  const controlsInStrip = showBar;

  // tell the engine how the chrome looks (wpmu.ui.chrome.info)
  const engine = useUi((s) => s.engine);
  useEffect(() => {
    void engine
      ?.setChromeInfo?.({
        platform,
        titleBar: tb.known ? tb.mode : 'system',
        menuStyle: style,
        widthClass,
        launcher: true,
      })
      ?.catch(() => undefined);
  }, [engine, platform, tb.known, tb.mode, style, widthClass]);

  // the launcher and the hamburger close on a click elsewhere and on Escape
  useEffect(() => {
    if (!menuOpen && !hamburger) return undefined;
    const away = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (menuOpen && !wrap.current?.contains(t)) setMenuOpen(false);
      if (hamburger && !hamWrap.current?.contains(t)) setHamburger(null);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (menuOpen) {
        setMenuOpen(false);
        wrap.current?.querySelector<HTMLButtonElement>('.dh-brand')?.focus();
      } else if (hamburger) {
        setHamburger(null);
        hamWrap.current?.querySelector<HTMLButtonElement>('.dh-ham')?.focus();
      }
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [menuOpen, hamburger]);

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

  // Windows and Linux: F10 and Alt+letter open the menus (the menu bar, or the hamburger's list when there is no bar)
  useEffect(() => {
    if (mac) return undefined;
    const down = (e: KeyboardEvent): void => {
      const f10 = e.key === 'F10' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
      const alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.length === 1;
      if (!f10 && !alt) return;
      const i = f10 ? 0 : menus.findIndex((m) => m.key.toLowerCase() === e.key.toLowerCase());
      if (i < 0) return;
      if (useUi.getState().dialog) return;
      e.preventDefault();
      setMenuOpen(false);
      if (style === 'menubar') setBar({ index: i, n: Date.now() });
      else setHamburger({ index: i, n: Date.now() });
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [mac, menus, style]);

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

  const cls = [
    'dh-row',
    mac ? 'dh-mac' : 'dh-two',
    integrated ? 'dh-integrated' : 'dh-under',
    lights ? 'dh-lights' : '',
    frameless ? 'dh-frameless' : '',
    `dh-w-${widthClass}`,
  ]
    .filter(Boolean)
    .join(' ');

  const brand = (
    <span className="dh-menuwrap" ref={wrap}>
      <button
        type="button"
        className="dh-brand"
        aria-label="Main menu"
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        onClick={() => {
          setHamburger(null);
          setMenuOpen((v) => !v);
        }}
      >
        <LogoIcon className="dh-mark" />
        <span className="dh-brand-name">WaypointMU</span>
        <span className="dh-chev" aria-hidden="true">
          ▾
        </span>
      </button>
      {menuOpen && <Launcher onClose={() => setMenuOpen(false)} extra={mac ? <MacLauncherExtras close={() => setMenuOpen(false)} /> : undefined} />}
    </span>
  );
  const quickPill = (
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
  );
  const worldsBtn = (
    <button type="button" className="dh-worlds" onClick={() => act('worlds')} title="Worlds (Ctrl-O)">
      <GlobeIcon />
      <span>Worlds</span>
    </button>
  );
  const objectEditor =
    !a11y && (canEdit || view === 'screen') ? (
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
    ) : null;
  const controls = tb.known && frameless ? <WindowControls /> : null;
  const controlsLeft = tb.known && frameless && tb.buttons === 'left';

  if (mac) {
    return (
      <header className={cls} onDoubleClick={onDouble} onContextMenu={onMenu}>
        <div className="dh-main">
          {brand}
          {quickPill}
          {view === 'terminal' && (
            <div className="dh-track">
              <TabBar variant="header" />
            </div>
          )}
          <span className="dh-grow" />
          {worldsBtn}
          {objectEditor}
          <GlobalMuteButton header />
          {fgWorld && <SlotRow session={fgWorld} slot="header.right" className="dh-slot" />}
          <button
            type="button"
            className="dh-icon"
            aria-label="Search scrollback"
            title="Search scrollback (⌘F)"
            onClick={() => useUi.getState().setSearch(true)}
          >
            <SearchIcon />
          </button>
          {!a11y && <AddWidgetButton />}
          {!a11y && <LayoutToolButton />}
          <button type="button" className="dh-icon" aria-label="Settings" title="Settings (⌘,)" onClick={() => act('settings')}>
            <GearIcon />
          </button>
          <button type="button" className="dh-icon" aria-label="Help" title="Help (F1)" onClick={() => openHelp()}>
            <HelpIcon />
          </button>
          <StatusPill />
        </div>
        {quick && <QuickPalette items={quickItems} onClose={closeQuick} />}
      </header>
    );
  }

  const hamburgerBtn = showHamburger ? (
    <span className="dh-menuwrap dh-hamwrap" ref={hamWrap}>
      <button
        type="button"
        className="dh-icon dh-ham"
        aria-label="Menu"
        title="Menu (F10)"
        aria-haspopup="menu"
        aria-expanded={!!hamburger}
        onClick={() => {
          setMenuOpen(false);
          setHamburger((v) => (v ? null : { index: null, n: Date.now() }));
        }}
      >
        <MenuIcon />
      </button>
      {hamburger && <MenuDropdown key={hamburger.n} close={() => setHamburger(null)} initialOpen={hamburger.index} />}
    </span>
  ) : null;

  // the narrow width class folds the labels into icons-only buttons
  const toolbar = (
    <ChromeToolbar
      iconOnly={widthClass === 'narrow'}
      lead={
        <>
          {brand}
          {worldsBtn}
          {quickPill}
        </>
      }
      commands={commands.toolbar}
      onRun={(c) => runChromeCmd(c, controller)}
      trail={
        <>
          {hamburgerBtn}
          {!controlsInStrip && controls}
        </>
      }
    />
  );

  return (
    <header className={cls} onDoubleClick={onDouble} onContextMenu={onMenu}>
      {showBar && (
        <div className="dh-main dh-strip">
          {controlsLeft && controls}
          <MenuBar platform={platform as 'windows' | 'linux'} openMenu={bar} onDone={() => setBar(null)} />
          <span className="dh-grow" />
          {!controlsLeft && controls}
        </div>
      )}
      <div className="dh-main dh-toolrow">{toolbar}</div>
      <div className="dh-main dh-sessionrow">
        {view === 'terminal' && (
          <div className="dh-track">
            <TabBar variant="header" />
          </div>
        )}
        <span className="dh-grow" />
        {objectEditor}
        <GlobalMuteButton header />
        {fgWorld && <SlotRow session={fgWorld} slot="header.right" className="dh-slot" />}
        <button
          type="button"
          className="dh-icon"
          aria-label="Search scrollback"
          title="Search scrollback (Ctrl+Shift+F)"
          onClick={() => useUi.getState().setSearch(true)}
        >
          <SearchIcon />
        </button>
        <StatusPill />
      </div>
      {quick && <QuickPalette items={quickItems} onClose={closeQuick} />}
    </header>
  );
}

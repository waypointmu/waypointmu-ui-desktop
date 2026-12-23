import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { handleMenuAction } from '@common/state/controller';
import { useControllerRef } from '@common/state/controller-context';
import { useSessions, useUi } from '@common/state/stores';
import type { MenuSection, MenuSectionItem } from '@common/api/types';
import { useMenuSections } from '@common/components/menu/menuSections';
import { Items, useMenus } from '../menu/MenuBar';
import type { MenuItem } from '../menu/MenuBar';
import { useMenuStylePref } from '@common/components/chrome/chromeStyle';

/** Focus the first (or n-th) enabled button of a container. */
function buttons(root: HTMLElement | null, sel: string): HTMLButtonElement[] {
  return [...(root?.querySelectorAll<HTMLButtonElement>(`${sel} button:not(:disabled)`) ?? [])];
}

/**
 * The sections client-level extensions own (wpmu.ui.menu.section.set): a heading, the entries (a
 * checkmark on the one in effect), and the fixed actions under a separator. Every entry is a plain
 * menu button, so the menu's own arrow keys reach it. A section with nothing in it is not drawn.
 */
export function ContributedSections({ close }: { close(): void }) {
  const engine = useUi((s) => s.engine);
  const sections = useMenuSections();
  const run = (s: MenuSection, id: string): void => {
    close();
    void engine
      ?.runMenuSection(s.package, s.id, id)
      .catch((e: unknown) => useUi.getState().toast('error', String(e instanceof Error ? e.message : e)));
  };
  const entry = (s: MenuSection, it: MenuSectionItem) => (
    <button
      key={it.id}
      type="button"
      role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={it.checked === undefined ? undefined : it.checked}
      onClick={() => run(s, it.id)}
    >
      <span className="dh-check" aria-hidden="true">{it.checked ? '✓' : ''}</span>
      {it.label}
      {it.hint && <span className="dh-key">{it.hint}</span>}
    </button>
  );
  return (
    <>
      {sections
        .filter((s) => s.items.length + s.footer.length > 0)
        .map((s) => (
          <div key={`${s.package}/${s.id}`} role="group" aria-label={s.title} className="dh-pop-sec">
            <div className="dh-pop-h">{s.title}</div>
            {s.items.map((it) => entry(s, it))}
            {s.items.length > 0 && s.footer.length > 0 && <hr />}
            {s.footer.map((it) => entry(s, it))}
            <hr />
          </div>
        ))}
    </>
  );
}

/**
 * Windows and Linux: the existing menu structure (MenuBar's model: File, Edit, View, Tools, the world
 * menus, Window, Help) as a dropdown: the menu names in a column, the open one's items beside it.
 * Arrow keys, Enter, Escape and the access keys (the underlined letter) work; "Always show the menu
 * bar" is the last entry.
 */
export function MenuDropdown({ close, initialOpen = null }: { close(): void; initialOpen?: number | null }) {
  const controller = useControllerRef();
  const menus = useMenus();
  const hasSession = useSessions((s) => s.order.length > 0);
  const diagAvailable = useUi((s) => s.diagAvailable);
  const stylePref = useMenuStylePref((s) => s.pref);
  const [open, setOpen] = useState<number | null>(initialOpen);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => buttons(root.current, '.dh-menus')[0]?.focus(), []);
  useEffect(() => {
    if (open !== null) buttons(root.current, '.mb-drop')[0]?.focus();
  }, [open]);

  const choose = (it: MenuItem): void => {
    close();
    if (it.run) it.run();
    else if (it.action && controller) handleMenuAction(it.action, controller);
  };
  const onKey = (e: KeyboardEvent): void => {
    const inDrop = !!(e.target as HTMLElement).closest('.mb-drop');
    const col = buttons(root.current, inDrop ? '.mb-drop' : '.dh-menus');
    const i = col.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      col[(i + (e.key === 'ArrowDown' ? 1 : -1) + col.length) % col.length]?.focus();
    } else if (e.key === 'ArrowRight' && !inDrop && open !== null) {
      e.preventDefault();
      buttons(root.current, '.mb-drop')[0]?.focus();
    } else if (e.key === 'ArrowLeft' && inDrop) {
      e.preventDefault();
      buttons(root.current, '.dh-menus')[open ?? 0]?.focus();
    } else if (e.key.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (inDrop && open !== null) {
        const m = menus[open].items.find(
          (x): x is MenuItem => x !== 'sep' && !x.children && x.key?.toLowerCase() === k,
        );
        if (m && !(m.needsSession && !hasSession)) {
          e.preventDefault();
          choose(m);
        }
      } else {
        const mi = menus.findIndex((m) => m.key.toLowerCase() === k);
        if (mi >= 0) {
          e.preventDefault();
          setOpen(mi);
        }
      }
    }
  };
  return (
    <div ref={root} className="dh-dd menubar wp-noscrollbar" role="menu" tabIndex={-1} aria-label="Application menu" onKeyDown={onKey}>
      <div className="dh-menus">
        {menus.map((m, mi) => (
          <button
            key={m.label}
            type="button"
            role="menuitem"
            aria-label={m.label}
            aria-haspopup="menu"
            aria-expanded={open === mi}
            title={m.hover}
            className={open === mi ? 'on' : ''}
            onClick={() => setOpen(mi)}
            onMouseEnter={() => setOpen(mi)}
          >
            <span className="mb-text">{m.label.split('').map((c, i) => (c === m.key && i === 0 ? <u key={i}>{c}</u> : c))}</span>
            <span className="mb-key">▸</span>
          </button>
        ))}
        <ContributedSections close={close} />
        <hr />
        <div role="group" aria-label="Menu style" className="dh-pop-sec">
          <div className="dh-pop-h">Menu style</div>
          {(['auto', 'menubar', 'hamburger'] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="menuitemradio"
              aria-checked={stylePref === p}
              onClick={() => {
                useMenuStylePref.getState().setPref(p);
                close();
              }}
            >
              <span className="mb-text">
                {stylePref === p ? '✓ ' : ''}
                {p === 'auto' ? 'Auto' : p === 'menubar' ? 'Menu bar' : 'Hamburger'}
              </span>
            </button>
          ))}
        </div>
      </div>
      {open !== null && (
        <div className="mb-drop dh-dd-drop" role="menu" aria-label={menus[open].label}>
          <Items
            items={menus[open].items.filter((it) => it === 'sep' || it.action !== 'diaglog' || diagAvailable)}
            choose={choose}
            hasSession={hasSession}
          />
        </div>
      )}
    </div>
  );
}

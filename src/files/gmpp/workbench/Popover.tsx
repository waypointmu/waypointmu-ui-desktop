// SPDX-License-Identifier: GPL-3.0-or-later
//
// A popover that is never clipped: its box is a child of <body> (a portal) with position: fixed, placed from the
// button's rectangle, flipped above the button when there is no room below and shifted back into the window, with a
// z-index above every pane and dialog. Escape or a click elsewhere closes it and gives the focus back.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const GAP = 4;
const MARGIN = 8;

/** Where a box of this size goes for an anchor: below it, flipped above when there is no room, shifted into the window. */
export function place(anchor: { left: number; right: number; top: number; bottom: number }, box: { width: number; height: number }, win: { width: number; height: number }): { left: number; top: number } {
  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - box.height;
  const fitsBelow = below + box.height + MARGIN <= win.height;
  const top = fitsBelow || above < MARGIN ? Math.max(MARGIN, Math.min(below, win.height - box.height - MARGIN)) : above;
  // aligned to the button's right edge, as a menu at the end of a bar opens leftwards
  const left = Math.max(MARGIN, Math.min(anchor.right - box.width, win.width - box.width - MARGIN));
  return { left, top };
}

export function Popover({ label, button, children, buttonLabel, role, selected, className, tip, menu }: { /** the box is a menu of role=menuitem children: arrow keys move through it and the first item takes the focus */ menu?: boolean; /** the hover tip, when it says more than the label */ tip?: string; label: string; button: ReactNode; buttonLabel?: string; children: ReactNode; /** the trigger's role: a tab among tabs */ role?: 'tab'; selected?: boolean; /** classes of the trigger */ className?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const a = trigger.current?.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    if (a && b) setPos(place(a, { width: b.width, height: b.height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [open, children]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event): void => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    const close = (): void => setOpen(false);
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  useEffect(() => {
    if (open && menu && pos) box.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [open, menu, pos]);
  const shut = (): void => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <>
      <button ref={trigger} type="button" className={className} role={role} aria-selected={role === 'tab' ? !!selected : undefined} tabIndex={role === 'tab' && !selected ? -1 : undefined} aria-label={buttonLabel ?? label} title={tip ?? buttonLabel ?? label} aria-haspopup={menu ? 'menu' : 'true'} aria-expanded={open} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open &&
        createPortal(
          <div
            ref={box}
            className="wbt-pop-box"
            role={menu ? 'menu' : 'group'}
            aria-label={label}
            data-popover=""
            style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                shut();
              } else if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
                const at = items.indexOf(document.activeElement as HTMLElement);
                e.preventDefault();
                const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items[to]?.focus();
              }
            }}
            onClick={(e) => (e.target as HTMLElement).closest('button[data-close]') && setOpen(false)}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

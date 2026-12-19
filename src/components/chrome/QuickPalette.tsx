import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { filterQuick, loadRecent, pushRecent } from './quickItems';
import type { QuickItem } from './quickItems';

/**
 * The Quick access dialog (Cmd/Ctrl+K): an input and a grouped list. Arrow keys move, Enter runs,
 * Escape closes, a click runs. Presentational: the items and their handlers come from the header.
 */
export function QuickPalette({ items, onClose }: { items: QuickItem[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [recent] = useState(loadRecent);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const recentIds = q.trim() ? [] : recent;
  const shown = useMemo(() => filterQuick(items, q, recent), [items, q, recent]);

  const uid = useId();
  const listId = `${uid}-list`;
  const optId = (i: number): string => `${uid}-opt-${i}`;
  // the way back: where the focus was when the palette opened (the input line when that is gone)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (prev && prev.isConnected) prev.focus();
      else document.querySelector<HTMLElement>('.inputline textarea, .inputline input')?.focus();
    };
  }, []);
  useEffect(() => {
    list.current?.querySelector('.sel')?.scrollIntoView?.({ block: 'nearest' });
  }, [sel]);

  const run = (it?: QuickItem): void => {
    if (!it) return;
    pushRecent(it.id);
    onClose();
    it.run();
  };
  const heading = (i: number): string | null => {
    const it = shown[i];
    const rec = recentIds.includes(it.id);
    const cur = rec ? 'Recent' : it.group;
    if (i === 0) return cur;
    const p = shown[i - 1];
    const prev = recentIds.includes(p.id) ? 'Recent' : p.group;
    return prev === cur ? null : cur;
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- pointer or key handling delegated to a container whose focusable children carry the semantics; there is a keyboard route (Esc, arrows) for every action here
    <div className="dh-qp-scrim" onMouseDown={onClose}>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- key handling for a composite widget (dialog, region, toolbar, splitter); focus stays on its children and this only implements the pattern keys */}
      <div
        className="dh-qp"
        role="dialog"
        aria-modal="true"
        aria-label="Quick access"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // a combobox is the one stop in the dialog: Tab stays in it (the options are reached by the arrow keys)
          if (e.key === 'Tab') {
            e.preventDefault();
            input.current?.focus();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown[sel] ? optId(sel) : undefined}
          aria-label="Quick access search"
          value={q}
          placeholder="Quick access: a command or a world…"
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((v) => Math.min(v + 1, shown.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((v) => Math.max(v - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(shown[sel]);
            }
          }}
        />
        <ul ref={list} id={listId} role="listbox" aria-label="Results">
          {shown.map((it, i) => {
            const h = heading(i);
            return (
              <li key={it.id} role="presentation">
                {h && (
                  <div className="dh-qp-h" aria-hidden="true">
                    {h}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  id={optId(i)}
                  tabIndex={-1}
                  aria-label={`${it.label}${it.hint ? `, ${it.hint}` : ''}, ${recentIds.includes(it.id) ? 'recent' : it.group}`}
                  aria-selected={i === sel}
                  className={i === sel ? 'sel' : ''}
                  onMouseEnter={() => setSel(i)}
                  onClick={() => run(it)}
                >
                  <span>{it.label}</span>
                  {it.hint && <small>{it.hint}</small>}
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li className="dh-qp-none" role="presentation">No matches.</li>}
        </ul>
        <div className="sr-only" role="status" aria-live="polite">
          {shown.length === 0 ? 'No matches' : `${shown.length} ${shown.length === 1 ? 'result' : 'results'}`}
        </div>
      </div>
    </div>
  );
}

// An expandable object tree, as a browser console shows a value: a closed node previews what is
// inside, a click opens it a level at a time.
import { useState } from 'react';
import type { Value } from '@common/devtools/types';

/** A Go/JSON value (a GMCP payload) as a tree node. */
export function fromJSON(v: unknown, depth = 0): Value {
  if (v === null || v === undefined) return { type: 'nil', text: 'null' };
  if (typeof v === 'string') return { type: 'string', text: JSON.stringify(v) };
  if (typeof v === 'number' || typeof v === 'boolean') return { type: typeof v, text: String(v) };
  if (Array.isArray(v)) {
    return {
      type: 'array',
      text: `Array(${v.length})`,
      children:
        depth < 8
          ? v.slice(0, 500).map((x, i) => ({ key: String(i), value: fromJSON(x, depth + 1) }))
          : undefined,
      more: v.length > 500 ? v.length - 500 : undefined,
    };
  }
  const keys = Object.keys(v as object).sort();
  return {
    type: 'object',
    text: `{${keys.length}}`,
    children:
      depth < 8
        ? keys
            .slice(0, 500)
            .map((k) => ({ key: k, value: fromJSON((v as Record<string, unknown>)[k], depth + 1) }))
        : undefined,
    more: keys.length > 500 ? keys.length - 500 : undefined,
  };
}

export function preview(v: Value): string {
  if (!v.children?.length) return '';
  const arr = v.type === 'array' || v.text.startsWith('table [');
  const parts: string[] = [];
  let len = 0;
  for (const c of v.children) {
    if (len > 70) {
      parts.push('…');
      break;
    }
    const t =
      c.value.children?.length || c.value.more
        ? '{…}'
        : c.value.text.length > 30
          ? c.value.text.slice(0, 30) + '…'
          : c.value.text;
    const p = arr ? t : `${c.key}: ${t}`;
    parts.push(p);
    len += p.length + 2;
  }
  if (v.more) parts.push('…');
  return arr ? `[${parts.join(', ')}]` : `{${parts.join(', ')}}`;
}

export function ObjectTree({
  value,
  label,
  open: startOpen = false,
}: {
  value: Value;
  label?: string;
  open?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const expandable = !!value.children?.length || !!value.more;
  return (
    <div className="dt-tree">
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events -- pointer shortcut; the keyboard route is the owning listbox, tree or palette (aria-activedescendant or roving focus) */}
      <div
        className={`dt-tree-row${expandable ? ' dt-expandable' : ''}`}
        onClick={() => expandable && setOpen(!open)}
        role={expandable ? 'button' : undefined}
        aria-expanded={expandable ? open : undefined}
      >
        <span className="dt-caret">{expandable ? (open ? '▾' : '▸') : ''}</span>
        {label !== undefined && <span className="dt-key">{label}: </span>}
        <span className={`dt-v dt-v-${value.type}`}>{value.text}</span>
        {expandable && !open && <span className="dt-preview"> {preview(value)}</span>}
      </div>
      {open && (
        <div className="dt-tree-kids">
          {value.children?.map((c) => (
            <ObjectTree key={c.key} value={c.value} label={c.key} />
          ))}
          {!!value.more && <div className="dt-more">… {value.more} more</div>}
        </div>
      )}
    </div>
  );
}

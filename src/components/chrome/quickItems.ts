/*
 * Quick access (the header's "Quick" pill, Cmd/Ctrl+K): the pure part. buildQuickItems turns the app's
 * own actions, the saved worlds and the open tabs into one flat list; filterQuick narrows it and puts
 * the most recently used first. Nothing here touches the DOM or the stores: the header supplies the
 * handlers, so every item runs the same code its menu or button runs.
 */
import { displayWorldName } from '@common/lib/worldName';

export type QuickGroup = 'Commands' | 'Packages' | 'Worlds' | 'Open tabs';

export interface QuickItem {
  /** stable across sessions: what the recent list stores */
  id: string;
  group: QuickGroup;
  label: string;
  /** small text on the right (a shortcut, an address) */
  hint?: string;
  /** extra words the filter matches besides the label */
  words?: string;
  run: () => void;
}

export interface QuickSources {
  commands: QuickItem[];
  worlds: { id: string; name: string; host: string; port: number; group?: string }[];
  tabs: { id: string; name: string }[];
  /**
   * Menu items packages added (wpmu.ui.menu.add): the app-wide ones and those of the world in front,
   * as the menus model lists them. A package adds, updates and removes them while it runs, so this list
   * changes while the palette is open; they run through runPackage.
   */
  packageCommands?: PackageCommand[];
  runPackage?: (world: string, id: number) => void;
  /** the entries of the brand-menu sections extensions own, offered under Packages too */
  sections?: SectionSource[];
  runSection?: (pkg: string, section: string, item: string) => void;
  /** a saved world: show its tab if it is open, else connect */
  openWorld: (worldId: string) => void;
  switchTab: (sessionId: string) => void;
}

/** The part of a menus-model command the palette needs (api MenuCommand). */
export interface PackageCommand {
  id: number;
  name: string;
  package?: string;
  menuPath?: string;
  tooltip?: string;
  shortcut?: string;
  menu: boolean;
  enabled: boolean;
  separator?: boolean;
  world?: string;
}

/**
 * The palette entries for the items packages put in the menus: every enabled, named item that is in
 * the menu (the palette is the menus' own "command palette", waypointmu ui/wm Command.Menu). The
 * hint is where the item lives in the menus, so "Layouts / Night" reads as it does there.
 */
export function packageQuickItems(cmds: readonly PackageCommand[], run: (world: string, id: number) => void): QuickItem[] {
  return cmds
    .filter((c) => c.menu && c.enabled && !c.separator && c.name.trim() !== '')
    .map((c) => ({
      id: `pkg:${c.world ?? ''}:${c.id}`,
      group: 'Packages' as const,
      label: c.name,
      hint: c.shortcut || [c.menuPath, c.package].filter(Boolean).join(' · ') || undefined,
      words: [c.package, c.menuPath, c.tooltip].filter(Boolean).join(' '),
      run: () => run(c.world ?? '', c.id),
    }));
}

/** The part of a contributed brand-menu section the palette needs (api MenuSection). */
export interface SectionSource {
  package: string;
  id: string;
  title: string;
  items: { id: string; label: string; hint?: string }[];
  footer: { id: string; label: string; hint?: string }[];
}

export function sectionQuickItems(
  sections: readonly SectionSource[],
  run: (pkg: string, section: string, item: string) => void,
): QuickItem[] {
  return sections.flatMap((s) =>
    [...s.items, ...s.footer].map((it) => ({
      id: `section:${s.package}:${s.id}:${it.id}`,
      group: 'Packages' as const,
      label: it.label,
      hint: it.hint || s.title,
      words: `${s.title} ${s.package}`,
      run: () => run(s.package, s.id, it.id),
    })),
  );
}

export function buildQuickItems(src: QuickSources): QuickItem[] {
  const worlds: QuickItem[] = src.worlds
    .filter((w) => w.id)
    .map((w) => ({
      id: `world:${w.id}`,
      group: 'Worlds',
      label: displayWorldName(w.name),
      hint: `${w.host}:${w.port}`,
      words: `${w.name} ${w.group ?? ''}`, // the stored name stays searchable
      run: () => src.openWorld(w.id),
    }));
  const tabs: QuickItem[] = src.tabs.map((t) => ({
    id: `tab:${t.id}`,
    group: 'Open tabs',
    label: displayWorldName(t.name),
    hint: 'switch to',
    words: t.name,
    run: () => src.switchTab(t.id),
  }));
  const packages = src.runPackage ? packageQuickItems(src.packageCommands ?? [], src.runPackage) : [];
  const sections = src.runSection ? sectionQuickItems(src.sections ?? [], src.runSection) : [];
  return [...src.commands, ...packages, ...sections, ...worlds, ...tabs];
}

const ORDER: QuickGroup[] = ['Commands', 'Packages', 'Worlds', 'Open tabs'];
export const MAX_SHOWN = 40;

/**
 * Every word typed must appear (substring, any case) in the label, hint or extra words. With no input the
 * recent items come first (in recent order), then the rest; with input, matches keep their group order.
 * The result is grouped (Commands, Packages, Worlds, Open tabs) except for the recent block, which leads.
 */
export function filterQuick(items: QuickItem[], query: string, recent: string[] = []): QuickItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = items.filter((it) => {
    const hay = `${it.label} ${it.hint ?? ''} ${it.words ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const rank = (it: QuickItem): number => {
    const r = recent.indexOf(it.id);
    return r < 0 ? Infinity : r;
  };
  const byGroup = (a: QuickItem, b: QuickItem): number => ORDER.indexOf(a.group) - ORDER.indexOf(b.group);
  const recents = hit.filter((it) => rank(it) !== Infinity).sort((a, b) => rank(a) - rank(b));
  const rest = hit.filter((it) => rank(it) === Infinity).sort(byGroup); // stable: keeps list order inside a group
  return [...recents, ...rest].slice(0, MAX_SHOWN);
}

export const RECENT_KEY = 'waypointmu.quick.recent';
export const RECENT_MAX = 8;

export function loadRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(id: string): string[] {
  const next = [id, ...loadRecent().filter((x) => x !== id)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage refused: the list is only a convenience */
  }
  return next;
}

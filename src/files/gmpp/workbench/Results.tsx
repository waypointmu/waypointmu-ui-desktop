// SPDX-License-Identifier: GPL-3.0-or-later
// The tabs of the workbench's results pane, with their counts in the titles, arrow-key movement and the
// roles a screen reader needs. The tabs are the registry's (registerWorkspaceTab, scope "workbench"); the
// project pane's own tabs (Game, Project files) follow them when the folder has a project file.
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { GmppEnvProvider } from '../shared';
import { workbenchTabs, type WorkspaceTabContext } from '../GmppWorkspace';
import { useWb } from './context';
import { OutputPane } from './OutputPane';
import { Toolbar } from './Toolbar';
import { Popover } from './Popover';
import { DetailLine } from './StatusBar';

export function Results({ ctx, withProject, connection }: { ctx: WorkspaceTabContext; withProject: boolean; connection: string }) {
  const w = useWb();
  // the include tree and the project's files are the sidebar's Project tab: they are not repeated here
  const tabs = workbenchTabs(withProject).filter((t) => t.id !== 'include' && t.id !== 'files' && (t.id !== 'uses' || !!w.uses));
  const all: { id: string; title: string; body(): ReactNode }[] = tabs.map((t) => ({ id: t.id, title: t.title ? t.title(ctx) : t.label, body: () => t.render(ctx) }));
  if (w.prefs.outputMode === 'tab') all.unshift({ id: 'output', title: 'Output', body: () => <OutputPane /> });
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Output, Commands and Problems are always there; the rarely used ones are one tab ("More") that opens a list
  const PRIMARY = ['output', 'commands', 'problems'];
  const primary = all.filter((t) => PRIMARY.includes(t.id));
  const rest = all.filter((t) => !PRIMARY.includes(t.id));
  const current = all.find((t) => t.id === w.tab) ?? all[0];
  const onKey = (e: KeyboardEvent): void => {
    const at = all.findIndex((t) => t.id === current.id);
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = all[(next + all.length) % all.length];
    w.showTab(t.id);
    refs.current[t.id]?.focus();
  };
  return (
    <GmppEnvProvider value={ctx.env}>
    <div role="group" className="wpg-pane wpp-results wbres" aria-label="Workbench results">
      <Toolbar />
      <div className="wbres-head">
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- the tabs inside carry the focus (roving tabindex); this container only moves it with the arrow keys */}
      <div className="wpp-tabs" role="tablist" aria-label="Workbench results" onKeyDown={onKey}>
        {primary.map((t) => (
          <button
            key={t.id}
            ref={(el) => void (refs.current[t.id] = el)}
            type="button"
            role="tab"
            id={`wbt-tab-${t.id}`}
            aria-selected={current.id === t.id}
            aria-controls={`wbt-panel-${t.id}`}
            tabIndex={current.id === t.id ? 0 : -1}
            onClick={() => w.showTab(t.id)}
          >
            {t.title}
          </button>
        ))}
        {rest.length > 0 && (
          <Popover
            label="More views"
            menu
            buttonLabel="More tabs"
            role="tab"
            selected={rest.some((t) => t.id === current.id)}
            button={<span>{rest.find((t) => t.id === current.id)?.title ?? 'More'} {'\u25be'}</span>}
          >
            {rest.map((t) => (
              <button key={t.id} type="button" role="menuitem" data-close className={current.id === t.id ? 'on' : undefined} onClick={() => w.showTab(t.id)}>
                {t.title}
              </button>
            ))}
          </Popover>
        )}
      </div>
      <button type="button" className="wbres-close" aria-label="Close the Workbench" title="Close the Workbench (Esc)" onClick={w.closePanel}>{'\u00d7'}</button>
      </div>
      <div className="wpp-scroll wbres-body" role="tabpanel" id={`wbt-panel-${current.id}`} aria-labelledby={`wbt-tab-${current.id}`}>
        {current.body()}
      </div>
      <DetailLine connection={connection} />
    </div>
    </GmppEnvProvider>
  );
}

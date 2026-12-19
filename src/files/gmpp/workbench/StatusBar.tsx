// SPDX-License-Identifier: GPL-3.0-or-later
// The build's part of the status bar: errors and warnings (they open the Problems), "N defines on" (opens the Define
// Manager) and whether it is building. The rest (commands, bytes, accounts, the game) is in the Workbench panel.
import { shown } from '@common/files';
import { useWb } from './context';
import { defineName } from './store';

/** The whole account of the build, at the foot of the Workbench panel: commands and bytes, defines, accounts, the game, the cost. */
export function DetailLine({ connection }: { connection: string }) {
  const { state } = useWb();
  const s = state.summary;
  const defines = (state.options?.options.defines ?? []).map(defineName);
  const accounts = [...new Set((s?.chunks ?? []).map((c) => c.user).filter(Boolean))];
  return (
    <div className="wbsb" role="status" aria-label="Workbench status">
      <span>{s ? `${s.counts.commands.toLocaleString()} commands, ${s.total.toLocaleString()} bytes` : state.error ? 'no build' : 'building'}</span>
      <span>Defines: {defines.length ? defines.map(shown).join(' ') : 'none'}</span>
      <span>Accounts: {accounts.length ? `${accounts.length} (${accounts.slice(0, 4).map(shown).join(', ')}${accounts.length > 4 ? ', ...' : ''})` : 'none'}</span>
      <span>{s ? `${s.counts.errors} errors, ${s.counts.warnings} warnings` : ''}</span>
      <span>{connection}</span>
      <span>{state.busy > 0 ? 'Building...' : state.stale ? 'Output is stale' : s ? `Built ${state.tookMs ?? 0} ms${s.cached ? ', from the cache' : ''}` : ''}</span>
    </div>
  );
}

export function StatusBar({ connection }: { connection: string }) {
  const { state, showTab, openDefines, openPanel } = useWb();
  const s = state.summary;
  const defines = (state.options?.options.defines ?? []).map(defineName);
  return (
    <>
      <span className="wpa-seg" role="status" aria-label="Build status" title={s ? `${s.counts.commands.toLocaleString()} commands, ${s.total.toLocaleString()} bytes. ${connection}` : connection}>
        {state.busy > 0 ? 'Building...' : state.stale ? 'Output is stale' : s ? '' : state.error ? 'no build' : 'building'}
      </span>
      {s && (
        <button
          type="button"
          className={`wpa-sbtn${s.counts.errors ? ' bad' : s.counts.warnings ? ' warn' : ''}`}
          aria-label={`${s.counts.errors} errors, ${s.counts.warnings} warnings`}
          title="Show the problems"
          onClick={() => (showTab('problems'), openPanel())}
        >
          {s.counts.errors} errors, {s.counts.warnings} warnings
        </button>
      )}
      <button type="button" className="wpa-sbtn" aria-label={`${defines.length} defines on`} title={`Defines on: ${defines.join(' ') || 'none'}. Open the Define Manager`} onClick={openDefines}>
        {defines.length} defines on
      </button>
    </>
  );
}

// SPDX-License-Identifier: GPL-3.0-or-later
// The status bar: commands and bytes, the defines in effect, the accounts found, the connection, and the build.
import { shown } from '@common/files';
import { useWb } from './context';
import { defineName } from './store';

export function StatusBar({ connection }: { connection: string }) {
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

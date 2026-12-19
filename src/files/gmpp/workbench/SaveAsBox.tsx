// SPDX-License-Identifier: GPL-3.0-or-later
// "Save as...": a button that asks for a file name inline (a dialog box of the page is not available everywhere).
import { useState } from 'react';
import { sayError } from '../shared';

export function SaveAsBox({ label, initial, onSave }: { label: string; initial: string; onSave(name: string): Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(initial);
  const [err, setErr] = useState('');
  if (!open) return <button type="button" onClick={() => setOpen(true)}>Save as...</button>;
  const go = async (): Promise<void> => {
    try {
      setErr('');
      await onSave(name.trim());
      setOpen(false);
    } catch (e) {
      setErr(sayError(e));
    }
  };
  return (
    <span className="wb-saveas" role="group" aria-label={label}>
      <input aria-label="File name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && void go()} />
      <button type="button" disabled={!name.trim()} onClick={() => void go()}>Save</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      {err && <span role="alert">{err}</span>}
    </span>
  );
}

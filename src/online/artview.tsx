/**
 * The view an art link opens: the drawings, pictures and text of an art library, as the signed registry has
 * them. View only: nothing is installed or saved. Art is another person's file, so a drawing is only ever
 * shown as an image (an <img> runs no script and loads nothing from elsewhere), never put into the page.
 */
import { useEffect, useState } from 'react';
import { renderArt, type MudArt } from 'wp-mudart-render/mudart';
import { Dialog } from '@common/components/dialogs/Dialog';

export interface ArtFile {
  name: string;
  type: string;
  /** base64 */
  data: string;
}

export interface ArtView {
  id: string;
  version: string;
  title: string;
  files: ArtFile[];
  omitted: string[];
}

const text = (data: string): string => new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));

/** A drawing at rest as an image address; null when it cannot be drawn. */
function drawing(file: ArtFile, files: ArtFile[]): string | null {
  try {
    const art = JSON.parse(text(file.data)) as MudArt;
    // an image cannot reach a font beside it, so the library's own fonts go in as data
    const fonts = (art.fonts ?? []).map((f) => {
      const own = files.find((o) => o.name === f.file);
      return own ? { ...f, file: `data:font/ttf;base64,${own.data}` } : f;
    });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderArt({ ...art, fonts }).svg)}`;
  } catch {
    return null;
  }
}

function Piece({ file, files }: { file: ArtFile; files: ArtFile[] }) {
  if (file.type === 'text/plain') {
    return (
      <details>
        <summary>{file.name}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text(file.data)}</pre>
      </details>
    );
  }
  const src = file.type === 'application/x-mudart' ? drawing(file, files) : `data:${file.type};base64,${file.data}`;
  return (
    <figure style={{ margin: '0 0 12px' }}>
      {src ? <img src={src} alt={file.name} style={{ maxWidth: '100%', imageRendering: file.type === 'image/png' ? 'pixelated' : undefined }} /> : <p>This drawing cannot be shown.</p>}
      <figcaption className="hint">{file.name}</figcaption>
    </figure>
  );
}

export function ArtDialog({ load, onClose }: { load: () => Promise<ArtView>; onClose: () => void }) {
  const [view, setView] = useState<ArtView | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    load().then(
      (v) => live && setView(v),
      (e: unknown) => live && setError(String(e instanceof Error ? e.message : e)),
    );
    return () => {
      live = false;
    };
  }, [load]);
  return (
    <Dialog
      title={view ? `${view.title} ${view.version}` : 'Art'}
      onClose={onClose}
      footer={
        <button type="button" data-autofocus onClick={onClose}>
          Close
        </button>
      }
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : view ? (
        <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
          {view.files.map((f) => (
            <Piece key={f.name} file={f} files={view.files} />
          ))}
          {view.omitted.length > 0 && <p className="hint">Not shown here: {view.omitted.join(', ')}</p>}
        </div>
      ) : (
        <p role="status">Downloading and checking…</p>
      )}
    </Dialog>
  );
}

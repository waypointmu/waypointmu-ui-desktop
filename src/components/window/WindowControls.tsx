import { useTitleBar, wailsRuntime } from '@common/lib/titlebar';
import './window-controls.css';

/*
 * Minimise, maximise (restore when maximised) and close for the integrated title bar on Windows and
 * Linux, where the window is frameless (on macOS the traffic lights stay native). Windows: 46x32
 * caption buttons with glyphs drawn to the shapes of the system's caption glyphs (SVG, so they are
 * crisp at every DPI without depending on Segoe Fluent Icons or MDL2 being installed), the system's
 * hover and pressed shades and the red close. Linux: round buttons in the GTK manner, on the side
 * gtk-decoration-layout names. Close goes through the app's normal quit (the window's size and place
 * are kept).
 */
export function WindowControls() {
  const os = useTitleBar((s) => s.os);
  const maximised = useTitleBar((s) => s.maximised);
  const rt = wailsRuntime();
  const kind = os === 'windows' ? 'win' : 'gtk';
  return (
    <div className={`wincontrols ${kind}`} role="group" aria-label="Window">
      <button
        type="button"
        className="wc-min"
        aria-label="Minimise"
        title="Minimise"
        onClick={() => rt?.WindowMinimise?.()}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5.5h10" />
        </svg>
      </button>
      <button
        type="button"
        className="wc-max"
        aria-label={maximised ? 'Restore' : 'Maximise'}
        title={maximised ? 'Restore Down' : 'Maximise'}
        onClick={() => rt?.WindowToggleMaximise?.()}
      >
        {maximised ? (
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" />
          </svg>
        ) : (
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M.5.5h9v9h-9z" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="wc-close"
        aria-label="Close"
        title="Close"
        onClick={() => rt?.Quit?.()}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M.5.5l9 9M9.5.5l-9 9" />
        </svg>
      </button>
    </div>
  );
}

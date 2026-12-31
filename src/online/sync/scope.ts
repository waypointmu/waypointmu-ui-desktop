/**
 * Which cloud names this computer may sync. Fewer than the web client's (its scope.ts): no package
 * data, relay address or history keys. Everything listed here is a name the web and mobile apps take.
 */
export const APP_FILES = ['.wpmu/common.rc', '.wpmu/gui.rc', '.wpmu/clientrc'];

export function syncable(path: unknown): path is string {
  if (typeof path !== 'string' || !path || /[\\\0:]/.test(path)) return false;
  // unpaired surrogates would become another name once encoded
  if (new TextDecoder().decode(new TextEncoder().encode(path)) !== path) return false;
  const segs = path.split('/');
  if (segs.length > 32 || segs.some((s) => s === '' || s === '.' || s === '..')) return false;
  if (segs[0].toLowerCase() === '.wpmu') return APP_FILES.includes(path);
  return true;
}

/** A startup file: it runs commands. */
export const isStartup = (path: string): boolean => path === '.wpmurc' || APP_FILES.includes(path);

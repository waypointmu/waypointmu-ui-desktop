// Copied from the web client (webui/src/platform/sync/crypto.ts). The two write one cloud: change them together.
/**
 * Client-side encryption for cloud sync, on WebCrypto.
 *
 * A random 256-bit data key is made once per account. It is stored on the server only wrapped
 * (AES-GCM) under a key derived from the player's login password (PBKDF2-SHA256, its own salt; what GoTrue is sent is never used here). From the data
 * key, HKDF gives separate keys for chunk contents, chunk nonces, file records and path ids.
 */

type Bytes = Uint8Array<ArrayBuffer>;

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const subtle = () => crypto.subtle;

export const ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 10_000_000;

export class WrongPassphrase extends Error {
  constructor() {
    super('That password is not right.');
  }
}

export function hex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

function b64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(s: string): Bytes {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const own = (b: Uint8Array): Bytes => new Uint8Array(b);

export async function sha256(b: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await subtle().digest('SHA-256', own(b))));
}

/** The data key, as an HKDF key: usable to derive the working keys, never readable again. */
export type DataKey = CryptoKey;

/** The raw data key sealed for this browser only, so that it can be wrapped again after a password change. */
export interface Spare {
  by: CryptoKey;
  iv: Bytes;
  ct: ArrayBuffer;
}

async function spareOf(raw: Bytes): Promise<Spare> {
  const by = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { by, iv, ct: await subtle().encrypt({ name: 'AES-GCM', iv }, by, raw) };
}

/** The raw key in base64, for the account's own recovery copy on the server. */
export async function spareText(spare: Spare): Promise<string> {
  const raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: spare.iv }, spare.by, spare.ct));
  const out = b64(raw);
  raw.fill(0);
  return out;
}

/** A key that came back from the account's recovery copy. */
export async function keyFromText(text: string): Promise<{ key: DataKey; spare: Spare }> {
  const raw = unb64(text);
  if (raw.length !== 32) throw new Error('The sync key on the server cannot be read.');
  const out = { key: await asDataKey(raw), spare: await spareOf(raw) };
  raw.fill(0);
  return out;
}

/** A new record for the same data key under another password. */
export async function rewrapKey(spare: Spare, id: string, password: string, account: string, iter = ITERATIONS): Promise<string> {
  const raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: spare.iv }, spare.by, spare.ct));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: wrapAad(account, id) }, await kek(password, salt, iter), raw));
  raw.fill(0);
  return JSON.stringify({ v: 1, id, kdf: 'PBKDF2-SHA256', iter, salt: b64(salt), iv: b64(iv), key: b64(ct) } satisfies KeyRecord);
}

/** What the server keeps: the wrapped data key and how to unwrap it. */
interface KeyRecord {
  v: 1;
  id: string;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string;
  iv: string;
  key: string;
}

async function kek(passphrase: string, salt: Bytes, iter: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const wrapAad = (account: string, id: string) => enc.encode(`wpmu-sync-v1|key|${account}|${id}`);
const asDataKey = (raw: Bytes) => subtle().importKey('raw', raw, 'HKDF', false, ['deriveKey']);

export async function createKey(passphrase: string, account: string, iter = ITERATIONS): Promise<{ record: string; id: string; key: DataKey; spare: Spare }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: wrapAad(account, id) }, await kek(passphrase, salt, iter), raw));
  const rec: KeyRecord = { v: 1, id, kdf: 'PBKDF2-SHA256', iter, salt: b64(salt), iv: b64(iv), key: b64(ct) };
  const key = await asDataKey(raw);
  const spare = await spareOf(raw);
  raw.fill(0);
  return { record: JSON.stringify(rec), id, key, spare };
}

function parseRecord(record: string): KeyRecord {
  let r: KeyRecord;
  try {
    r = JSON.parse(record) as KeyRecord;
  } catch {
    throw new Error('The sync key on the server cannot be read.');
  }
  if (!r || r.v !== 1 || r.kdf !== 'PBKDF2-SHA256' || typeof r.id !== 'string' || !/^[0-9a-f]{32}$/.test(r.id) || !Number.isSafeInteger(r.iter) || r.iter < MIN_ITERATIONS || r.iter > MAX_ITERATIONS || typeof r.salt !== 'string' || typeof r.iv !== 'string' || typeof r.key !== 'string')
    throw new Error('The sync key on the server cannot be read.');
  return r;
}

export const recordId = (record: string): string => parseRecord(record).id;

/** Records of keys that `record` replaced when their password was forgotten; each still opens with that password. */
export function earlier(record: string): string[] {
  const prev = (parseRecord(record) as { prev?: unknown }).prev;
  return Array.isArray(prev) ? prev.map((r) => JSON.stringify(r)) : [];
}

/** `record`, remembering what `from` was and remembered. With `replaces`, `from` itself joins the earlier keys. */
export function keepingEarlier(record: string, from: string, replaces = false): string {
  const { also: _a, prev: _p, ...old } = parseRecord(from) as KeyRecord & { also?: unknown; prev?: unknown };
  const prev = [...(replaces ? [old] : []), ...earlier(from).map((r) => JSON.parse(r) as KeyRecord)].slice(0, 4);
  return prev.length ? JSON.stringify({ ...parseRecord(record), prev }) : record;
}

/** One record that opens with either of two wrappings of the same data key, for the length of a password change. */
export function eitherKey(main: string, also: string): string {
  if (recordId(main) !== recordId(also)) throw new Error('These are not wrappings of the same key.');
  return JSON.stringify({ ...parseRecord(main), also: parseRecord(also) });
}

export async function unlockKey(record: string, passphrase: string, account: string): Promise<{ id: string; key: DataKey; spare: Spare }> {
  const r = parseRecord(record);
  const also = (r as { also?: unknown }).also;
  if (also !== undefined) {
    const { also: _, ...main } = r as KeyRecord & { also: KeyRecord };
    try {
      return await unlockKey(JSON.stringify(main), passphrase, account);
    } catch (e) {
      if (!(e instanceof WrongPassphrase) || (also as KeyRecord).id !== r.id) throw e;
      return unlockKey(JSON.stringify(also), passphrase, account);
    }
  }
  const k = await kek(passphrase, unb64(r.salt), r.iter);
  let raw: Bytes;
  try {
    raw = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(r.iv), additionalData: wrapAad(account, r.id) }, k, unb64(r.key)));
  } catch {
    throw new WrongPassphrase();
  }
  const key = await asDataKey(raw);
  const spare = await spareOf(raw);
  raw.fill(0);
  return { id: r.id, key, spare };
}

/** What a file's record says, once decrypted. */
export type FileRecord = ({ path: string; deleted: true } | { path: string; deleted: false; size: number; sha256: string }) & {
  /** when the device that made this change says it made it; the order of changes is the server's versions */
  at?: number;
};

export interface Cipher {
  /** The name the server knows a path by. */
  pathId(path: string): Promise<string>;
  /** The same plaintext always gives the same bytes, so an unchanged chunk is not uploaded again. */
  sealChunk(plain: Uint8Array): Promise<Bytes>;
  openChunk(sealed: Uint8Array): Promise<Bytes>;
  /** A file record, bound to its path id and to the version it will be committed as. */
  sealRecord(rec: FileRecord, version: number): Promise<string>;
  /** Null when the record is not one of ours for this path id and version, or does not check out. */
  openRecord(meta: string, pathId: string, version: number): Promise<FileRecord | null>;
}

export async function makeCipher(key: DataKey, account: string, keyId: string): Promise<Cipher> {
  const salt = enc.encode(`wpmu-sync-v1|${account}|${keyId}`);
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(info) });
  const aes = (info: string) => subtle().deriveKey(hkdf(info), key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const mac = (info: string) => subtle().deriveKey(hkdf(info), key, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  const [chunkKey, nonceKey, recordKey, pathKey] = await Promise.all([aes('chunk'), mac('chunk-nonce'), aes('record'), mac('path')]);

  const pathId = async (path: string) => hex(new Uint8Array(await subtle().sign('HMAC', pathKey, enc.encode(path))));
  const aad = (id: string, version: number) => enc.encode(`wpmu-sync-v1|record|${id}|${version}`);
  const join = (iv: Bytes, ct: ArrayBuffer): Bytes => {
    const out = new Uint8Array(12 + ct.byteLength);
    out.set(iv);
    out.set(new Uint8Array(ct), 12);
    return out;
  };
  return {
    pathId,
    async sealChunk(plain) {
      // a synthetic nonce: it only repeats when the plaintext does, and then so does the ciphertext
      const iv = new Uint8Array(await subtle().sign('HMAC', nonceKey, own(plain))).slice(0, 12);
      return join(iv, await subtle().encrypt({ name: 'AES-GCM', iv }, chunkKey, own(plain)));
    },
    async openChunk(sealed) {
      const b = own(sealed);
      return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, chunkKey, b.subarray(12)));
    },
    async sealRecord(rec, version) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      // padded to a multiple of 256, so the length says little about the name's
      let text = JSON.stringify(rec);
      text += ' '.repeat(256 - (enc.encode(text).length % 256));
      return b64(join(iv, await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(await pathId(rec.path), version) }, recordKey, enc.encode(text))));
    },
    async openRecord(meta, id, version) {
      try {
        const b = unb64(meta);
        const plain = await subtle().decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: aad(id, version) }, recordKey, b.subarray(12));
        const r = JSON.parse(dec.decode(plain)) as Record<string, unknown>;
        if (typeof r.path !== 'string' || (await pathId(r.path)) !== id) return null;
        const at = Number.isSafeInteger(r.at) ? { at: r.at as number } : {};
        if (r.deleted === true) return { path: r.path, deleted: true, ...at };
        if (r.deleted !== false || !Number.isSafeInteger(r.size) || (r.size as number) < 0 || typeof r.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256)) return null;
        return { path: r.path, deleted: false, size: r.size as number, sha256: r.sha256, ...at };
      } catch {
        return null;
      }
    },
  };
}

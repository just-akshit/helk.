// End-to-end encryption for Helk Sync (pure Web Crypto API, zero dependencies).
// Works identically in modern browsers and Node 22/24.

export const PBKDF2_ITERATIONS = 310_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;
export const BLOB_VERSION = 1;
const GCM_TAG_BYTES = 16;
const BASE64_CHUNK = 0x8000;

export interface EncryptedEnvelope {
  __enc: 1;
  iv: string;
  ct: string;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(out);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function toBytes(data: Blob | Uint8Array | ArrayBuffer): Promise<Uint8Array<ArrayBuffer>> {
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
  if (data instanceof Uint8Array) {
    return data.buffer instanceof ArrayBuffer
      ? (data as Uint8Array<ArrayBuffer>)
      : new Uint8Array(data);
  }
  return new Uint8Array(data);
}

/** Generate a random 16-byte salt encoded as base64. */
export function generateSalt(): string {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

/** Return true if `val` matches the `{ __enc: 1, iv, ct }` encrypted payload envelope. */
export function isEncryptedEnvelope(val: unknown): val is EncryptedEnvelope {
  if (!val || typeof val !== 'object') return false;
  const v = val as Record<string, unknown>;
  return v.__enc === 1 && typeof v.iv === 'string' && typeof v.ct === 'string';
}

/** Drop all cached derived AES-GCM keys from memory. */
export function clearKeyCache(): void {
  keyCache.clear();
}

/**
 * Derive a non-extractable 256-bit AES-GCM key from a passphrase and base64 salt.
 * Cached in memory per `(passphrase, saltB64)` so PBKDF2 runs once per session.
 */
export function deriveKey(passphrase: string, saltB64: string): Promise<CryptoKey> {
  const cacheKey = `${passphrase}\0${saltB64}`;
  const cached = keyCache.get(cacheKey);
  if (cached) return cached;

  const p = (async () => {
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: base64ToBytes(saltB64),
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  })();

  keyCache.set(cacheKey, p);
  p.catch(() => keyCache.delete(cacheKey));
  return p;
}

/**
 * Encrypt a JSON record payload with AES-256-GCM bound to `AAD = "${kind}|${id}"`.
 * Leaves `null` / `undefined` (tombstones) unencrypted as `null`.
 */
export async function encryptPayload(
  key: CryptoKey,
  kind: string,
  id: string,
  payload: unknown,
): Promise<EncryptedEnvelope | null> {
  if (payload == null) return null;
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`${kind}|${id}`) },
    key,
    enc.encode(JSON.stringify(payload)),
  );
  return {
    __enc: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ct)),
  };
}

/**
 * Decrypt a record payload if it is an `{ __enc: 1, iv, ct }` envelope.
 * Throws `'Sync passphrase required'` if an encrypted envelope arrives without a key.
 */
export async function decryptPayload(
  key: CryptoKey | null,
  kind: string,
  id: string,
  raw: unknown,
): Promise<unknown> {
  if (!isEncryptedEnvelope(raw)) return raw;
  if (!key) throw new Error('Sync passphrase required');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(raw.iv), additionalData: enc.encode(`${kind}|${id}`) },
    key,
    base64ToBytes(raw.ct),
  );
  return JSON.parse(dec.decode(plain));
}

/**
 * Encrypt binary blob bytes as `[1-byte version = 1][12-byte IV][ciphertext + 16-byte GCM tag]`
 * with `AAD = [1]`.
 * ponytail: Web Crypto AES-GCM is one-shot; large PDFs briefly hold ~2x size in RAM.
 */
export async function encryptBlob(
  key: CryptoKey,
  data: Blob | Uint8Array | ArrayBuffer,
): Promise<Uint8Array<ArrayBuffer>> {
  const plain = await toBytes(data);
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new Uint8Array([BLOB_VERSION]) },
    key,
    plain,
  );
  const out = new Uint8Array(new ArrayBuffer(1 + IV_BYTES + ct.byteLength));
  out[0] = BLOB_VERSION;
  out.set(iv, 1);
  out.set(new Uint8Array(ct), 1 + IV_BYTES);
  return out;
}

/**
 * Decrypt binary blob bytes framed by `encryptBlob`.
 * ponytail: Web Crypto AES-GCM is one-shot; large PDFs briefly hold ~2x size in RAM.
 */
export async function decryptBlob(
  key: CryptoKey,
  data: Blob | Uint8Array | ArrayBuffer,
): Promise<Uint8Array<ArrayBuffer>> {
  const framed = await toBytes(data);
  if (framed.byteLength < 1 + IV_BYTES + GCM_TAG_BYTES) {
    throw new Error('Encrypted blob is truncated.');
  }
  if (framed[0] !== BLOB_VERSION) {
    throw new Error(`Unsupported encrypted blob version: ${framed[0]}`);
  }
  const iv = framed.subarray(1, 1 + IV_BYTES);
  const ct = framed.subarray(1 + IV_BYTES);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new Uint8Array([BLOB_VERSION]) },
    key,
    ct,
  );
  return new Uint8Array(plain);
}

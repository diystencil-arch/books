// books.enc format (binary):
//   bytes 0-3   magic "BKS1"
//   bytes 4-7   PBKDF2 iterations, uint32 big-endian
//   bytes 8-23  salt (16 random bytes)
//   bytes 24-35 AES-GCM IV (12 random bytes)
//   bytes 36-   AES-256-GCM ciphertext + 16-byte tag of UTF-8 JSON
// Key = PBKDF2-SHA256(passphrase, salt, iterations, 256 bits). All in-browser via WebCrypto.
const MAGIC = [0x42, 0x4b, 0x53, 0x31];
export const DEFAULT_ITER = 600000;
const enc = new TextEncoder(), dec = new TextDecoder();

export function randomBytes(n) { return crypto.getRandomValues(new Uint8Array(n)); }

export async function deriveKey(passphrase, salt, iter = DEFAULT_ITER) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function parseHeader(bytes) {
  const b = new Uint8Array(bytes);
  if (b.length < 52 || MAGIC.some((m, i) => b[i] !== m)) throw new Error('Not a books.enc file');
  const iter = new DataView(b.buffer, b.byteOffset).getUint32(4, false);
  return { iter, salt: b.slice(8, 24), iv: b.slice(24, 36), ct: b.slice(36) };
}

export async function decryptWithKey(bytes, key) {
  const h = parseHeader(bytes);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: h.iv }, key, h.ct);
  return JSON.parse(dec.decode(pt));
}

export async function decrypt(bytes, passphrase) {
  const h = parseHeader(bytes);
  const key = await deriveKey(passphrase, h.salt, h.iter);
  let data;
  try { data = await decryptWithKey(bytes, key); } catch (e) { throw new Error('Wrong passphrase or damaged file'); }
  return { data, key, salt: h.salt, iter: h.iter };
}

export async function encryptWithKey(obj, key, salt, iter) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(36 + ct.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, iter, false);
  out.set(salt, 8); out.set(iv, 24); out.set(ct, 36);
  return out;
}

export async function newKey(passphrase, iter = DEFAULT_ITER) {
  const salt = randomBytes(16);
  return { key: await deriveKey(passphrase, salt, iter), salt, iter };
}

export function toBase64(bytes) {
  let s = ''; const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s) {
  const bin = atob(s.replace(/\s/g, '')); const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}

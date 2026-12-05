// In-memory books + encrypted autosave to IndexedDB + undo stack.
import { encryptWithKey, decrypt, decryptWithKey, newKey } from './crypto.js';

const DB = 'books-app', STORE = 'kv';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function idbGet(k) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction(STORE).objectStore(STORE).get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
}
export async function idbSet(k, v) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
export async function idbDel(k) {
  const db = await idb();
  return new Promise((res) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(k); t.oncomplete = () => res(); });
}

export const S = {
  books: null, key: null, salt: null, iter: null,
  undo: [], redo: [], listeners: [], saving: null, lastSaved: null,
  ui: { owner: 'all', year: String(new Date().getFullYear()) },
};

export function onChange(fn) { S.listeners.push(fn); }
function emit() { S.listeners.forEach(f => f()); }

export async function unlockBytes(bytes, pass) {
  const r = await decrypt(bytes, pass);
  Object.assign(S, { books: r.data, key: r.key, salt: r.salt, iter: r.iter, pass, undo: [], redo: [] });
  return S.books;
}
export async function createNew(books, pass) {
  const k = await newKey(pass);
  Object.assign(S, { books, key: k.key, salt: k.salt, iter: k.iter, pass, undo: [], redo: [] });
  await saveNow();
}
export async function changePassphrase(pass) {
  const k = await newKey(pass);
  Object.assign(S, { key: k.key, salt: k.salt, iter: k.iter, pass });
  await saveNow();
}
// merge base: the transactions exactly as they were in the GitHub copy this browser last loaded/pushed (stays local, encrypted)
export async function saveBase(txns, sha) {
  if (!S.key) return;
  const o = {}; for (const t of txns) o[t.id] = t;
  await idbSet('books.base', await encryptWithKey({ sha, txns: o }, S.key, S.salt, S.iter));
}
export async function loadBase() {
  try { const b = await idbGet('books.base'); if (!b) return null; const j = await decryptWithKey(b, S.key); return j.sha && j.sha === S.books.meta.baseSha ? j.txns : null; } catch (e) { return null; }
}
export async function encryptedBytes() { return encryptWithKey(S.books, S.key, S.salt, S.iter); }

export async function saveNow() {
  if (!S.books || !S.key) return;
  S.books.meta.savedAt = new Date().toISOString();
  const bytes = await encryptedBytes();
  await idbSet('books.enc', bytes);
  S.lastSaved = new Date();
  emit();
}
let timer = null;
export function scheduleSave() { clearTimeout(timer); timer = setTimeout(() => saveNow().catch(e => console.error(e)), 400); }

// Run a change with an undo snapshot. fn mutates S.books.
export function mutate(label, fn) {
  const snap = JSON.stringify(S.books);
  const r = fn(S.books);
  if (r === false) return false;
  S.undo.push({ label, snap }); if (S.undo.length > 60) S.undo.shift();
  S.redo = []; S.books.meta.dirty = true;
  scheduleSave(); emit();
  return r;
}
export function undo() {
  const u = S.undo.pop(); if (!u) return null;
  S.redo.push({ label: u.label, snap: JSON.stringify(S.books) });
  S.books = JSON.parse(u.snap); scheduleSave(); emit(); S.onUndo && setTimeout(S.onUndo, 0); return u.label;
}
export function redo() {
  const u = S.redo.pop(); if (!u) return null;
  S.undo.push({ label: u.label, snap: JSON.stringify(S.books) });
  S.books = JSON.parse(u.snap); scheduleSave(); emit(); S.onUndo && setTimeout(S.onUndo, 0); return u.label;
}
export function lock() { Object.assign(S, { books: null, key: null, salt: null, pass: null, undo: [], redo: [] }); }

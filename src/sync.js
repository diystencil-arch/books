// GitHub sync via the contents API. Token lives only in this browser's localStorage.
import { encryptedBytes, S, saveNow, saveBase, loadBase } from './store.js';
import { toBase64, fromBase64, parseHeader, decryptWithKey, decrypt } from './crypto.js';
import { mergeInto, mergeSummary } from './merge.js';

const LS = 'books.github';
// git blob sha of a file (what the GitHub contents API reports as `sha`), computed locally with WebCrypto
export async function gitBlobSha(bytes) {
  const head = new TextEncoder().encode('blob ' + bytes.length + '\0');
  const all = new Uint8Array(head.length + bytes.length); all.set(head, 0); all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function ghConf() {
  let c = {}; try { c = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) {}
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repoGuess = m ? m[1] + '/' + (location.pathname.split('/')[1] || '') : '';
  return { repo: c.repo || repoGuess, branch: c.branch || 'main', path: c.path || 'data/books.enc', token: c.token || '' };
}
export function saveGhConf(c) { localStorage.setItem(LS, JSON.stringify(c)); }
export function clearToken() { const c = ghConf(); c.token = ''; saveGhConf(c); }

async function api(url, opts = {}) {
  const c = ghConf();
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) };
  if (c.token) headers.Authorization = 'Bearer ' + c.token;
  const r = await fetch('https://api.github.com' + url, { ...opts, headers, cache: 'no-store', referrerPolicy: 'no-referrer' });
  return r;
}

export async function fetchRemoteBytes() {
  // Prefer the API (fresh, no Pages build delay) when a repo is configured, else same-origin file.
  const c = ghConf();
  if (c.repo && c.token) {
    try {
      // raw media type: works for files of any size (the JSON form drops `content` above 1 MB)
      const r = await api(`/repos/${c.repo}/contents/${c.path}?ref=${encodeURIComponent(c.branch)}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
      if (r.status === 404) return null;
    } catch (e) { /* fall through */ }
  }
  try {
    const r = await fetch('data/books.enc?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    return b.length > 40 && b[0] === 0x42 && b[1] === 0x4b ? b : null;
  } catch (e) { return null; }
}

// decrypt a remote copy: same salt as this session's key -> reuse the key, else derive from the passphrase kept in memory
async function decryptRemote(bytes) {
  const h = parseHeader(bytes);
  if (S.key && S.salt && h.iter === S.iter && h.salt.length === S.salt.length && h.salt.every((b, i) => b === S.salt[i])) return decryptWithKey(bytes, S.key);
  if (!S.pass) throw new Error('The GitHub copy was encrypted with a different salt. Lock and unlock again so it can be merged.');
  return (await decrypt(bytes, S.pass)).data;
}

// Merge a remote copy (bytes + git blob sha) into the open books. Local edits are kept.
export async function mergeRemoteBytes(bytes, sha) {
  const remote = await decryptRemote(bytes);
  const st = mergeInto(S.books, remote, await loadBase());
  S.books.meta.baseSha = sha; await saveBase(remote.txns, sha);   // merge base = the remote copy we just saw
  if (st.added || st.updated || st.conflicts) S.books.meta.dirty = true;
  await saveNow();
  return st;
}

// Pull the newest GitHub copy and merge it (no push). Returns null when GitHub has nothing newer.
export async function pullAndMerge() {
  const c = ghConf();
  if (!c.repo || !c.token) throw new Error('Set the repository and a fine-grained token in Settings → GitHub sync first.');
  const g = await api(`/repos/${c.repo}/contents/${c.path}?ref=${encodeURIComponent(c.branch)}`);
  if (g.status === 404) return null;
  if (!g.ok) throw new Error('GitHub read failed: HTTP ' + g.status);
  const sha = (await g.json()).sha;
  if (sha === S.books.meta.baseSha) return null;
  const bytes = await fetchRemoteBytes(); if (!bytes) return null;
  return mergeRemoteBytes(bytes, await gitBlobSha(bytes));
}

// Sync = pull the latest remote copy, merge it into the local one, then push. If GitHub moves again between the
// pull and the push (an append landed), GitHub rejects the write and we pull + merge once more (up to 4 times).
// force=true skips the merge and overwrites GitHub with this browser's copy.
export async function syncToGitHub(message, force = false) {
  const c = ghConf();
  if (!c.repo || !c.token) throw new Error('Set the repository and a fine-grained token in Settings → GitHub sync first.');
  const total = { added: 0, updated: 0, conflicts: 0 };
  for (let attempt = 0; attempt < 4; attempt++) {
    let sha;
    const g = await api(`/repos/${c.repo}/contents/${c.path}?ref=${encodeURIComponent(c.branch)}`);
    if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error('GitHub read failed: HTTP ' + g.status);
    if (!force && sha && sha !== S.books.meta.baseSha) {
      const bytes = await fetchRemoteBytes();
      if (bytes) {
        const rsha = await gitBlobSha(bytes);
        const st = await mergeRemoteBytes(bytes, rsha); sha = rsha;
        total.added += st.added; total.updated += st.updated; total.conflicts += st.conflicts;
      }
    }
    const bytes = await encryptedBytes();
    const body = { message: message || 'Update encrypted books', content: toBase64(bytes), branch: c.branch };
    if (sha) body.sha = sha;
    const p = await api(`/repos/${c.repo}/contents/${c.path}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    if (p.status === 409 || p.status === 422) { if (force) throw new Error('GitHub write failed: HTTP ' + p.status); continue; }  // moved under us: pull + merge again
    if (!p.ok) { let m = ''; try { m = (await p.json()).message; } catch (e) {} throw new Error('GitHub write failed: HTTP ' + p.status + ' ' + m); }
    const pj = await p.json();
    S.books.meta.dirty = false; S.books.meta.lastSync = new Date().toISOString(); S.books.meta.baseSha = pj.content?.sha || '';
    await saveBase(S.books.txns, S.books.meta.baseSha);
    await saveNow();
    S.lastSyncMerge = total.added || total.updated || total.conflicts ? total : null;
    return pj.commit?.sha;
  }
  throw new Error('GitHub kept changing while syncing. Wait a moment and press Sync again (nothing was lost).');
}
export function syncMessage(total) { return total ? 'Synced. Merged first: ' + mergeSummary(total) : 'Synced encrypted books to GitHub'; }

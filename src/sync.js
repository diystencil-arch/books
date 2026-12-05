// GitHub sync via the contents API. Token lives only in this browser's localStorage.
import { encryptedBytes, S } from './store.js';
import { toBase64, fromBase64 } from './crypto.js';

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
      const r = await api(`/repos/${c.repo}/contents/${c.path}?ref=${encodeURIComponent(c.branch)}`);
      if (r.ok) { const j = await r.json(); if (j.content) return fromBase64(j.content); }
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

export async function syncToGitHub(message, force = false) {
  const c = ghConf();
  if (!c.repo || !c.token) throw new Error('Set the repository and a fine-grained token in Settings → GitHub sync first.');
  const bytes = await encryptedBytes();
  let sha;
  const g = await api(`/repos/${c.repo}/contents/${c.path}?ref=${encodeURIComponent(c.branch)}`);
  if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error('GitHub read failed: HTTP ' + g.status);
  if (!force && sha && S.books.meta.baseSha && sha !== S.books.meta.baseSha) {
    const e = new Error('The books on GitHub changed since this browser last loaded them. Sync was stopped so nothing is overwritten. In Settings, choose "Load GitHub copy" (discards local edits) or "Sync anyway".');
    e.code = 'STALE'; throw e;
  }
  const body = { message: message || 'Update encrypted books', content: toBase64(bytes), branch: c.branch };
  if (sha) body.sha = sha;
  const p = await api(`/repos/${c.repo}/contents/${c.path}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  if (!p.ok) { let m = ''; try { m = (await p.json()).message; } catch (e) {} throw new Error('GitHub write failed: HTTP ' + p.status + ' ' + m); }
  const pj = await p.json();
  S.books.meta.dirty = false; S.books.meta.lastSync = new Date().toISOString(); S.books.meta.baseSha = pj.content?.sha || S.books.meta.baseSha;
  return pj.commit?.sha;
}

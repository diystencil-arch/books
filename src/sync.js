// GitHub sync via the contents API. Token lives only in this browser's localStorage.
import { encryptedBytes, S } from './store.js';
import { toBase64, fromBase64 } from './crypto.js';

const LS = 'books.github';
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

export async function syncToGitHub(message) {
  const c = ghConf();
  if (!c.repo || !c.token) throw new Error('Set the repository and a fine-grained token in Settings → GitHub sync first.');
  const bytes = await encryptedBytes();
  let sha;
  const g = await api(`/repos/${c.repo}/contents/${c.path}?ref=${encodeURIComponent(c.branch)}`);
  if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error('GitHub read failed: HTTP ' + g.status);
  const body = { message: message || 'Update encrypted books', content: toBase64(bytes), branch: c.branch };
  if (sha) body.sha = sha;
  const p = await api(`/repos/${c.repo}/contents/${c.path}`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  if (!p.ok) { let m = ''; try { m = (await p.json()).message; } catch (e) {} throw new Error('GitHub write failed: HTTP ' + p.status + ' ' + m); }
  S.books.meta.dirty = false; S.books.meta.lastSync = new Date().toISOString();
  return (await p.json()).commit?.sha;
}

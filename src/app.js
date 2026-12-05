import { h, $, toast, modal, field, select, confirmBox } from './ui.js';
import { S, onChange, unlockBytes, createNew, undo, redo, lock, idbGet, saveNow, mutate, saveBase, loadBase } from './store.js';
import { invalidate, uid } from './ledger.js';
import { COA_TEMPLATE } from './coa_template.js';
import { B, ownerOptions, years } from './common.js';
import { fetchRemoteBytes, syncToGitHub, syncMessage, mergeRemoteBytes, ghConf, gitBlobSha } from './sync.js';
import { mergeSummary } from './merge.js';
import { decrypt } from './crypto.js';
import { renderDashboard } from './dashboard.js';
import { renderRegister, renderRules, setRegisterFilter } from './register.js';
import { renderCOA } from './coa.js';
import { renderReconcile } from './reconcile.js';
import { renderReports } from './reports.js';
import { renderOpenItems } from './openitems.js';
import { renderSettings } from './settings.js';

const app = $('#app');
const NAV = [
  ['dashboard', 'Dashboard', '◧'], ['register', 'Transactions', '≣'], ['review', 'For review', '⚑'], ['rules', 'Bank rules', '⚙'],
  ['coa', 'Chart of accounts', '☰'], ['reconcile', 'Reconcile', '✓'], ['reports', 'Reports', '▤'], ['open', 'Open items', '?'], ['settings', 'Settings', '⚒'],
];

// ---------- unlock ----------
async function boot() {
  app.replaceChildren(h('div', { class: 'center-screen' }, h('div', { class: 'spinner' }), h('p', { class: 'muted' }, 'Loading…')));
  let local = null, remote = null;
  try { local = await idbGet('books.enc'); } catch (e) {}
  try { remote = await fetchRemoteBytes(); } catch (e) {}
  showUnlock(local, remote);
}

function showUnlock(local, remote) {
  const none = !local && !remote;
  const pass = h('input', { type: 'password', placeholder: 'Passphrase', autocomplete: 'current-password', autofocus: true });
  const err = h('p', { class: 'error' });
  const btn = h('button', { class: 'btn primary block', type: 'submit' }, 'Unlock');
  const form = h('form', { class: 'unlock-form', onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Decrypting…';
    try {
      const tryDec = async bytes => { if (!bytes) return null; try { return { bytes, ...(await decrypt(bytes, pass.value)) }; } catch (x) { return null; } };
      const L = await tryDec(local), R = await tryDec(remote);
      if (!L && !R) throw new Error('Wrong passphrase');
      const rsha = remote ? await gitBlobSha(remote) : '';
      let use = L || R, note = '', mergeIt = false;
      if (L && R) {
        const lm = L.data.meta || {};
        if (lm.baseSha && lm.baseSha === rsha) use = L;                       // same GitHub version as the one this copy came from
        else if (!lm.dirty) { use = R; note = 'Loaded the newer encrypted books from GitHub.'; }   // no unsynced edits: take the new data
        else { use = L; mergeIt = true; }                                   // unsynced local edits AND newer remote: real merge below
      } else if (!L && R) { use = R; }
      await unlockBytes(use.bytes, pass.value);
      let mergeStats = null;
      if (mergeIt) { mergeStats = await mergeRemoteBytes(remote, rsha); S.books.meta.dirty = true; note = 'Merged the newer GitHub copy into your unsynced edits: ' + mergeSummary(mergeStats) + '. Sync to GitHub to publish the result.'; }
      if (use === R) { S.books.meta.baseSha = rsha; S.books.meta.dirty = false; await saveNow(); }
      else if (remote && !S.books.meta.baseSha && !S.books.meta.dirty && L && rsha) { S.books.meta.baseSha = rsha; await saveNow(); }
      if (use === R) await saveBase(R.data.txns, rsha);
      else if (!mergeIt && S.books.meta.baseSha === rsha && !S.books.meta.dirty && !(await loadBase())) await saveBase(S.books.txns, rsha);
      S.remoteBytes = remote || null; S.remoteSha = rsha;
      if (note) setTimeout(() => (mergeStats ? modal('Merged with the newer GitHub copy', h('div', null, h('p', null, note), mergeStats.conflicts ? h('p', null, 'Conflicting transactions are flagged in For review with a "merge-conflict" tag; your version was kept and the GitHub values are listed in the memo.') : null), [{ label: 'OK', cls: 'primary', fn: () => { if (mergeStats.conflicts) location.hash = '#/review'; } }]) : toast(note)), 500);
      startApp();
    } catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Unlock'; pass.select(); }
  } }, field('Passphrase', pass), err, btn);
  const brand = h('div', { class: 'brand big' }, h('span', { class: 'logo' }, 'B'), h('span', null, 'Household Books'));
  const box = h('div', { class: 'unlock card' }, brand,
    none ? h('div', null,
      h('h2', null, 'No data yet'),
      h('p', { class: 'muted' }, 'There is no encrypted books file in this site or this browser yet. Import an encrypted backup, or start new empty books with a passphrase.'),
      h('div', { class: 'btn-col' },
        h('button', { class: 'btn primary block', onclick: () => newBooksDialog() }, 'Start new books'),
        importBtn()))
      : h('div', null, h('p', { class: 'muted' }, 'Your books are encrypted (AES-256-GCM). Enter the passphrase to decrypt them in this browser.'), form, h('div', { class: 'unlock-foot' }, importBtn(), h('span', { class: 'muted small' }, remote ? 'Encrypted file found on this site.' : 'Using the copy saved in this browser.'))),
    h('p', { class: 'muted small center' }, 'Nothing is decrypted on any server. No analytics.'));
  app.replaceChildren(h('div', { class: 'center-screen unlock-bg' }, box));
  setTimeout(() => pass.focus(), 50);
}
function importBtn() {
  const f = h('input', { type: 'file', accept: '.enc', class: 'hidden', onchange: async e => { const file = e.target.files[0]; if (!file) return; const bytes = new Uint8Array(await file.arrayBuffer()); showUnlock(bytes, null); } });
  return h('label', { class: 'btn block' }, 'Open encrypted backup…', f);
}

export function emptyBooks(names = ['Spouse 1', 'Spouse 2']) {
  const people = names.map((n, i) => ({ id: 'p' + (i + 1), name: n, hstRegistrant: false, hstNumber: '', hstPeriod: 'annual', quickMethod: false, qmRate: 8.8 }));
  return {
    meta: { version: 1, created: new Date().toISOString(), seq: 0 },
    settings: { fiscalYearStart: '01-01', lockDate: '', currency: 'CAD', province: 'ON' },
    people,
    businesses: [{ id: 'personal', name: 'Personal', owner: '', type: 'personal', active: true }],
    properties: [],
    accounts: COA_TEMPLATE.map(a => ({ id: 'a' + a.code, active: true, ...a })),
    txns: [], rules: [], reconciliations: [], openItems: [], mortgageSchedules: [], attachments: {}, taxInputs: {},
  };
}
function newBooksDialog() {
  const n1 = h('input', { placeholder: 'e.g. first name' }), n2 = h('input', { placeholder: 'e.g. first name' });
  const p1 = h('input', { type: 'password' }), p2 = h('input', { type: 'password' });
  modal('Start new books', h('div', { class: 'form-grid' }, field('Person 1', n1), field('Person 2', n2), field('Passphrase (10+ characters)', p1), field('Repeat passphrase', p2)),
    [{ label: 'Cancel' }, { label: 'Create', cls: 'primary', fn: async () => {
      if (p1.value.length < 10 || p1.value !== p2.value) { toast('Passphrases must match and be at least 10 characters'); return false; }
      await createNew(emptyBooks([n1.value || 'Person 1', n2.value || 'Person 2']), p1.value); startApp();
    } }]);
}

// ---------- shell ----------
let idleT;
function resetIdle() { clearTimeout(idleT); idleT = setTimeout(() => { if (S.books) { saveNow().finally(() => { lock(); boot(); toast('Locked after 30 minutes of inactivity'); }); } }, 30 * 60 * 1000); }

function startApp() {
  S.ui.year = years().includes(String(new Date().getFullYear())) ? String(new Date().getFullYear()) : years()[0];
  ['click', 'keydown'].forEach(ev => document.addEventListener(ev, resetIdle, { passive: true })); resetIdle();
  layout(); route();
}
function layout() {
  const nav = h('nav', { class: 'sidenav' }, h('div', { class: 'brand' }, h('span', { class: 'logo' }, 'B'), h('span', null, 'Household Books')),
    ...NAV.map(([id, label, ic]) => h('a', { href: '#/' + id, 'data-nav': id }, h('span', { class: 'ic' }, ic), h('span', null, label), id === 'review' ? h('span', { class: 'badge', id: 'review-badge' }) : null)));
  const owner = select(ownerOptions(true), S.ui.owner, { id: 'owner-sel', onchange: e => { S.ui.owner = e.target.value; route(); } });
  const year = select([...years().map(y => [y, 'FY ' + y]), ['all', 'All years']], S.ui.year, { id: 'year-sel', onchange: e => { S.ui.year = e.target.value; route(); } });
  const top = h('header', { class: 'topbar' },
    h('button', { class: 'icon-btn menu', onclick: () => document.body.classList.toggle('nav-open') }, '☰'),
    h('div', { class: 'top-filters' }, h('label', null, 'Owner ', owner), h('label', null, 'Fiscal year ', year)),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn sm', id: 'undo-btn', title: 'Undo (Ctrl+Z)', onclick: () => { const l = undo(); l ? toast('Undid: ' + l) : toast('Nothing to undo'); } }, '↶ Undo'),
    h('button', { class: 'btn sm', title: 'Redo', onclick: () => { const l = redo(); if (l) toast('Redid: ' + l); } }, '↷'),
    h('span', { class: 'save-state small muted', id: 'save-state' }),
    h('button', { class: 'btn sm primary', onclick: async () => { try { await syncToGitHub(); toast(syncMessage(S.lastSyncMerge)); window.dispatchEvent(new Event('hashchange')); } catch (e) { toast(e.message); } } }, 'Sync to GitHub'),
    h('button', { class: 'btn sm', title: 'Lock', onclick: async () => { await saveNow(); lock(); location.hash = ''; boot(); } }, '🔒 Lock'));
  app.replaceChildren(h('div', { class: 'shell' }, nav, h('div', { class: 'main' }, S.books.meta.demo ? h('div', { class: 'demo-banner' }, 'EXAMPLE DATA — demo books, not real figures') : null, top, h('main', { id: 'view' }))));
  updateTop();
}
function updateTop() {
  if (!S.books) return;
  const b = $('#review-badge'); if (b) { const n = S.books.txns.filter(t => t.review).length; b.textContent = n || ''; }
  const s = $('#save-state'); if (s) s.textContent = S.books.meta.dirty ? (S.lastSaved ? 'Saved locally · not synced' : 'Unsaved') : 'All changes synced';
}
onChange(() => { invalidate(); updateTop(); });
S.onUndo = () => route();

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const [path, qs] = raw.split('?'); const parts = path.split('/');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  return { parts, params };
}
function route() {
  if (!S.books) return;
  invalidate();
  const v = $('#view'); if (!v) return;
  const { parts, params } = parseHash();
  const page = parts[0];
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === (page === 'report' ? 'reports' : page)));
  document.body.classList.remove('nav-open');
  if (page === 'register' && params.acct) setRegisterFilter({ acct: params.acct });
  const R = { dashboard: renderDashboard, register: r => renderRegister(r, 'all'), review: r => renderRegister(r, 'review'), rules: renderRules, coa: renderCOA, reconcile: renderReconcile, reports: r => renderReports(r), report: r => renderReports(r, parts[1], parts[2], params), open: renderOpenItems, settings: renderSettings };
  (R[page] || renderDashboard)(v);
  updateTop(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
document.addEventListener('keydown', e => {
  if (!S.books) return;
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { e.preventDefault(); const l = e.shiftKey ? redo() : undo(); if (l) toast((e.shiftKey ? 'Redid: ' : 'Undid: ') + l); }
});
window.addEventListener('beforeunload', e => { if (S.books && S.books.meta.dirty) { saveNow(); } });

boot();

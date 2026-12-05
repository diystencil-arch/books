import { h, toast, modal, select, field, confirmBox, downloadBlob } from './ui.js';
import { S, mutate, undo, changePassphrase, encryptedBytes, unlockBytes, saveNow, saveBase } from './store.js';
import { uid } from './ledger.js';
import { B, ownerOptions, propOptions } from './common.js';
import { ghConf, saveGhConf, syncToGitHub, syncMessage, pullAndMerge, fetchRemoteBytes, gitBlobSha } from './sync.js';
import { mergeSummary } from './merge.js';
import { decrypt } from './crypto.js';

export function renderSettings(root) {
  const books = B(); const rerender = () => renderSettings(root);
  const sec = (title, desc, ...kids) => h('div', { class: 'card pad settings-sec' }, h('h3', null, title), desc ? h('p', { class: 'muted small' }, desc) : null, ...kids);

  // people
  const ppl = h('table', { class: 'grid' }, h('thead', null, h('tr', null, ['Name', 'HST registrant', 'HST / BN number', 'Filing period', 'Method', 'Quick-method rate'].map(x => h('th', null, x)))),
    h('tbody', null, books.people.map(p => h('tr', null,
      h('td', null, h('input', { value: p.name, onchange: e => upd('Renamed person', b => pp(b, p.id).name = e.target.value) })),
      h('td', { class: 'center' }, h('input', { type: 'checkbox', checked: !!p.hstRegistrant, onchange: e => upd('HST registrant', b => pp(b, p.id).hstRegistrant = e.target.checked) })),
      h('td', null, h('input', { value: p.hstNumber || '', placeholder: '123456789 RT0001', onchange: e => upd('HST number', b => pp(b, p.id).hstNumber = e.target.value) })),
      h('td', null, select([['annual', 'Annual'], ['quarterly', 'Quarterly'], ['monthly', 'Monthly']], p.hstPeriod || 'annual', { onchange: e => upd('HST period', b => pp(b, p.id).hstPeriod = e.target.value) })),
      h('td', null, select([['regular', 'Regular'], ['quick', 'Quick method']], p.quickMethod ? 'quick' : 'regular', { onchange: e => upd('HST method', b => pp(b, p.id).quickMethod = e.target.value === 'quick') })),
      h('td', null, select([['8.8', '8.8% (services, Ontario)'], ['4.4', '4.4% (goods resale, Ontario)']], String(p.qmRate || 8.8), { onchange: e => upd('QM rate', b => pp(b, p.id).qmRate = +e.target.value) }))))));
  function pp(b, id) { return b.people.find(x => x.id === id); }
  function upd(label, fn) { mutate(label, fn); toast(label + ' saved'); rerender(); }

  // businesses
  const biz = h('table', { class: 'grid' }, h('thead', null, h('tr', null, ['Business line', 'Owner', 'Tax form', 'Property', 'Vehicle (Chart A)', 'Default business-use %', 'Active'].map(x => h('th', null, x)))),
    h('tbody', null, books.businesses.map(bz => h('tr', null,
      h('td', null, h('input', { value: bz.name, onchange: e => upd('Business renamed', b => bb(b, bz.id).name = e.target.value) })),
      h('td', null, select([['', '—'], ...ownerOptions()], bz.owner || '', { onchange: e => upd('Business owner', b => bb(b, bz.id).owner = e.target.value) })),
      h('td', null, select([['t2125', 'T2125 business'], ['t776', 'T776 rental'], ['personal', 'Personal']], bz.type, { onchange: e => upd('Business type', b => bb(b, bz.id).type = e.target.value) })),
      h('td', null, select(propOptions(), bz.property || '', { onchange: e => upd('Business property', b => bb(b, bz.id).property = e.target.value) })),
      h('td', { class: 'center' }, h('input', { type: 'checkbox', checked: !!bz.vehicle, onchange: e => upd('Vehicle flag', b => bb(b, bz.id).vehicle = e.target.checked) })),
      h('td', null, bz.vehicle ? h('input', { type: 'number', min: 0, max: 100, value: bz.vehiclePct ?? 100, onchange: e => upd('Business-use %', b => bb(b, bz.id).vehiclePct = +e.target.value) }) : ''),
      h('td', { class: 'center' }, bz.id === 'personal' ? '' : h('input', { type: 'checkbox', checked: bz.active !== false, onchange: e => upd('Business active', b => bb(b, bz.id).active = e.target.checked) }))))));
  function bb(b, id) { return b.businesses.find(x => x.id === id); }
  const addBiz = h('button', { class: 'btn sm', onclick: () => upd('Added business line', b => b.businesses.push({ id: uid('b'), name: 'New business', owner: b.people[0]?.id, type: 't2125', active: true })) }, '+ Add business line');

  // properties
  const props = h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', null, 'Label (no addresses)'), ...books.people.map(p => h('th', null, p.name + ' %')), h('th', null, ''))),
    h('tbody', null, books.properties.map(pr => h('tr', null,
      h('td', null, h('input', { value: pr.label, onchange: e => upd('Property renamed', b => b.properties.find(x => x.id === pr.id).label = e.target.value) })),
      ...books.people.map(p => h('td', null, h('input', { type: 'number', min: 0, max: 100, step: '0.01', value: (pr.split || {})[p.id] ?? (100 / books.people.length), onchange: e => upd('Ownership split', b => { const x = b.properties.find(y => y.id === pr.id); x.split = x.split || {}; x.split[p.id] = +e.target.value; if (b.people.length === 2) { const o = b.people.find(y => y.id !== p.id); x.split[o.id] = Math.round((100 - +e.target.value) * 100) / 100; } }) }))),
      h('td', null, '')))));
  const addProp = h('button', { class: 'btn sm', onclick: () => upd('Added property', b => b.properties.push({ id: uid('p'), label: 'Property ' + (b.properties.length + 1), split: {} })) }, '+ Add property');

  // lock date
  const lock = h('input', { type: 'date', value: books.settings.lockDate || '' });
  const lockSec = sec('Year-end close & lock date', 'Transactions dated on or before the lock date cannot be edited or deleted.', h('div', { class: 'inline-inputs' }, field('Lock date', lock), h('button', { class: 'btn', onclick: () => upd('Lock date', b => b.settings.lockDate = lock.value) }, 'Save lock date'), books.settings.lockDate ? h('button', { class: 'link', onclick: () => upd('Lock date cleared', b => b.settings.lockDate = '') }, 'Clear') : null));

  // github
  const c = ghConf();
  const repo = h('input', { value: c.repo, placeholder: 'owner/repo' }), branch = h('input', { value: c.branch }), path = h('input', { value: c.path }), token = h('input', { type: 'password', value: c.token, placeholder: 'github_pat_…', autocomplete: 'off' });
  const ghSec = sec('GitHub sync', 'The token is stored only in this browser (localStorage), never in the books or the repo. Use a fine-grained token limited to this one repository with Contents: Read and write. Sync re-encrypts the books and commits data/books.enc.',
    h('div', { class: 'form-grid' }, field('Repository', repo), field('Branch', branch), field('File path', path), field('Fine-grained token', token)),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => { saveGhConf({ repo: repo.value.trim(), branch: branch.value.trim() || 'main', path: path.value.trim() || 'data/books.enc', token: token.value.trim() }); toast('GitHub settings saved in this browser'); } }, 'Save'),
      h('button', { class: 'btn primary', onclick: async () => { saveGhConf({ repo: repo.value.trim(), branch: branch.value.trim() || 'main', path: path.value.trim() || 'data/books.enc', token: token.value.trim() }); try { await syncToGitHub(); toast(syncMessage(S.lastSyncMerge)); rerender(); } catch (e) { toast(e.message); } } }, 'Sync to GitHub now'),
      h('button', { class: 'btn', title: 'Fetch the newest GitHub copy and merge it into this browser (keeps your edits, adds new transactions, flags conflicts). Does not push.', onclick: async () => { try { const st = await pullAndMerge(); toast(st ? 'Merged: ' + mergeSummary(st) : 'Already up to date with GitHub'); rerender(); } catch (e) { toast(e.message); } } }, 'Merge GitHub copy'),
      h('button', { class: 'btn', onclick: () => { saveGhConf({ ...ghConf(), token: '' }); token.value = ''; toast('Token removed from this browser'); } }, 'Forget token'),
      h('button', { class: 'btn', title: 'Replace the books in this browser with the encrypted copy on GitHub (needs the same passphrase). Unsynced local edits are discarded.', onclick: async () => {
        if (!await confirmBox('Replace the books in this browser with the GitHub copy? Unsynced local edits will be discarded (export a backup first if unsure).', 'Load GitHub copy')) return;
        const bytes = await fetchRemoteBytes(); if (!bytes) return toast('No encrypted books file found on GitHub');
        const pass = h('input', { type: 'password' });
        modal('Passphrase for the GitHub copy', field('Passphrase', pass), [{ label: 'Cancel' }, { label: 'Load', cls: 'primary', fn: async () => { try { const r = await decrypt(bytes, pass.value); const sha = await gitBlobSha(bytes); mutate('Loaded GitHub copy', b => { Object.keys(b).forEach(k => delete b[k]); Object.assign(b, r.data); b.meta.baseSha = sha; }); await saveBase(S.books.txns, sha); S.books.meta.dirty = false; await saveNow(); toast('Loaded the GitHub copy'); rerender(); } catch (e) { toast(e.message); return false; } } }]);
      } }, 'Load GitHub copy'),
      h('button', { class: 'btn', onclick: async () => { if (!await confirmBox('Overwrite the GitHub copy with the books in this browser?', 'Sync anyway')) return; try { await syncToGitHub(undefined, true); toast('Overwrote the GitHub copy'); rerender(); } catch (e) { toast(e.message); } } }, 'Overwrite GitHub')),
    books.meta.lastSync ? h('p', { class: 'muted small' }, 'Last sync: ' + books.meta.lastSync.replace('T', ' ').slice(0, 19)) : null);

  // passphrase
  const p1 = h('input', { type: 'password', autocomplete: 'new-password' }), p2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const passSec = sec('Change passphrase', 'Re-encrypts the books with a new random salt (PBKDF2-SHA256, 600,000 iterations, AES-256-GCM). Sync to GitHub afterwards so the published file uses the new passphrase. There is no recovery if you forget it — keep a backup.',
    h('div', { class: 'form-grid' }, field('New passphrase', p1), field('Repeat', p2)),
    h('button', { class: 'btn', onclick: async () => { if (p1.value.length < 10) return toast('Use at least 10 characters (a long phrase is best)'); if (p1.value !== p2.value) return toast('Passphrases do not match'); await changePassphrase(p1.value); p1.value = p2.value = ''; toast('Passphrase changed — remember to Sync to GitHub'); } }, 'Change passphrase'));

  // backup
  const file = h('input', { type: 'file', accept: '.enc,application/octet-stream' });
  const backupSec = sec('Backup', 'Exports are encrypted with your current passphrase. Importing replaces the books in this browser (you can undo).',
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: async () => { downloadBlob(`books-backup-${new Date().toISOString().slice(0, 10)}.enc`, await encryptedBytes()); } }, 'Export encrypted backup'),
      file, h('button', { class: 'btn', onclick: async () => {
        const f = file.files[0]; if (!f) return toast('Choose a backup file');
        const bytes = new Uint8Array(await f.arrayBuffer());
        const pass = h('input', { type: 'password' });
        modal('Backup passphrase', field('Passphrase used for this backup', pass), [{ label: 'Cancel' }, { label: 'Import', cls: 'primary', fn: async () => { try { const r = await decrypt(bytes, pass.value); mutate('Imported backup', b => { Object.keys(b).forEach(k => delete b[k]); Object.assign(b, r.data); }); toast('Backup imported', { label: 'Undo', fn: () => undo() }); rerender(); } catch (e) { toast(e.message); return false; } } }]);
      } }, 'Import backup')));

  root.replaceChildren(h('div', { class: 'page-head' }, h('h1', null, 'Settings')),
    sec('People', 'Each spouse files separately. HST settings drive the GST34 worksheet; when someone is a registrant, HST on their business lines posts to the ITC / HST collected accounts.', ppl),
    sec('Business lines (classes)', 'Used for P&L by class, T2125 and T776.', biz, addBiz),
    sec('Properties', 'Use labels only — never street addresses. Ownership % splits the T776 between spouses.', props, addProp),
    lockSec, ghSec, passSec, backupSec,
    sec('About', null, h('p', { class: 'small muted' }, `Books version ${books.meta.version || 1} · created ${String(books.meta.created || '').slice(0, 10)} · ${books.txns.length} transactions · ${books.accounts.length} accounts. Data is decrypted only in this browser; nothing is sent anywhere except the encrypted file when you press Sync.`)));
}

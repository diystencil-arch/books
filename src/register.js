import { h, $, money, toast, modal, confirmBox, select, field, parseCSV, esc } from './ui.js';
import { S, mutate, undo } from './store.js';
import { recordDeleted } from './merge.js';
import { today, idx, r2, uid, acctName, catSummary, amountFor, cleared, isUncategorized, txnBalanced, lockedTxn, hasReconciled, postings } from './ledger.js';
import { B, acctOptions, fundingFilter, ownerOptions, bizOptions, propOptions, personName, bizName, propLabel, curRange } from './common.js';

const RS = { q: '', acct: 'all', biz: 'all', status: 'all', from: null, to: null, page: 0, sel: new Set(), size: 100 };

function matchesStatus(t, st) {
  if (st === 'review') return !!t.review;
  if (st === 'uncat') return isUncategorized(B(), t);
  if (st === 'unrec') return !hasReconciled(t);
  if (st === 'deductible') return !!t.ded;
  return true;
}
export function filteredTxns(mode) {
  const books = B(); const rg = curRange();
  const from = RS.from ?? rg.from, to = RS.to ?? rg.to;
  const q = RS.q.trim().toLowerCase();
  return books.txns.filter(t => {
    if (mode === 'review' && !t.review) return false;
    if (S.ui.owner !== 'all' && t.owner !== S.ui.owner) return false;
    if (from && t.date < from) return false; if (to && t.date > to) return false;
    if (RS.acct !== 'all' && !postings(books, t).some(p => p.acct === RS.acct)) return false;
    if (RS.biz !== 'all' && !postings(books, t).some(p => p.biz === RS.biz)) return false;
    if (!matchesStatus(t, RS.status)) return false;
    if (q) { const hay = [t.payee, t.memo, (t.tags || []).join(' '), t.receipt, t.date, String(Math.abs(t.amount ?? ''))].join(' ').toLowerCase(); if (!hay.includes(q)) return false; }
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || (b.seq || 0) - (a.seq || 0));
}

export function setRegisterFilter(f) { Object.assign(RS, { page: 0 }, f); }

export function renderRegister(root, mode = 'all') {
  const books = B(); const I = idx(books);
  const list = filteredTxns(mode);
  const pages = Math.max(1, Math.ceil(list.length / RS.size)); if (RS.page >= pages) RS.page = pages - 1;
  const rows = list.slice(RS.page * RS.size, (RS.page + 1) * RS.size);
  RS.sel = new Set([...RS.sel].filter(id => books.txns.some(t => t.id === id)));
  const rerender = () => renderRegister(root, mode);
  const rg = curRange();

  const search = h('input', { type: 'search', placeholder: 'Search payee, memo, tag, amount…', value: RS.q, class: 'grow' });
  search.addEventListener('input', () => { RS.q = search.value; RS.page = 0; clearTimeout(search._t); search._t = setTimeout(() => { rerender(); const s = root.querySelector('input[type=search]'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 250); });
  const fAcct = select([['all', 'All accounts'], ...acctOptions(() => true, null)], RS.acct, { onchange: e => { RS.acct = e.target.value; RS.page = 0; rerender(); } });
  const fBiz = select(bizOptions(true), RS.biz, { onchange: e => { RS.biz = e.target.value; RS.page = 0; rerender(); } });
  const fSt = select([['all', 'All statuses'], ['review', 'Needs review'], ['uncat', 'Uncategorized / suspense'], ['unrec', 'Not reconciled'], ['deductible', 'Deductible']], RS.status, { onchange: e => { RS.status = e.target.value; RS.page = 0; rerender(); } });
  const fFrom = h('input', { type: 'date', value: RS.from ?? rg.from, onchange: e => { RS.from = e.target.value; rerender(); } });
  const fTo = h('input', { type: 'date', value: RS.to ?? rg.to, onchange: e => { RS.to = e.target.value; rerender(); } });

  const head = h('div', { class: 'page-head' },
    h('div', null, h('h1', null, mode === 'review' ? 'For review' : 'Transactions'),
      h('p', { class: 'muted' }, mode === 'review' ? 'Imported or flagged items. Categorize, set the owner, then Accept.' : 'Bank-feed style register. Click a row to edit; change category, owner or business inline.')),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => importCSV(rerender) }, 'Import CSV'),
      h('button', { class: 'btn', onclick: () => editTxn(null, { kind: 'journal' }, rerender) }, 'Journal entry'),
      h('button', { class: 'btn', onclick: () => editTxn(null, { transfer: true }, rerender) }, 'Transfer'),
      h('button', { class: 'btn primary', onclick: () => editTxn(null, {}, rerender) }, '+ New transaction')));

  const filters = h('div', { class: 'filters' }, search, fAcct, fBiz, fSt, fFrom, h('span', { class: 'muted' }, 'to'), fTo,
    (RS.q || RS.acct !== 'all' || RS.biz !== 'all' || RS.status !== 'all' || RS.from != null || RS.to != null) ? h('button', { class: 'link', onclick: () => { Object.assign(RS, { q: '', acct: 'all', biz: 'all', status: 'all', from: null, to: null }); rerender(); } }, 'Clear filters') : null);

  // bulk bar
  const bulk = h('div', { class: 'bulk' + (RS.sel.size ? ' show' : '') });
  if (RS.sel.size) {
    const mv = select(acctOptions(() => true, 'Move to account…'), '');
    const ow = select([['', 'Set owner…'], ...ownerOptions()], '');
    const bz = select([['', 'Set business line…'], ...bizOptions()], '');
    const pr = select([['', 'Set property…'], ['__none', '(none)'], ...B().properties.map(p => [p.id, p.label])], '');
    const tg = h('input', { placeholder: 'tag', size: 10 });
    const ids = [...RS.sel];
    const apply = (label, fn) => { const n = mutate(label, books => { let n = 0; for (const t of books.txns) if (RS.sel.has(t.id)) { if (lockedTxn(books, t)) continue; if (fn(t) !== false) n++; } return n; }); toast(`${label}: ${n} transaction(s)`, { label: 'Undo', fn: () => undo() }); rerender(); };
    bulk.append(h('strong', null, RS.sel.size + ' selected'), mv,
      h('button', { class: 'btn sm', onclick: () => { if (!mv.value) return; apply('Moved to ' + acctName(B(), mv.value), t => { if (t.kind === 'journal' || (t.splits || []).length !== 1) return false; t.splits[0].cat = mv.value; }); } }, 'Move'),
      ow, h('button', { class: 'btn sm', onclick: () => ow.value && apply('Owner set', t => { t.owner = ow.value; }) }, 'Set'),
      bz, h('button', { class: 'btn sm', onclick: () => bz.value && apply('Business line set', t => { t.biz = bz.value; (t.splits || []).forEach(s => s.biz = ''); }) }, 'Set'),
      pr, h('button', { class: 'btn sm', onclick: () => pr.value && apply('Property set', t => { t.prop = pr.value === '__none' ? '' : pr.value; (t.splits || []).forEach(s => s.prop = ''); }) }, 'Set'),
      tg, h('button', { class: 'btn sm', onclick: () => tg.value.trim() && apply('Tag added', t => { t.tags = [...new Set([...(t.tags || []), tg.value.trim()])]; }) }, '+Tag'),
      h('button', { class: 'btn sm', onclick: () => tg.value.trim() && apply('Tag removed', t => { t.tags = (t.tags || []).filter(x => x !== tg.value.trim()); }) }, '−Tag'),
      h('button', { class: 'btn sm', onclick: () => apply('Accepted', t => { t.review = false; t.tags = (t.tags || []).filter(x => x !== 'needs-review'); }) }, 'Mark reviewed'),
      h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmBox(`Delete ${ids.length} transaction(s)? You can undo.`, 'Delete')) { mutate('Deleted', b => { recordDeleted(b, b.txns.filter(t => RS.sel.has(t.id) && !lockedTxn(b, t))); b.txns = b.txns.filter(t => !RS.sel.has(t.id) || lockedTxn(b, t)); }); RS.sel.clear(); toast('Deleted', { label: 'Undo', fn: () => undo() }); rerender(); } } }, 'Delete'),
      h('button', { class: 'link', onclick: () => { RS.sel.clear(); rerender(); } }, 'Clear'));
  }

  const single = RS.acct !== 'all' && fundingFilter(I.acc[RS.acct] || {});
  const allChk = h('input', { type: 'checkbox', checked: rows.length && rows.every(t => RS.sel.has(t.id)), onchange: e => { rows.forEach(t => e.target.checked ? RS.sel.add(t.id) : RS.sel.delete(t.id)); rerender(); } });
  const thead = h('tr', null, h('th', { class: 'chk' }, allChk), h('th', null, 'Date'), h('th', null, 'Payee'), single ? null : h('th', null, 'Account'), h('th', null, 'Category'), h('th', null, 'Owner'), h('th', null, 'Business line'), h('th', null, 'Property'), h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'HST'), h('th', { title: 'Tax deductible' }, 'Ded.'), h('th', null, 'Receipt'), h('th', null, 'Memo'), h('th', null, 'Tags'), h('th', { title: 'C = cleared, R = reconciled' }, 'Rec'), mode === 'review' ? h('th', null, '') : null);
  const catOpts = acctOptions(() => true, '— uncategorized —'); const ownOpts = ownerOptions(); const bOpts = bizOptions();
  const tbody = h('tbody');
  for (const t of rows) {
    const lockd = lockedTxn(books, t);
    const amt = single ? amountFor(books, t, RS.acct) : (t.kind === 'journal' ? amountFor(books, t) : t.amount);
    const simple = t.kind !== 'journal' && (t.splits || []).length === 1 && !(single && RS.acct !== t.acct);
    const stop = e => e.stopPropagation();
    const catCell = simple && !lockd
      ? select(catOpts, t.splits[0].cat, { class: 'cell-sel' + (isUncategorized(books, t) ? ' warn' : ''), onclick: stop, onchange: e => { const v = e.target.value; mutate('Category changed', b => { const x = b.txns.find(z => z.id === t.id); x.splits[0].cat = v; }); toast('Moved to ' + acctName(B(), v), { label: 'Undo', fn: () => undo() }); rerender(); } })
      : h('span', { class: 'muted' }, catSummary(books, t, single ? RS.acct : null));
    const ownCell = lockd ? personName(t.owner) : select(ownOpts, t.owner, { class: 'cell-sel', onclick: stop, onchange: e => { const v = e.target.value; mutate('Owner changed', b => { b.txns.find(z => z.id === t.id).owner = v; }); rerender(); } });
    const bizCell = lockd ? bizName(t.biz) : select(bOpts, t.biz || 'personal', { class: 'cell-sel', onclick: stop, onchange: e => { const v = e.target.value; mutate('Business line changed', b => { const x = b.txns.find(z => z.id === t.id); x.biz = v; (x.splits || []).forEach(s => s.biz = ''); }); rerender(); } });
    const rec = single ? cleared(t, RS.acct) : (t.clr ? [...new Set(Object.values(t.clr))].sort().reverse()[0] || '' : '');
    const hst = t.kind === 'journal' ? 0 : (t.splits || []).reduce((s, x) => s + (+x.hst || 0), 0);
    const tr = h('tr', { class: (RS.sel.has(t.id) ? 'sel ' : '') + (t.review ? 'review ' : '') + (lockd ? 'locked' : ''), onclick: () => editTxn(t, {}, rerender) },
      h('td', { class: 'chk', onclick: stop }, h('input', { type: 'checkbox', checked: RS.sel.has(t.id), onchange: e => { e.target.checked ? RS.sel.add(t.id) : RS.sel.delete(t.id); rerender(); } })),
      h('td', { class: 'nowrap' }, t.date),
      h('td', { class: 'payee' }, t.payee || h('span', { class: 'muted' }, '(no payee)'), t.review ? h('span', { class: 'pill warn' }, 'review') : null, t.kind === 'journal' ? h('span', { class: 'pill' }, 'JE') : null),
      single ? null : h('td', { class: 'muted small acct', title: t.kind === 'journal' ? '' : acctName(books, t.acct) }, t.kind === 'journal' ? '' : acctName(books, t.acct)),
      h('td', null, catCell), h('td', null, ownCell), h('td', null, bizCell),
      h('td', { class: 'small' }, propLabel(t.prop)),
      h('td', { class: 'num ' + (amt < 0 ? 'neg' : 'pos') }, money(amt)),
      h('td', { class: 'num small' }, hst ? money(hst) : ''),
      h('td', { class: 'center' }, t.ded ? '✓' : ''),
      h('td', { class: 'small' }, t.receipt ? h('span', { class: 'pill', title: t.receipt }, (books.attachments && books.attachments[t.receipt]) ? '📎 image' : '📄 ' + t.receipt.slice(0, 18)) : ''),
      h('td', { class: 'memo small', title: t.memo || '' }, (t.memo || '').slice(0, 60)),
      h('td', { class: 'small' }, (t.tags || []).filter(x => x !== 'needs-review').map(x => h('span', { class: 'tag' }, x))),
      h('td', { class: 'center' }, rec ? h('span', { class: 'rec ' + rec }, rec) : ''),
      mode === 'review' ? h('td', { onclick: stop }, h('button', { class: 'btn sm primary', onclick: () => { mutate('Accepted', b => { const x = b.txns.find(z => z.id === t.id); x.review = false; x.tags = (x.tags || []).filter(y => y !== 'needs-review'); }); toast('Accepted ' + (t.payee || ''), { label: 'Undo', fn: () => undo() }); rerender(); } }, 'Accept')) : null);
    tbody.append(tr);
  }
  const total = list.reduce((s, t) => s + (single ? amountFor(books, t, RS.acct) : (t.kind === 'journal' ? 0 : t.amount)), 0);
  const pager = h('div', { class: 'pager' }, h('span', { class: 'muted' }, `${list.length} transactions · net ${money(total)}`),
    h('span', { class: 'grow' }),
    h('button', { class: 'btn sm', disabled: RS.page === 0 || null, onclick: () => { RS.page--; rerender(); } }, '‹ Prev'),
    h('span', null, ` Page ${RS.page + 1} / ${pages} `),
    h('button', { class: 'btn sm', disabled: RS.page >= pages - 1 || null, onclick: () => { RS.page++; rerender(); } }, 'Next ›'));
  root.replaceChildren(head, filters, bulk, h('div', { class: 'card table-wrap' }, h('table', { class: 'grid register' }, h('thead', null, thead), tbody), rows.length ? null : h('div', { class: 'empty' }, 'No transactions match.')), pager);
}

// ---------- transaction editor ----------
export function editTxn(t0, preset = {}, after) {
  const books = B(); const I = idx(books);
  const isNew = !t0;
  const t = t0 ? JSON.parse(JSON.stringify(t0)) : {
    id: uid('t'), date: today(), payee: '', owner: S.ui.owner !== 'all' ? S.ui.owner : books.people[0]?.id, kind: preset.kind || 'entry',
    acct: '', amount: 0, biz: 'personal', prop: '', splits: [{ cat: '', amount: 0, hst: 0 }], lines: [{ acct: '', amount: 0 }, { acct: '', amount: 0 }], tags: [], memo: '', receipt: '', ded: false, review: false, clr: {},
  };
  if (t0 && lockedTxn(books, t0)) { toast('This transaction is on or before the lock date (' + books.settings.lockDate + ') and cannot be edited.'); }
  const body = h('div', { class: 'txn-editor' });
  let dir = (t.kind === 'entry' && t.amount > 0) ? 'in' : 'out';
  if (preset.transfer) dir = 'out';

  const draw = () => {
    body.replaceChildren();
    const date = h('input', { type: 'date', value: t.date, onchange: e => t.date = e.target.value });
    const payee = h('input', { value: t.payee || '', list: 'payees', oninput: e => t.payee = e.target.value });
    const owner = select(ownerOptions(), t.owner, { onchange: e => t.owner = e.target.value });
    const biz = select(bizOptions(), t.biz || 'personal', { onchange: e => t.biz = e.target.value });
    const prop = select(propOptions(), t.prop || '', { onchange: e => t.prop = e.target.value });
    const kind = select([['entry', 'Money in / out (with splits)'], ['journal', 'Journal entry (debits & credits)']], t.kind, { onchange: e => { t.kind = e.target.value; if (t.kind === 'journal' && !(t.lines || []).length) t.lines = [{ acct: '', amount: 0 }, { acct: '', amount: 0 }]; if (t.kind === 'entry' && !(t.splits || []).length) t.splits = [{ cat: '', amount: 0, hst: 0 }]; draw(); } });
    body.append(h('div', { class: 'form-grid' }, field('Date', date), field('Payee / description', payee), field('Owner (whose return)', owner), field('Type', kind), field('Business line', biz), field('Property', prop)));
    const dl = h('datalist', { id: 'payees' }); [...new Set(books.txns.map(x => x.payee).filter(Boolean))].slice(0, 400).forEach(p => dl.append(h('option', { value: p }))); body.append(dl);

    if (t.kind === 'entry') {
      const sgn = dir === 'out' ? 1 : -1; // split amounts stored as -amount direction
      const acct = select(acctOptions(fundingFilter, '— bank / card / cash account —'), t.acct, { onchange: e => t.acct = e.target.value });
      const dirSel = select([['out', 'Money out (expense, payment)'], ['in', 'Money in (deposit, refund, sale)']], dir, { onchange: e => { const old = dir; dir = e.target.value; if (old !== dir) (t.splits || []).forEach(s => s.amount = -s.amount); draw(); } });
      body.append(h('div', { class: 'form-grid' }, field(preset.transfer ? 'Transfer from account' : 'Paid from / deposited to', acct), field('Direction', dirSel)));
      const tbl = h('table', { class: 'grid splits' }, h('thead', null, h('tr', null, h('th', null, preset.transfer ? 'Transfer to account' : 'Category (account)'), h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'HST incl.'), h('th', null, 'Business line'), h('th', null, 'Property'), h('th', null, 'Memo'), h('th', null, ''))));
      const tb = h('tbody'); tbl.append(tb);
      const totalEl = h('strong');
      const recalc = () => { const tot = r2(t.splits.reduce((s, x) => s + sgn * r2(x.amount), 0)); totalEl.textContent = money(tot); };
      t.splits.forEach((s, i) => {
        tb.append(h('tr', null,
          h('td', null, select(acctOptions(), s.cat, { onchange: e => s.cat = e.target.value })),
          h('td', null, h('input', { type: 'number', step: '0.01', class: 'num', value: r2(sgn * s.amount) || '', oninput: e => { s.amount = r2(sgn * +e.target.value); recalc(); } })),
          h('td', null, h('input', { type: 'number', step: '0.01', class: 'num', value: s.hst || '', oninput: e => s.hst = r2(+e.target.value) })),
          h('td', null, select([['', '(same as txn)'], ...bizOptions()], s.biz || '', { onchange: e => s.biz = e.target.value })),
          h('td', null, select([['', '(same as txn)'], ...B().properties.map(p => [p.id, p.label])], s.prop || '', { onchange: e => s.prop = e.target.value })),
          h('td', null, h('input', { value: s.memo || '', oninput: e => s.memo = e.target.value })),
          h('td', null, t.splits.length > 1 ? h('button', { class: 'icon-btn', title: 'Remove line', onclick: () => { t.splits.splice(i, 1); draw(); } }, '×') : null)));
      });
      recalc();
      body.append(tbl, h('div', { class: 'split-foot' }, h('button', { class: 'link', onclick: () => { t.splits.push({ cat: '', amount: 0, hst: 0 }); draw(); } }, '+ Add split line'), h('span', { class: 'grow' }), h('span', null, 'Total: '), totalEl));
    } else {
      const tbl = h('table', { class: 'grid splits' }, h('thead', null, h('tr', null, h('th', null, 'Account'), h('th', { class: 'num' }, 'Debit'), h('th', { class: 'num' }, 'Credit'), h('th', null, 'Business line'), h('th', null, 'Memo'), h('th', null, ''))));
      const tb = h('tbody'); tbl.append(tb); const diffEl = h('strong');
      const recalc = () => { const d = r2(t.lines.reduce((s, l) => s + r2(l.amount), 0)); diffEl.textContent = d ? 'Out of balance by ' + money(d) : 'Balanced'; diffEl.className = d ? 'neg' : 'pos'; };
      t.lines.forEach((l, i) => {
        tb.append(h('tr', null,
          h('td', null, select(acctOptions(), l.acct, { onchange: e => l.acct = e.target.value })),
          h('td', null, h('input', { type: 'number', step: '0.01', class: 'num', value: l.amount > 0 ? l.amount : '', oninput: e => { l.amount = r2(+e.target.value); recalc(); } })),
          h('td', null, h('input', { type: 'number', step: '0.01', class: 'num', value: l.amount < 0 ? -l.amount : '', oninput: e => { l.amount = -r2(+e.target.value); recalc(); } })),
          h('td', null, select([['', '(same as txn)'], ...bizOptions()], l.biz || '', { onchange: e => l.biz = e.target.value })),
          h('td', null, h('input', { value: l.memo || '', oninput: e => l.memo = e.target.value })),
          h('td', null, t.lines.length > 2 ? h('button', { class: 'icon-btn', onclick: () => { t.lines.splice(i, 1); draw(); } }, '×') : null)));
      });
      recalc();
      body.append(tbl, h('div', { class: 'split-foot' }, h('button', { class: 'link', onclick: () => { t.lines.push({ acct: '', amount: 0 }); draw(); } }, '+ Add line'), h('span', { class: 'grow' }), diffEl));
    }
    const tags = h('input', { value: (t.tags || []).join(', '), placeholder: 'comma separated', oninput: e => t.tags = e.target.value.split(',').map(x => x.trim()).filter(Boolean) });
    const memo = h('textarea', { rows: 2, oninput: e => t.memo = e.target.value }, t.memo || '');
    const receipt = h('input', { value: t.receipt || '', placeholder: 'receipt filename', oninput: e => t.receipt = e.target.value });
    const file = h('input', { type: 'file', accept: 'image/*,application/pdf', onchange: e => attach(e.target.files[0]) });
    const att = books.attachments && t.receipt && books.attachments[t.receipt];
    body.append(h('div', { class: 'form-grid' },
      field('Tags', tags), field('Statement reference', h('input', { value: t.statementRef || '', oninput: e => t.statementRef = e.target.value })),
      field('Receipt reference', receipt, 'Images are not stored in the repo. Small images (≤ 250 KB) can be attached inside the encrypted books.'),
      field('Attach image (optional)', file, att ? 'Attached ✓' : '')),
      field('Memo / notes', memo),
      h('div', { class: 'checks' },
        h('label', null, h('input', { type: 'checkbox', checked: t.ded, onchange: e => t.ded = e.target.checked }), ' Tax deductible'),
        h('label', null, h('input', { type: 'checkbox', checked: t.review, onchange: e => t.review = e.target.checked }), ' Needs review')),
      ...(att && /^data:image/.test(att) ? [h('img', { src: att, class: 'receipt-thumb', alt: 'receipt' })] : []));
    if (t0 && hasReconciled(t0)) body.prepend(h('div', { class: 'notice' }, 'This transaction is part of a completed reconciliation. Changing its amount or account will put that reconciliation out of balance.'));
  };
  const attach = (f) => {
    if (!f) return;
    if (!t.receipt) t.receipt = f.name;
    if (f.size > 250 * 1024) { toast('Image is larger than 250 KB — only the filename is linked.'); draw(); return; }
    const r = new FileReader(); r.onload = () => { t._attach = { name: t.receipt, data: r.result }; toast('Image will be stored encrypted when you save.'); }; r.readAsDataURL(f);
  };
  draw();

  const save = () => {
    if (t0 && lockedTxn(books, t0)) { toast('Locked period — change the lock date in Settings first.'); return false; }
    if (!t.date) { toast('Date is required'); return false; }
    if (t.kind === 'entry') {
      if (!t.acct) { toast('Choose the bank / card / cash account'); return false; }
      t.splits = t.splits.filter(s => s.cat || s.amount);
      if (!t.splits.length) { toast('Add at least one category line'); return false; }
      t.amount = r2(-t.splits.reduce((s, x) => s + r2(x.amount), 0));
      delete t.lines;
    } else {
      t.lines = t.lines.filter(l => l.acct || l.amount);
      if (t.lines.some(l => !l.acct)) { toast('Every line needs an account'); return false; }
      if (!txnBalanced(t)) { toast('Debits must equal credits'); return false; }
      delete t.splits; delete t.acct; t.amount = 0;
    }
    if (t.review === false) t.tags = (t.tags || []).filter(x => x !== 'needs-review');
    const a = t._attach; delete t._attach;
    mutate(isNew ? 'Added transaction' : 'Edited transaction', b => {
      if (a) { b.attachments = b.attachments || {}; b.attachments[a.name] = a.data; }
      if (isNew) { t.seq = (b.meta.seq = (b.meta.seq || 0) + 1); b.txns.push(t); } else { const i = b.txns.findIndex(x => x.id === t.id); b.txns[i] = t; }
    });
    toast(isNew ? 'Transaction added' : 'Transaction saved', { label: 'Undo', fn: () => { undo(); after && after(); } });
    after && after();
  };
  const btns = [];
  if (!isNew) {
    btns.push({ label: 'Delete', cls: 'danger left', fn: async () => { if (lockedTxn(books, t0)) { toast('Locked period'); return false; } mutate('Deleted transaction', b => { recordDeleted(b, b.txns.filter(x => x.id === t.id)); b.txns = b.txns.filter(x => x.id !== t.id); }); toast('Deleted', { label: 'Undo', fn: () => { undo(); after && after(); } }); after && after(); } });
    btns.push({ label: 'Duplicate', fn: () => { const c = JSON.parse(JSON.stringify(t0)); c.id = uid('t'); delete c.sid; delete c.sidAlso; delete c.syncedStmt; c.statementRef = ''; c.clr = {}; c.review = true; mutate('Duplicated', b => { c.seq = (b.meta.seq = (b.meta.seq || 0) + 1); b.txns.push(c); }); toast('Duplicated (marked for review)', { label: 'Undo', fn: () => { undo(); after && after(); } }); after && after(); } });
  }
  btns.push({ label: 'Cancel' }, { label: 'Save', cls: 'primary', fn: save });
  modal(isNew ? (preset.transfer ? 'New transfer' : t.kind === 'journal' ? 'New journal entry' : 'New transaction') : 'Edit transaction', body, btns, { wide: true, sticky: true });
}

// ---------- bank rules ----------
export function ruleMatches(r, desc, amount) {
  if (r.active === false || !r.match) return false;
  if (r.dir === 'in' && amount <= 0) return false; if (r.dir === 'out' && amount >= 0) return false;
  const d = (desc || '').toUpperCase();
  if (r.match.startsWith('/') && r.match.lastIndexOf('/') > 0) { try { const i = r.match.lastIndexOf('/'); return new RegExp(r.match.slice(1, i), r.match.slice(i + 1) || 'i').test(desc); } catch (e) { return false; } }
  return r.match.toUpperCase().split('|').some(m => m.trim() && d.includes(m.trim()));
}
export function applyRule(books, t, desc) {
  const r = (books.rules || []).find(r => ruleMatches(r, desc, t.amount)); if (!r) return null;
  const s = r.set || {};
  if (s.payee) t.payee = s.payee;
  if (s.cat && t.splits && t.splits.length === 1) t.splits[0].cat = s.cat;
  if (s.owner) t.owner = s.owner; if (s.biz) t.biz = s.biz; else if (s.bizByOwner && s.bizByOwner[t.owner]) t.biz = s.bizByOwner[t.owner]; if (s.prop) t.prop = s.prop;
  if (s.tags) t.tags = [...new Set([...(t.tags || []), ...s.tags.split(',').map(x => x.trim()).filter(Boolean)])];
  if (s.memo) t.memo = (t.memo ? t.memo + '; ' : '') + s.memo;
  return r;
}

export function renderRules(root) {
  const books = B(); const rerender = () => renderRules(root);
  const head = h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Bank rules'), h('p', { class: 'muted' }, 'Rules run on CSV import (first match wins). Match text is case-insensitive; use | for alternatives or /regex/.')),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => runRulesOnReview(rerender) }, 'Run rules on For-review items'), h('button', { class: 'btn primary', onclick: () => editRule(null, rerender) }, '+ New rule')));
  const tb = h('tbody');
  (books.rules || []).forEach((r, i) => tb.append(h('tr', { class: r.active === false ? 'muted' : '', onclick: () => editRule(r, rerender) },
    h('td', null, i + 1), h('td', null, r.name || ''), h('td', null, h('code', null, r.match)), h('td', null, { any: 'Any', in: 'Money in', out: 'Money out' }[r.dir || 'any']),
    h('td', null, r.set?.cat ? acctName(books, r.set.cat) : ''), h('td', null, r.set?.owner ? personName(r.set.owner) : ''), h('td', null, r.set?.biz ? bizName(r.set.biz) : ''), h('td', null, r.set?.prop ? propLabel(r.set.prop) : ''), h('td', { class: 'small' }, r.set?.tags || ''),
    h('td', { onclick: e => e.stopPropagation() }, h('button', { class: 'icon-btn', title: 'Move up', onclick: () => { if (!i) return; mutate('Rule order', b => { const [x] = b.rules.splice(i, 1); b.rules.splice(i - 1, 0, x); }); rerender(); } }, '↑')))));
  root.replaceChildren(head, h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, ['#', 'Name', 'Match', 'Direction', 'Category', 'Owner', 'Business', 'Property', 'Tags', ''].map(x => h('th', null, x)))), tb), (books.rules || []).length ? null : h('div', { class: 'empty' }, 'No rules yet.')));
}
function editRule(r0, after) {
  const r = r0 ? JSON.parse(JSON.stringify(r0)) : { id: uid('r'), name: '', match: '', dir: 'any', set: {}, active: true };
  const s = r.set;
  const body = h('div', { class: 'form-grid' },
    field('Rule name', h('input', { value: r.name, oninput: e => r.name = e.target.value })),
    field('Description contains', h('input', { value: r.match, oninput: e => r.match = e.target.value }), 'e.g. ETSY CANADA  ·  A|B  ·  /regex/i'),
    field('Direction', select([['any', 'Any'], ['in', 'Money in'], ['out', 'Money out']], r.dir, { onchange: e => r.dir = e.target.value })),
    field('Set payee', h('input', { value: s.payee || '', oninput: e => s.payee = e.target.value })),
    field('Set category', select(acctOptions(() => true, '(leave)'), s.cat || '', { onchange: e => s.cat = e.target.value })),
    field('Set owner', select([['', '(leave)'], ...ownerOptions()], s.owner || '', { onchange: e => s.owner = e.target.value })),
    field('Set business line', select([['', '(leave)'], ...bizOptions()], s.biz || '', { onchange: e => s.biz = e.target.value })),
    field('Set property', select(propOptions(), s.prop || '', { onchange: e => s.prop = e.target.value })),
    field('Add tags', h('input', { value: s.tags || '', oninput: e => s.tags = e.target.value })),
    field('Add memo', h('input', { value: s.memo || '', oninput: e => s.memo = e.target.value })),
    h('label', { class: 'checks' }, h('input', { type: 'checkbox', checked: r.active !== false, onchange: e => r.active = e.target.checked }), ' Active'));
  const btns = [{ label: 'Cancel' }, { label: 'Save rule', cls: 'primary', fn: () => { if (!r.match) { toast('Match text required'); return false; } mutate('Saved rule', b => { b.rules = b.rules || []; const i = b.rules.findIndex(x => x.id === r.id); i >= 0 ? b.rules[i] = r : b.rules.push(r); }); after(); } }];
  if (r0) btns.unshift({ label: 'Delete', cls: 'danger left', fn: () => { mutate('Deleted rule', b => { b.rules = b.rules.filter(x => x.id !== r.id); }); toast('Rule deleted', { label: 'Undo', fn: () => { undo(); after(); } }); after(); } });
  modal(r0 ? 'Edit rule' : 'New rule', body, btns, { wide: true });
}
function runRulesOnReview(after) {
  const n = mutate('Ran bank rules', b => { let n = 0; for (const t of b.txns) if (t.review && t.kind !== 'journal') { if (applyRule(b, t, (t.rawDesc || t.payee || '') + ' ' + (t.memo || ''))) n++; } return n; });
  toast(`Rules applied to ${n} item(s)`, { label: 'Undo', fn: () => { undo(); after(); } }); after();
}

// ---------- CSV import ----------
function parseDate(s, fmt) {
  s = (s || '').trim(); let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) { let [a, b, y] = [m[1], m[2], m[3]]; if (y.length === 2) y = '20' + y; const [mo, d] = fmt === 'dmy' ? [b, a] : [a, b]; return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`; }
  const d = new Date(s); return isNaN(d) ? '' : d.toISOString().slice(0, 10);
}
const num = s => { s = String(s || '').replace(/[$,\s]/g, ''); if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1); return s === '' ? 0 : +s; };

export function importCSV(after) {
  const books = B(); const st = { rows: null, hasHeader: true, map: {}, acct: '', owner: S.ui.owner !== 'all' ? S.ui.owner : books.people[0]?.id, fmt: 'mdy', flip: false };
  const body = h('div');
  const draw = () => {
    body.replaceChildren();
    body.append(h('p', { class: 'muted' }, 'The file is read in your browser only. Imported lines land in For review with bank rules applied and possible duplicates unticked.'),
      field('CSV file', h('input', { type: 'file', accept: '.csv,text/csv', onchange: async e => { const f = e.target.files[0]; if (!f) return; st.rows = parseCSV(await f.text()); guess(); draw(); } })));
    if (!st.rows) return;
    const cols = st.rows[0].map((c, i) => [String(i), (st.hasHeader ? c : 'Column ' + (i + 1)) + ' — e.g. ' + (st.rows[st.hasHeader ? 1 : 0]?.[i] ?? '').slice(0, 24)]);
    const colSel = (k, blank) => select([['', blank || '(none)'], ...cols], st.map[k] ?? '', { onchange: e => { st.map[k] = e.target.value; draw(); } });
    body.append(h('div', { class: 'form-grid' },
      h('label', { class: 'checks' }, h('input', { type: 'checkbox', checked: st.hasHeader, onchange: e => { st.hasHeader = e.target.checked; draw(); } }), ' First row is a header'),
      field('Import into account', select(acctOptions(fundingFilter), st.acct, { onchange: e => { st.acct = e.target.value; draw(); } })),
      field('Owner', select(ownerOptions(), st.owner, { onchange: e => st.owner = e.target.value })),
      field('Date column', colSel('date')), field('Date format (if not YYYY-MM-DD)', select([['mdy', 'MM/DD/YYYY'], ['dmy', 'DD/MM/YYYY']], st.fmt, { onchange: e => { st.fmt = e.target.value; draw(); } })),
      field('Description column', colSel('desc')), field('Amount column (signed)', colSel('amount', '(use debit/credit)')),
      field('Withdrawal / debit column', colSel('debit')), field('Deposit / credit column', colSel('credit')),
      h('label', { class: 'checks' }, h('input', { type: 'checkbox', checked: st.flip, onchange: e => { st.flip = e.target.checked; draw(); } }), ' Flip sign (card statements where charges are positive)')));
    const prev = build().slice(0, 300);
    const tb = h('tbody');
    prev.forEach(p => tb.append(h('tr', { class: p.dup ? 'review' : '' }, h('td', { class: 'chk' }, h('input', { type: 'checkbox', checked: p.keep, onchange: e => p.keep = e.target.checked })), h('td', null, p.t.date || h('span', { class: 'neg' }, 'bad date')), h('td', null, p.desc), h('td', { class: 'num' }, money(p.t.amount)), h('td', { class: 'small' }, p.t.splits[0].cat ? acctName(books, p.t.splits[0].cat) : '—'), h('td', { class: 'small' }, p.rule ? p.rule.name || p.rule.match : ''), h('td', null, p.dup ? h('span', { class: 'pill warn' }, 'possible duplicate') : ''))));
    st.preview = prev;
    body.append(h('h4', null, `Preview (${prev.length} lines)`), h('div', { class: 'table-wrap tall' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, ['', 'Date', 'Description', 'Amount', 'Category', 'Rule', ''].map(x => h('th', null, x)))), tb)));
  };
  const guess = () => {
    const hd = st.rows[0].map(c => c.toLowerCase());
    const f = re => { const i = hd.findIndex(c => re.test(c)); return i >= 0 ? String(i) : ''; };
    st.map = { date: f(/date/) || '0', desc: f(/desc|payee|memo|detail|name/) || '1', amount: f(/^amount|amount$/), debit: f(/debit|withdraw/), credit: f(/credit|deposit/) };
    if (!hd.some(c => /date|amount|desc/.test(c))) { st.hasHeader = false; st.map = { date: '0', desc: '1', debit: '2', credit: '3', amount: '' }; }
  };
  const build = () => {
    const data = st.hasHeader ? st.rows.slice(1) : st.rows; const I = idx(books);
    return data.map(r => {
      const desc = (r[st.map.desc] ?? '').trim();
      let amt = st.map.amount !== '' && st.map.amount != null ? num(r[st.map.amount]) : (num(r[st.map.credit]) - num(r[st.map.debit]));
      if (st.flip) amt = -amt; amt = r2(amt);
      const t = { id: uid('t'), date: parseDate(r[st.map.date], st.fmt), payee: desc.slice(0, 80), rawDesc: desc, owner: st.owner, kind: 'entry', acct: st.acct, amount: amt, biz: 'personal', prop: '', splits: [{ cat: amt < 0 ? I.role.uncatExpense : I.role.uncatIncome, amount: -amt, hst: 0 }], tags: ['imported'], memo: '', receipt: '', ded: false, review: true, clr: {} };
      const rule = applyRule(books, t, desc); t.splits[0].amount = -t.amount;
      const dup = st.acct && books.txns.some(x => x.kind !== 'journal' && (x.acct === st.acct || (x.splits || []).some(s => s.cat === st.acct)) && Math.abs(Math.abs(amountForAcct(x, st.acct)) - Math.abs(amt)) < 0.005 && Math.sign(amountForAcct(x, st.acct)) === Math.sign(amt) && Math.abs((new Date(x.date) - new Date(t.date)) / 864e5) <= 3);
      return { t, desc, rule, dup, keep: !dup && !!t.date };
    });
  };
  const amountForAcct = (x, a) => amountFor(books, x, a);
  draw();
  modal('Import bank / card CSV', body, [{ label: 'Cancel' }, { label: 'Import selected', cls: 'primary', fn: () => {
    if (!st.preview) { toast('Choose a file'); return false; } if (!st.acct) { toast('Choose the account to import into'); return false; }
    const keep = st.preview.filter(p => p.keep && p.t.date);
    mutate('Imported CSV', b => { keep.forEach(p => { p.t.acct = st.acct; p.t.seq = (b.meta.seq = (b.meta.seq || 0) + 1); b.txns.push(p.t); }); });
    toast(`Imported ${keep.length} line(s) into For review`, { label: 'Undo', fn: () => { undo(); after(); } }); after();
  } }], { wide: true, sticky: true });
}

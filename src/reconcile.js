import { h, money, toast, modal, select, field, confirmBox, toCSV, downloadBlob } from './ui.js';
import { mutate, undo } from './store.js';
import { idx, r2, uid, acctName, allPostings, cleared } from './ledger.js';
import { B, acctOptions, fundingFilter, personName } from './common.js';

// state for an in-progress reconciliation (persisted in books.recDraft so it survives reloads)
export function renderReconcile(root) {
  const books = B(); const I = idx(books); const rerender = () => renderReconcile(root);
  const d = books.recDraft || null;
  const head = h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Reconcile'), h('p', { class: 'muted' }, 'Match your books to a bank or card statement. Tick each item that appears on the statement until the difference is 0.00, then finish to lock them.')));
  if (!d) {
    const st = { acct: '', end: '', bal: '' };
    const acct = select(acctOptions(fundingFilter, '— account —'), '', { onchange: e => st.acct = e.target.value });
    const start = h('div', { class: 'card pad' }, h('h3', null, 'Start a reconciliation'),
      h('div', { class: 'form-grid' }, field('Account', acct), field('Statement ending date', h('input', { type: 'date', onchange: e => st.end = e.target.value })),
        field('Statement ending balance', h('input', { type: 'number', step: '0.01', oninput: e => st.bal = e.target.value }), 'For credit cards enter the amount owed as a positive number.')),
      h('button', { class: 'btn primary', onclick: () => {
        if (!st.acct || !st.end || st.bal === '') { toast('Account, end date and ending balance are required'); return; }
        mutate('Started reconciliation', b => { b.recDraft = { acct: st.acct, end: st.end, bal: +st.bal, started: new Date().toISOString() }; }); rerender();
      } }, 'Start reconciling'));
    root.replaceChildren(head, start, history(books, rerender));
    return;
  }
  const a = I.acc[d.acct]; const liab = a && a.type === 'liability';
  const target = liab ? -d.bal : d.bal;
  const ps = allPostings(books, { acct: d.acct, to: d.end });
  const opening = a && a.opening && a.opening.amount && a.opening.date <= d.end ? +a.opening.amount : 0;
  const recon = r2(opening + ps.filter(p => cleared(p.txn, d.acct) === 'R').reduce((s, p) => s + p.amount, 0));
  const open = ps.filter(p => cleared(p.txn, d.acct) !== 'R').sort((x, y) => x.date.localeCompare(y.date));
  const isC = p => cleared(p.txn, d.acct) === 'C';
  const clearedSum = r2(recon + open.filter(isC).reduce((s, p) => s + p.amount, 0));
  const diff = r2(target - clearedSum);
  const disp = v => money(liab ? -v : v);
  const toggle = (t, on) => mutate('Tick', b => { const x = b.txns.find(z => z.id === t.id); x.clr = x.clr || {}; if (on) x.clr[d.acct] = 'C'; else delete x.clr[d.acct]; });
  const summary = h('div', { class: 'rec-summary card' },
    h('div', null, h('small', null, 'Statement ending balance'), h('strong', null, disp(target))),
    h('div', null, h('small', null, 'Beginning (reconciled) balance'), h('strong', null, disp(recon))),
    h('div', null, h('small', null, 'Cleared balance'), h('strong', null, disp(clearedSum))),
    h('div', { class: diff === 0 ? 'ok' : 'bad' }, h('small', null, 'Difference'), h('strong', null, money(liab ? -diff : diff))),
    h('div', { class: 'btn-col' },
      h('button', { class: 'btn primary', disabled: diff !== 0 || null, onclick: () => finish() }, 'Finish now'),
      h('button', { class: 'btn', onclick: () => { toast('Progress saved — ticks are kept as cleared (C).'); } }, 'Save for later'),
      h('button', { class: 'link', onclick: async () => { if (await confirmBox('Cancel this reconciliation? Ticked items stay cleared (C).', 'Cancel reconciliation')) { mutate('Cancelled reconciliation', b => { delete b.recDraft; }); rerender(); } } }, 'Cancel')));
  const finish = () => {
    const items = open.filter(isC);
    mutate('Finished reconciliation', b => {
      for (const p of items) { const x = b.txns.find(z => z.id === p.txn.id); x.clr[d.acct] = 'R'; }
      b.reconciliations = b.reconciliations || [];
      b.reconciliations.push({ id: uid('rec'), acct: d.acct, end: d.end, bal: d.bal, begin: liab ? -recon : recon, completed: new Date().toISOString(), items: items.map(p => ({ txn: p.txn.id, date: p.date, payee: p.txn.payee, amount: p.amount })) });
      delete b.recDraft;
    });
    toast(`Reconciled ${items.length} item(s) for ${acctName(B(), d.acct)}`); rerender();
  };
  const all = h('input', { type: 'checkbox', checked: open.length && open.every(isC), onchange: e => { mutate('Tick all', b => { for (const p of open) { const x = b.txns.find(z => z.id === p.txn.id); x.clr = x.clr || {}; if (e.target.checked) x.clr[d.acct] = 'C'; else delete x.clr[d.acct]; } }); rerender(); } });
  const tb = h('tbody');
  open.forEach(p => tb.append(h('tr', { class: isC(p) ? 'sel' : '', onclick: () => { toggle(p.txn, !isC(p)); rerender(); } },
    h('td', { class: 'chk' }, h('input', { type: 'checkbox', checked: isC(p) })), h('td', null, p.date), h('td', null, p.txn.payee || ''), h('td', { class: 'small muted' }, personName(p.txn.owner)), h('td', { class: 'small muted' }, (p.txn.memo || '').slice(0, 50)),
    h('td', { class: 'num' }, p.amount < 0 ? money(-p.amount) : ''), h('td', { class: 'num' }, p.amount > 0 ? money(p.amount) : ''))));
  root.replaceChildren(head,
    h('div', { class: 'card pad' }, h('h3', null, `${acctName(books, d.acct)} — statement ending ${d.end}`), h('p', { class: 'muted small' }, `${open.length} unreconciled item(s) up to the statement date. Click a row to tick it.`)),
    summary,
    h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { class: 'chk' }, all), h('th', null, 'Date'), h('th', null, 'Payee'), h('th', null, 'Owner'), h('th', null, 'Memo'), h('th', { class: 'num' }, liab ? 'Charge' : 'Payment'), h('th', { class: 'num' }, liab ? 'Payment' : 'Deposit'))), tb), open.length ? null : h('div', { class: 'empty' }, 'Nothing to reconcile up to this date.')),
    history(books, rerender));
}

function history(books, rerender) {
  const recs = (books.reconciliations || []).slice().sort((a, b) => b.completed.localeCompare(a.completed));
  const tb = h('tbody');
  recs.forEach(r => tb.append(h('tr', null, h('td', null, acctName(books, r.acct)), h('td', null, r.end), h('td', { class: 'num' }, money(r.bal)), h('td', { class: 'num' }, r.items.length), h('td', { class: 'small' }, r.completed.replace('T', ' ').slice(0, 16)),
    h('td', { class: 'nowrap' }, h('button', { class: 'btn sm', onclick: () => report(books, r) }, 'View report'), ' ',
      h('button', { class: 'btn sm', onclick: async () => { if (await confirmBox('Undo this reconciliation? Its items go back to cleared (C).', 'Undo reconciliation')) { mutate('Undid reconciliation', b => { for (const it of r.items) { const x = b.txns.find(z => z.id === it.txn); if (x && x.clr) x.clr[r.acct] = 'C'; } b.reconciliations = b.reconciliations.filter(z => z.id !== r.id); }); toast('Reconciliation undone', { label: 'Undo', fn: () => { undo(); rerender(); } }); rerender(); } } }, 'Undo')))));
  return h('div', null, h('h3', { class: 'section-title' }, 'Reconciliation history'), h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, ['Account', 'Statement date', 'Ending balance', 'Items', 'Completed', ''].map(x => h('th', null, x)))), tb), recs.length ? null : h('div', { class: 'empty' }, 'No reconciliations yet.')));
}

function report(books, r) {
  const rows = [['Date', 'Payee', 'Amount']].concat(r.items.map(i => [i.date, i.payee || '', i.amount.toFixed(2)]));
  const tb = h('tbody'); r.items.forEach(i => tb.append(h('tr', null, h('td', null, i.date), h('td', null, i.payee || ''), h('td', { class: 'num' }, money(i.amount)))));
  modal(`Reconciliation report — ${acctName(books, r.acct)} — ${r.end}`, h('div', null, h('p', null, `Beginning balance ${money(r.begin)} · Statement ending balance ${money(r.bal)} · ${r.items.length} items cleared · completed ${r.completed.slice(0, 16).replace('T', ' ')}`), h('div', { class: 'table-wrap tall' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Payee'), h('th', { class: 'num' }, 'Amount'))), tb))),
    [{ label: 'Export CSV', fn: () => { downloadBlob(`reconciliation-${r.end}.csv`, toCSV(rows), 'text/csv'); return false; } }, { label: 'Close', cls: 'primary' }], { wide: true });
}

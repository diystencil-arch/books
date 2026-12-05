import { h, money, toast, modal, select, field, confirmBox } from './ui.js';
import { mutate, undo } from './store.js';
import { idx, TYPES, TYPE_LABEL, balances, natural, uid, acctName } from './ledger.js';
import { TAX_LINES } from './coa_template.js';
import { B, acctOptions, ownerOptions, curFilter, go } from './common.js';

const CS = { q: '', showInactive: false };
export function taxLineLabel(a) { if (!a.taxForm) return ''; const l = TAX_LINES[a.taxForm]?.[a.taxLine]; return a.taxForm + ' · ' + (l || a.taxLine || ''); }

export function renderCOA(root) {
  const books = B(); const rerender = () => renderCOA(root);
  const f = curFilter(); const bal = balances(books, { owner: f.owner, to: f.to });
  const ytd = balances(books, f);
  const counts = {}; books.txns.forEach(t => { const s = new Set(); if (t.kind === 'journal') (t.lines || []).forEach(l => s.add(l.acct)); else { s.add(t.acct); (t.splits || []).forEach(x => s.add(x.cat)); } s.forEach(a => counts[a] = (counts[a] || 0) + 1); });
  const q = CS.q.toLowerCase();
  const search = h('input', { type: 'search', placeholder: 'Filter accounts…', value: CS.q, oninput: e => { CS.q = e.target.value; clearTimeout(search._t); search._t = setTimeout(() => { rerender(); const s = root.querySelector('input[type=search]'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 200); } });
  const head = h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Chart of accounts'), h('p', { class: 'muted' }, 'Each account maps to a CRA line (T2125 business, T776 rental, GST34 HST). Click an account name for its QuickReport.')),
    h('div', { class: 'btn-row' }, search, h('label', { class: 'checks' }, h('input', { type: 'checkbox', checked: CS.showInactive, onchange: e => { CS.showInactive = e.target.checked; rerender(); } }), ' Show inactive'), h('button', { class: 'btn primary', onclick: () => editAccount(null, rerender) }, '+ New account')));
  const tb = h('tbody');
  for (const type of TYPES) {
    const accts = books.accounts.filter(a => a.type === type && (CS.showInactive || a.active !== false) && (!q || (a.name + ' ' + (a.code || '') + ' ' + taxLineLabel(a)).toLowerCase().includes(q))).sort((x, y) => (x.code || '').localeCompare(y.code || '') || x.name.localeCompare(y.name));
    if (!accts.length) continue;
    const pl = type === 'income' || type === 'expense';
    tb.append(h('tr', { class: 'group-row' }, h('td', { colspan: 8 }, TYPE_LABEL[type] + ' accounts')));
    for (const a of accts) {
      const v = natural(books, a.id, pl ? (ytd[a.id] || 0) : (bal[a.id] || 0));
      tb.append(h('tr', { class: a.active === false ? 'muted' : '' },
        h('td', { class: 'mono' }, a.code || ''),
        h('td', null, h('a', { href: '#/report/quick/' + a.id }, a.name), a.active === false ? h('span', { class: 'pill' }, 'inactive') : null, a.owner ? h('span', { class: 'pill' }, ownerName(a.owner)) : null),
        h('td', null, TYPE_LABEL[a.type] + (a.detail ? ' · ' + a.detail : '')),
        h('td', null, a.group || ''),
        h('td', { class: 'small' }, taxLineLabel(a)),
        h('td', { class: 'num' }, counts[a.id] || ''),
        h('td', { class: 'num' }, money(v)),
        h('td', { class: 'nowrap' }, h('button', { class: 'btn sm', onclick: () => editAccount(a, rerender) }, 'Edit'), ' ', h('button', { class: 'btn sm', onclick: () => go('#/register?acct=' + a.id) }, 'Register'))));
    }
  }
  root.replaceChildren(head, h('div', { class: 'card table-wrap' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', null, 'Code'), h('th', null, 'Name'), h('th', null, 'Type'), h('th', null, 'Group'), h('th', null, 'Tax line'), h('th', { class: 'num' }, 'Txns'), h('th', { class: 'num' }, 'Balance / FY total'), h('th', null, ''))), tb)),
    h('p', { class: 'muted small' }, 'Balance-sheet accounts show the balance at the end of the selected year; income and expense accounts show the selected year total (owner filter applies).'));
}
function ownerName(id) { const p = idx(B()).people[id]; return p ? p.name : id; }

function editAccount(a0, after) {
  const books = B();
  const a = a0 ? JSON.parse(JSON.stringify(a0)) : { id: uid('a'), code: '', name: '', type: 'expense', group: 'business', taxForm: 'T2125', taxLine: '9270', active: true };
  const body = h('div');
  const draw = () => {
    const lines = a.taxForm ? Object.entries(TAX_LINES[a.taxForm]).map(([k, v]) => [k, v]) : [];
    body.replaceChildren(h('div', { class: 'form-grid' },
      field('Account name', h('input', { value: a.name, oninput: e => a.name = e.target.value })),
      field('Code / number', h('input', { value: a.code || '', oninput: e => a.code = e.target.value })),
      field('Type', select(TYPES.map(t => [t, TYPE_LABEL[t]]), a.type, { onchange: e => { a.type = e.target.value; draw(); } })),
      field('Detail type', select([['', '—'], ['bank', 'Bank'], ['card', 'Credit card'], ['cash', 'Cash'], ['loan', 'Loan'], ['mortgage', 'Mortgage'], ['fixed', 'Fixed asset'], ['tax', 'Sales tax'], ['clearing', 'Clearing'], ['sales', 'Sales'], ['rent', 'Rent'], ['cogs', 'Cost of goods'], ['equity', 'Equity'], ['other', 'Other']], a.detail || '', { onchange: e => a.detail = e.target.value })),
      field('Group', select([['', '—'], ['business', 'Business (T2125)'], ['rental', 'Rental (T776)'], ['personal', 'Personal / non-deductible']], a.group || '', { onchange: e => a.group = e.target.value })),
      field('Tax form', select([['', 'None'], ['T2125', 'T2125 business'], ['T776', 'T776 rental'], ['GST34', 'GST34 HST return']], a.taxForm || '', { onchange: e => { a.taxForm = e.target.value; a.taxLine = ''; draw(); } })),
      field('Tax line', select([['', '—'], ...lines], a.taxLine || '', { onchange: e => a.taxLine = e.target.value })),
      field('Account holder (optional)', select([['', '—'], ...ownerOptions()], a.owner || '', { onchange: e => a.owner = e.target.value })),
      a.type === 'income' ? h('label', { class: 'checks' }, h('input', { type: 'checkbox', checked: !!a.taxable, onchange: e => a.taxable = e.target.checked }), ' Taxable supply (counts toward GST34 line 101 & $30k threshold)') : null,
      (a.type === 'asset' || a.type === 'liability') ? field('Opening balance date', h('input', { type: 'date', value: a.opening?.date || '', onchange: e => { a.opening = { ...(a.opening || {}), date: e.target.value }; } })) : null,
      (a.type === 'asset' || a.type === 'liability') ? field('Opening balance (liabilities negative)', h('input', { type: 'number', step: '0.01', value: a.opening?.amount ?? '', oninput: e => { a.opening = { ...(a.opening || {}), amount: e.target.value === '' ? '' : +e.target.value }; } })) : null,
      field('Notes', h('input', { value: a.note || '', oninput: e => a.note = e.target.value }))),
      h('label', { class: 'checks' }, h('input', { type: 'checkbox', checked: a.active !== false, onchange: e => a.active = e.target.checked }), ' Active'));
  };
  draw();
  const btns = [];
  if (a0) {
    btns.push({ label: 'Merge into…', cls: 'left', fn: () => { mergeDialog(a0, after); } });
    btns.push({ label: a0.active === false ? 'Reactivate' : 'Deactivate', cls: 'left', fn: () => { mutate((a0.active === false ? 'Reactivated ' : 'Deactivated ') + a0.name, b => { b.accounts.find(x => x.id === a0.id).active = a0.active === false; }); after(); } });
  }
  btns.push({ label: 'Cancel' }, { label: 'Save', cls: 'primary', fn: () => {
    if (!a.name.trim()) { toast('Name required'); return false; }
    if (a.opening && (a.opening.amount === '' || a.opening.amount == null)) delete a.opening;
    mutate(a0 ? 'Edited account' : 'Added account', b => { const i = b.accounts.findIndex(x => x.id === a.id); i >= 0 ? b.accounts[i] = a : b.accounts.push(a); });
    toast(a0 ? 'Account saved' : 'Account added', { label: 'Undo', fn: () => { undo(); after(); } }); after();
  } });
  modal(a0 ? 'Edit account' : 'New account', body, btns, { wide: true });
}

function mergeDialog(a, after) {
  const target = select(acctOptions(x => x.id !== a.id && x.type === a.type, '— merge into —'), '');
  modal('Merge ' + a.name, h('div', null, h('p', null, 'All transactions, rules and the opening balance of this account move to the target account. This account is then removed. You can undo.'), field('Target account (same type)', target)),
    [{ label: 'Cancel' }, { label: 'Merge', cls: 'primary', fn: async () => {
      const to = target.value; if (!to) { toast('Choose a target'); return false; }
      mutate(`Merged ${a.name} into ${acctName(B(), to)}`, b => {
        for (const t of b.txns) {
          if (t.acct === a.id) t.acct = to;
          (t.splits || []).forEach(s => { if (s.cat === a.id) s.cat = to; });
          (t.lines || []).forEach(l => { if (l.acct === a.id) l.acct = to; });
          if (t.clr && t.clr[a.id]) { t.clr[to] = t.clr[to] || t.clr[a.id]; delete t.clr[a.id]; }
        }
        (b.rules || []).forEach(r => { if (r.set?.cat === a.id) r.set.cat = to; });
        const src = b.accounts.find(x => x.id === a.id), dst = b.accounts.find(x => x.id === to);
        if (src.opening?.amount) dst.opening = { date: (dst.opening?.date && dst.opening.date < src.opening.date) ? dst.opening.date : src.opening.date, amount: (+dst.opening?.amount || 0) + +src.opening.amount };
        (b.reconciliations || []).forEach(r => { if (r.acct === a.id) r.acct = to; });
        if (src.role && !dst.role) dst.role = src.role;
        b.accounts = b.accounts.filter(x => x.id !== a.id);
      });
      toast('Accounts merged', { label: 'Undo', fn: () => { undo(); after(); } }); after();
    } }]);
}

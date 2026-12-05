import { h, money, toast, modal, select, field, toCSV, downloadBlob } from './ui.js';
import { S, mutate, undo } from './store.js';
import { uid } from './ledger.js';
import { B, ownerOptions, personName } from './common.js';
import { editTxn } from './register.js';

const OS = { q: '', status: 'open', type: 'all' };
const DONE = /^(done|answered|closed)$/i;

export function renderOpenItems(root) {
  const books = B(); const rerender = () => renderOpenItems(root);
  const items = (books.openItems || []).filter(o => {
    if (OS.status === 'open' && DONE.test(o.status || '')) return false;
    if (OS.status === 'done' && !DONE.test(o.status || '')) return false;
    if (OS.type !== 'all' && (o.type || 'question') !== OS.type) return false;
    if (S.ui.owner !== 'all' && o.owner && o.owner !== S.ui.owner) return false;
    if (OS.q) { const hay = [o.area, o.description, o.question, o.answer, o.date, o.amount].join(' ').toLowerCase(); if (!hay.includes(OS.q.toLowerCase())) return false; }
    return true;
  });
  const search = h('input', { type: 'search', placeholder: 'Search questions…', value: OS.q, class: 'grow', oninput: e => { OS.q = e.target.value; clearTimeout(search._t); search._t = setTimeout(() => { rerender(); const s = root.querySelector('input[type=search]'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 250); } });
  const head = h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Open items'), h('p', { class: 'muted' }, 'Questions, missing statements and missing transactions. Type your answer, mark done, and link the transactions it affects.')),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => downloadBlob('open-items.csv', toCSV([['#', 'Type', 'Area', 'Date', 'Amount', 'Description', 'Question', 'Owner', 'Status', 'Answer'], ...items.map(o => [o.num, o.type, o.area, o.date, o.amount, o.description, o.question, personName(o.owner), o.status, o.answer])]), 'text/csv') }, 'Export CSV'),
      h('button', { class: 'btn primary', onclick: () => editItem(null, rerender) }, '+ New item')));
  const filters = h('div', { class: 'filters' }, search,
    select([['open', 'Open'], ['done', 'Done'], ['all', 'All']], OS.status, { onchange: e => { OS.status = e.target.value; rerender(); } }),
    select([['all', 'All types'], ['question', 'Questions'], ['document', 'Missing documents'], ['transaction', 'Missing transactions']], OS.type, { onchange: e => { OS.type = e.target.value; rerender(); } }));
  const list = h('div', { class: 'oi-list' });
  for (const o of items.slice(0, 300)) {
    const ans = h('textarea', { rows: 2, placeholder: 'Your answer…', value: o.answer || '' });
    ans.value = o.answer || '';
    ans.addEventListener('change', () => { mutate('Answered item', b => { b.openItems.find(x => x.id === o.id).answer = ans.value; }); toast('Answer saved'); });
    const st = select([['Open', 'Open'], ['Waiting', 'Waiting'], ['Answered', 'Answered'], ['Done', 'Done']], o.status || 'Open', { onchange: e => { mutate('Status changed', b => { b.openItems.find(x => x.id === o.id).status = e.target.value; }); rerender(); } });
    const linked = (o.txns || []).map(id => books.txns.find(t => t.id === id)).filter(Boolean);
    list.append(h('div', { class: 'card oi ' + (DONE.test(o.status || '') ? 'done' : '') },
      h('div', { class: 'oi-head' }, h('span', { class: 'pill' }, { question: 'Question', document: 'Missing document', transaction: 'Missing transactions' }[o.type || 'question']), h('strong', null, o.area || ''), o.date ? h('span', { class: 'muted small' }, o.date) : null, o.amount ? h('span', { class: 'muted small' }, String(o.amount)) : null, h('span', { class: 'grow' }), h('span', { class: 'small muted' }, personName(o.owner)), st, h('button', { class: 'btn sm', onclick: () => editItem(o, rerender) }, 'Edit')),
      o.description ? h('div', { class: 'small' }, o.description) : null,
      o.question ? h('div', { class: 'oi-q' }, o.question) : null,
      ans,
      linked.length ? h('div', { class: 'oi-links small' }, 'Linked: ', linked.map(t => h('a', { href: 'javascript:void 0', class: 'tag', onclick: () => editTxn(t, {}, rerender) }, `${t.date} ${t.payee || ''} ${money(t.amount || 0)}`))) : null));
  }
  root.replaceChildren(head, filters, h('p', { class: 'muted small' }, `${items.length} item(s)` + (items.length > 300 ? ' — showing first 300' : '')), list);
}

function editItem(o0, after) {
  const books = B();
  const o = o0 ? JSON.parse(JSON.stringify(o0)) : { id: uid('oi'), type: 'question', area: '', date: '', amount: '', description: '', question: '', owner: books.people[0]?.id, status: 'Open', answer: '', txns: [] };
  const body = h('div');
  const draw = () => {
    const q = h('input', { type: 'search', placeholder: 'find a transaction to link (payee, date, amount)…' }); const res = h('div', { class: 'oi-search' });
    q.addEventListener('input', () => { const s = q.value.toLowerCase(); res.replaceChildren(...(s.length < 2 ? [] : books.txns.filter(t => [t.date, t.payee, Math.abs(t.amount || 0).toFixed(2)].join(' ').toLowerCase().includes(s)).slice(0, 12).map(t => h('button', { class: 'link block', onclick: () => { if (!o.txns.includes(t.id)) o.txns.push(t.id); draw(); } }, `+ ${t.date} ${t.payee || ''} ${money(t.amount || 0)}`)))); });
    body.replaceChildren(h('div', { class: 'form-grid' },
      field('Type', select([['question', 'Question'], ['document', 'Missing document'], ['transaction', 'Missing transactions']], o.type, { onchange: e => o.type = e.target.value })),
      field('Account / area', h('input', { value: o.area || '', oninput: e => o.area = e.target.value })),
      field('Date / period', h('input', { value: o.date || '', oninput: e => o.date = e.target.value })),
      field('Amount', h('input', { value: o.amount || '', oninput: e => o.amount = e.target.value })),
      field('Owner', select([['', '—'], ...ownerOptions()], o.owner || '', { onchange: e => o.owner = e.target.value })),
      field('Status', select([['Open', 'Open'], ['Waiting', 'Waiting'], ['Answered', 'Answered'], ['Done', 'Done']], o.status || 'Open', { onchange: e => o.status = e.target.value }))),
      field('Description', h('input', { value: o.description || '', oninput: e => o.description = e.target.value })),
      field('Question', h('textarea', { rows: 2, oninput: e => o.question = e.target.value }, o.question || '')),
      field('Answer', h('textarea', { rows: 2, oninput: e => o.answer = e.target.value }, o.answer || '')),
      h('h4', null, 'Linked transactions'),
      h('div', null, (o.txns || []).map(id => { const t = books.txns.find(x => x.id === id); return t ? h('span', { class: 'tag' }, `${t.date} ${t.payee || ''} ${money(t.amount || 0)} `, h('button', { class: 'icon-btn', onclick: () => { o.txns = o.txns.filter(x => x !== id); draw(); } }, '×')) : null; })),
      q, res);
  };
  draw();
  const btns = [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', fn: () => { mutate(o0 ? 'Edited item' : 'Added item', b => { b.openItems = b.openItems || []; const i = b.openItems.findIndex(x => x.id === o.id); i >= 0 ? b.openItems[i] = o : b.openItems.unshift(o); }); after(); } }];
  if (o0) btns.unshift({ label: 'Delete', cls: 'danger left', fn: () => { mutate('Deleted item', b => { b.openItems = b.openItems.filter(x => x.id !== o.id); }); toast('Item deleted', { label: 'Undo', fn: () => { undo(); after(); } }); after(); } });
  modal(o0 ? 'Edit open item' : 'New open item', body, btns, { wide: true });
}

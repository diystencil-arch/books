import { h, money, toast, select, field, toCSV, downloadBlob, modal } from './ui.js';
import { S, mutate } from './store.js';
import { idx, r2, acctName, allPostings, balances, natural, TYPE_LABEL, fyRange } from './ledger.js';
import { TAX_LINES } from './coa_template.js';
import { B, bizOptions, personName, bizName, propLabel, curRange, go } from './common.js';
import { editTxn } from './register.js';

export const REPORTS = [
  ['pl', 'Profit & Loss'], ['plclass', 'Profit & Loss by class (business line)'], ['plmonth', 'Profit & Loss by month'],
  ['bs', 'Balance Sheet'], ['tb', 'Trial Balance'], ['gl', 'General Ledger'], ['quick', 'Account QuickReport'],
  ['t2125', 'T2125 business summary'], ['t776', 'T776 rental summary'], ['gst34', 'HST return worksheet (GST34)'], ['salestax', 'Sales tax liability'],
];
const RP = { from: null, to: null, biz: 'all', acct: '' };

export function renderReports(root, name, arg, params) {
  if (params) { if (params.from) RP.from = params.from; if (params.to) RP.to = params.to; if (params.biz) RP.biz = params.biz; }
  if (!name) return renderIndex(root);
  if (name === 'quick' && arg) RP.acct = arg;
  const rg = curRange();
  const from = RP.from ?? rg.from, to = RP.to ?? rg.to;
  const f = { owner: S.ui.owner, from, to, biz: RP.biz };
  const rerender = () => renderReports(root, name, RP.acct || arg); _rr = rerender;
  let model;
  try { model = BUILD[name](f); } catch (e) { console.error(e); model = { title: 'Error', cols: [], rows: [{ label: String(e.message || e) }] }; }
  const tools = h('div', { class: 'filters no-print' },
    select(REPORTS, name, { onchange: e => go('#/report/' + e.target.value) }),
    h('input', { type: 'date', value: from, onchange: e => { RP.from = e.target.value; rerender(); } }), h('span', { class: 'muted' }, 'to'),
    h('input', { type: 'date', value: to, onchange: e => { RP.to = e.target.value; rerender(); } }),
    model.noBiz ? null : select(bizOptions(true), RP.biz, { onchange: e => { RP.biz = e.target.value; rerender(); } }),
    name === 'quick' ? select(B().accounts.filter(a => a.active !== false).map(a => [a.id, acctName(B(), a.id)]), RP.acct, { onchange: e => go('#/report/quick/' + e.target.value) }) : null,
    (RP.from != null || RP.to != null || RP.biz !== 'all') ? h('button', { class: 'link', onclick: () => { RP.from = RP.to = null; RP.biz = 'all'; rerender(); } }, 'Reset to fiscal year') : null,
    h('span', { class: 'grow' }),
    h('button', { class: 'btn', onclick: () => downloadBlob(name + '-' + from + '-' + to + '.csv', toCSV(modelToRows(model)), 'text/csv') }, 'Export CSV'),
    h('button', { class: 'btn', onclick: () => window.print() }, 'Print'));
  const ownerLabel = S.ui.owner === 'all' ? 'Household (both spouses)' : personName(S.ui.owner);
  const head = h('div', { class: 'report-head' }, h('h1', null, model.title), h('p', { class: 'muted' }, `${ownerLabel} · ${from || 'beginning'} to ${to || 'today'}${RP.biz !== 'all' && !model.noBiz ? ' · ' + bizName(RP.biz) : ''}`), model.note ? h('p', { class: 'muted small' }, model.note) : null);
  root.replaceChildren(h('div', { class: 'page-head no-print' }, h('a', { href: '#/reports', class: 'link' }, '‹ All reports')), tools, h('div', { class: 'card report' }, head, model.extra ? h('details', { class: 'no-print tax-details', open: model.extra.childElementCount <= 3 || null }, h('summary', null, 'Manual inputs — CCA, vehicle business-use %, HST adjustments'), model.extra) : null, renderTable(model, f)));
}

function renderIndex(root) {
  const groups = [['Business overview', ['pl', 'plclass', 'plmonth', 'bs']], ['Accountant', ['tb', 'gl', 'quick']], ['Tax returns', ['t2125', 't776', 'gst34', 'salestax']]];
  const names = Object.fromEntries(REPORTS);
  const desc = { pl: 'Income and expenses for the period', plclass: 'Columns per business line (Etsy, Turo, rentals…)', plmonth: 'Month-by-month income and expenses', bs: 'Assets, liabilities and equity at a date', tb: 'Debit and credit balance of every account', gl: 'Every posting by account with running balance', quick: 'Drill into one account', t2125: 'Statement of business activities per spouse', t776: 'Statement of real estate rentals per property, with ownership split', gst34: 'Lines 101–115 per spouse and filing period, regular or quick method', salestax: 'HST collected, ITCs, payments and balance owing' };
  root.replaceChildren(h('div', { class: 'page-head' }, h('h1', null, 'Reports')),
    ...groups.map(([g, ids]) => h('div', null, h('h3', { class: 'section-title' }, g), h('div', { class: 'report-grid' }, ids.map(id => h('a', { class: 'card report-tile', href: '#/report/' + id }, h('strong', null, names[id]), h('span', { class: 'muted small' }, desc[id])))))));
}

function modelToRows(m) {
  const out = [[m.title], ['', ...m.cols]];
  for (const r of m.rows) out.push([(r.indent ? '  '.repeat(r.indent) : '') + (r.label ?? ''), ...(r.values || []).map(v => typeof v === 'number' ? v.toFixed(2) : (v ?? ''))]);
  return out;
}
function renderTable(m, f) {
  const tb = h('tbody');
  for (const r of m.rows) {
    const label = r.acct ? h('a', { href: `#/report/quick/${r.acct}?from=${f.from}&to=${f.to}` }, r.label) : r.txn ? h('a', { href: 'javascript:void 0', onclick: () => { const t = B().txns.find(x => x.id === r.txn); if (t) editTxn(t, {}, () => {}); } }, r.label) : r.label;
    tb.append(h('tr', { class: r.cls || '' }, h('td', { style: r.indent ? { paddingLeft: (r.indent * 18 + 8) + 'px' } : null }, label), ...(r.values || []).map((v, i) => h('td', { class: typeof v === 'number' ? 'num' : (m.numCols && m.numCols[i] ? 'num' : '') }, typeof v === 'number' ? money(v) : (v ?? '')))));
  }
  return h('div', { class: 'table-wrap' }, h('table', { class: 'grid report-table' }, h('thead', null, h('tr', null, h('th', null, m.firstCol || ''), ...m.cols.map(c => h('th', { class: 'num' }, c)))), tb), m.rows.length ? null : h('div', { class: 'empty' }, 'No activity for this selection.'));
}

// ---------- P&L ----------
const SECTIONS = [
  ['Business income', a => a.type === 'income' && a.group === 'business'],
  ['Rental income', a => a.type === 'income' && a.group === 'rental'],
  ['Other income (personal / non-taxable)', a => a.type === 'income' && a.group !== 'business' && a.group !== 'rental'],
  ['Cost of goods sold', a => a.type === 'expense' && a.taxLine === '8320' && a.group === 'business'],
  ['Business expenses', a => a.type === 'expense' && a.group === 'business' && a.taxLine !== '8320'],
  ['Rental expenses', a => a.type === 'expense' && a.group === 'rental'],
  ['Personal & non-deductible expenses', a => a.type === 'expense' && a.group !== 'business' && a.group !== 'rental'],
];
function plModel(f, colKeys, colOf, colLabels, title) {
  const books = B(); const I = idx(books);
  const ps = allPostings(books, f).filter(p => { const a = I.acc[p.acct]; return a && (a.type === 'income' || a.type === 'expense'); });
  const sums = {}; // acct -> col -> v
  for (const p of ps) { const k = colOf(p); if (k == null) continue; const s = sums[p.acct] = sums[p.acct] || {}; s[k] = r2((s[k] || 0) + natural(books, p.acct, p.amount)); }
  const n = colKeys.length; const tot = (o) => colKeys.map(k => o[k] || 0);
  const one = colLabels.length === 0; const W = v => one ? [r2(v.reduce((s, x) => s + x, 0))] : [...v, r2(v.reduce((s, x) => s + x, 0))];
  const rows = []; const secTot = {};
  for (const [name, fn] of SECTIONS) {
    const accts = books.accounts.filter(a => fn(a) && sums[a.id]).sort((x, y) => (x.code || '').localeCompare(y.code || ''));
    const st = new Array(n).fill(0);
    if (!accts.length) { secTot[name] = st; continue; }
    rows.push({ label: name, cls: 'section', values: new Array(one ? 1 : n + 1).fill('') });
    for (const a of accts) { const v = tot(sums[a.id]); v.forEach((x, i) => st[i] = r2(st[i] + x)); rows.push({ label: acctName(books, a.id), acct: a.id, indent: 1, values: W(v) }); }
    rows.push({ label: 'Total ' + name.toLowerCase(), cls: 'sub', values: W(st) });
    secTot[name] = st;
  }
  const add = (...names) => new Array(n).fill(0).map((_, i) => r2(names.reduce((s, nm) => s + (nm.startsWith('-') ? -secTot[nm.slice(1)][i] : secTot[nm][i]), 0)));
  const withT = W;
  const gp = add('Business income', '-Cost of goods sold');
  const netBiz = add('Business income', 'Rental income', '-Cost of goods sold', '-Business expenses', '-Rental expenses');
  const netAll = add('Business income', 'Rental income', 'Other income (personal / non-taxable)', '-Cost of goods sold', '-Business expenses', '-Rental expenses', '-Personal & non-deductible expenses');
  rows.push({ label: 'Gross profit (business income − COGS)', cls: 'total', values: withT(gp) });
  rows.push({ label: 'Net business & rental profit', cls: 'total strong', values: withT(netBiz) });
  rows.push({ label: 'Net household cash result (incl. personal)', cls: 'total', values: withT(netAll) });
  return { title, cols: [...colLabels, 'Total'], rows, firstCol: 'Account' };
}
function monthsIn(f) {
  const s = f.from || (B().txns.map(t => t.date).sort()[0] || new Date().toISOString()).slice(0, 7) + '-01';
  const e = f.to || new Date().toISOString().slice(0, 10);
  const out = []; let [y, m] = s.slice(0, 7).split('-').map(Number);
  while (`${y}-${String(m).padStart(2, '0')}` <= e.slice(0, 7) && out.length < 60) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------- BS / TB / GL ----------
function bsModel(f) {
  const books = B(); const I = idx(books);
  const bal = balances(books, { owner: f.owner, to: f.to });
  const yStart = (f.to || new Date().toISOString()).slice(0, 4) + '-01-01';
  const rows = []; const T = {};
  for (const type of ['asset', 'liability', 'equity']) {
    const SEC = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity' };
    rows.push({ label: SEC[type], cls: 'section', values: [''] });
    let t = 0;
    for (const a of books.accounts.filter(a => a.type === type).sort((x, y) => (x.code || '').localeCompare(y.code || ''))) {
      const v = r2(natural(books, a.id, bal[a.id] || 0)); if (!v) continue; t = r2(t + v);
      rows.push({ label: acctName(books, a.id), acct: a.id, indent: 1, values: [v] });
    }
    if (type === 'equity') {
      const pl = id => { const a = I.acc[id]; return a && (a.type === 'income' || a.type === 'expense'); };
      let prior = 0, cur = 0;
      const pAll = allPostings(books, { owner: f.owner, to: f.to }).filter(p => pl(p.acct));
      for (const p of pAll) { if (p.date < yStart) prior -= p.amount; else cur -= p.amount; }
      prior = r2(prior); cur = r2(cur);
      if (prior) { rows.push({ label: 'Retained earnings (prior years)', indent: 1, values: [prior] }); t = r2(t + prior); }
      rows.push({ label: 'Net income — current year to date', indent: 1, values: [cur] }); t = r2(t + cur);
    }
    T[type] = t;
    rows.push({ label: 'Total ' + SEC[type].toLowerCase(), cls: 'sub', values: [t] });
  }
  const le = r2(T.liability + T.equity);
  rows.push({ label: 'Total liabilities & equity', cls: 'total strong', values: [le] });
  const diff = r2(T.asset - le);
  return { title: 'Balance Sheet', cols: ['As of ' + (f.to || 'today')], rows, noBiz: true, note: diff ? `Out of balance by ${money(diff)} — check opening balances.` : 'Assets = Liabilities + Equity ✓  (liability balances shown as amounts owed).' };
}
function tbModel(f) {
  const books = B(); const I = idx(books);
  const yStart = (f.to || new Date().toISOString()).slice(0, 4) + '-01-01';
  const bsBal = balances(books, { owner: f.owner, to: f.to });
  const plBal = balances(books, { owner: f.owner, from: yStart, to: f.to });
  const rows = []; let dr = 0, cr = 0;
  const priorRE = r2(allPostings(books, { owner: f.owner, to: f.to }).filter(p => p.date < yStart && ['income', 'expense'].includes(I.acc[p.acct]?.type)).reduce((s, p) => s + p.amount, 0));
  for (const a of books.accounts.slice().sort((x, y) => (x.code || '').localeCompare(y.code || ''))) {
    const pl = a.type === 'income' || a.type === 'expense';
    const v = r2((pl ? plBal : bsBal)[a.id] || 0); if (!v) continue;
    if (v > 0) dr = r2(dr + v); else cr = r2(cr - v);
    rows.push({ label: acctName(books, a.id), acct: a.id, values: [v > 0 ? v : '', v < 0 ? -v : ''] });
  }
  if (priorRE) { if (priorRE > 0) dr = r2(dr + priorRE); else cr = r2(cr - priorRE); rows.push({ label: 'Retained earnings (prior years, computed)', values: [priorRE > 0 ? priorRE : '', priorRE < 0 ? -priorRE : ''] }); }
  rows.push({ label: 'Total', cls: 'total strong', values: [dr, cr] });
  return { title: 'Trial Balance', cols: ['Debit', 'Credit'], rows, noBiz: true, note: `As of ${f.to || 'today'}; income & expense accounts from ${yStart}. ${r2(dr - cr) ? 'Out of balance!' : 'Debits = credits ✓'}` };
}
function glModel(f, onlyAcct) {
  const books = B(); const I = idx(books);
  const ps = allPostings(books, { owner: f.owner, to: f.to, biz: f.biz, acct: onlyAcct || undefined });
  const by = {}; ps.forEach(p => (by[p.acct] = by[p.acct] || []).push(p));
  const rows = [];
  const accts = books.accounts.filter(a => by[a.id] || (onlyAcct === a.id)).sort((x, y) => (x.code || '').localeCompare(y.code || ''));
  for (const a of accts) {
    const list = (by[a.id] || []).sort((x, y) => x.date.localeCompare(y.date));
    const pl = a.type === 'income' || a.type === 'expense';
    const op = (!pl && a.opening && a.opening.amount && (!f.to || a.opening.date <= f.to)) ? +a.opening.amount : 0;
    let run = r2(op + list.filter(p => f.from && p.date < f.from && !pl).reduce((s, p) => s + p.amount, 0));
    const inRange = list.filter(p => !f.from || p.date >= f.from);
    if (!inRange.length && !onlyAcct) continue;
    if (!onlyAcct) rows.push({ label: acctName(books, a.id), acct: a.id, cls: 'section', values: ['', '', '', '', ''] });
    rows.push({ label: 'Beginning balance', indent: 1, values: ['', '', '', '', natural(books, a.id, run)] });
    let tot = 0;
    for (const p of inRange) {
      run = r2(run + p.amount); tot = r2(tot + p.amount);
      rows.push({ label: p.date + '  ' + (p.txn.payee || ''), txn: p.txn.id, indent: 1, values: [personName(p.txn.owner), bizName(p.biz), (p.memo || p.txn.memo || '').slice(0, 50), natural(books, a.id, p.amount), natural(books, a.id, run)] });
    }
    rows.push({ label: 'Total for ' + a.name, cls: 'sub', values: ['', '', '', natural(books, a.id, tot), natural(books, a.id, run)] });
  }
  return { title: onlyAcct ? 'QuickReport — ' + acctName(books, onlyAcct) : 'General Ledger', cols: ['Owner', 'Business line', 'Memo', 'Amount', 'Balance'], rows, firstCol: 'Date / payee', numCols: [false, false, false, true, true] };
}

// ---------- T2125 ----------
function taxInputs(key) { const b = B(); b.taxInputs = b.taxInputs || {}; return b.taxInputs[key] || {}; }
let _rr = null;
function setTaxInput(key, k, v) { mutate('Tax input', b => { b.taxInputs = b.taxInputs || {}; b.taxInputs[key] = { ...(b.taxInputs[key] || {}), [k]: v }; }); _rr && _rr(); }
function ownersFor(f) { return f.owner === 'all' ? B().people.map(p => p.id) : [f.owner]; }

function t2125Model(f) {
  const books = B(); const I = idx(books); const rows = []; const extra = h('div', { class: 'tax-inputs no-print' });
  const L = TAX_LINES.T2125;
  const year = (f.to || '').slice(0, 4);
  for (const owner of ownersFor(f)) {
    const bizs = books.businesses.filter(b => b.type === 't2125' && (f.biz === 'all' || f.biz === b.id));
    for (const bz of bizs) {
      const ps = allPostings(books, { owner, from: f.from, to: f.to, biz: bz.id });
      const t = {}; let stray = 0;
      for (const p of ps) { const a = I.acc[p.acct]; if (!a) continue; if (a.taxForm === 'T2125') t[a.taxLine] = r2((t[a.taxLine] || 0) + natural(books, p.acct, p.amount)); else if (a.type === 'expense' || a.type === 'income') stray++; }
      if (!Object.keys(t).length && !stray && bz.owner !== owner) continue;
      const key = `t2125:${year}:${owner}:${bz.id}`; const ti = taxInputs(key);
      const pct = bz.vehicle ? (ti.vehiclePct ?? bz.vehiclePct ?? 100) : 100;
      const cca = +ti.cca || 0;
      rows.push({ label: `${personName(owner)} — ${bz.name}`, cls: 'section', values: [''] });
      const gross = r2((t['8000'] || 0)); const other = r2(t['8230'] || 0);
      rows.push({ label: L['8000'], indent: 1, values: [gross] });
      if (other) rows.push({ label: L['8230'], indent: 1, values: [other] });
      rows.push({ label: 'Gross business income (8299)', indent: 1, cls: 'sub', values: [r2(gross + other)] });
      const cogs = r2(t['8320'] || 0);
      rows.push({ label: 'Cost of goods sold (8518) — purchases 8320', indent: 1, values: [cogs] });
      const gp = r2(gross + other - cogs);
      rows.push({ label: 'Gross profit (8519)', indent: 1, cls: 'sub', values: [gp] });
      let exp = 0;
      for (const [line, label] of Object.entries(L)) {
        if (['8000', '8230', '8320', '9936'].includes(line)) continue;
        let v = r2(t[line] || 0); if (!v) continue;
        if (line === '8523') { rows.push({ label: label + ' — total ' + money(v) + ', 50% allowable', indent: 1, values: [r2(v / 2)] }); exp += r2(v / 2); continue; }
        if (line === '9281') { const al = r2(v * pct / 100); rows.push({ label: `${label} — Chart A total ${money(v)} × ${pct}% business use`, indent: 1, values: [al] }); exp += al; continue; }
        rows.push({ label, indent: 1, values: [v] }); exp += v;
      }
      if (cca) { rows.push({ label: L['9936'] + ' (manual input)', indent: 1, values: [cca] }); exp += cca; }
      exp = r2(exp);
      rows.push({ label: 'Total expenses (9368)', indent: 1, cls: 'sub', values: [exp] });
      rows.push({ label: 'Net income (loss) before adjustments (9369)', indent: 1, cls: 'total strong', values: [r2(gp - exp)] });
      if (stray) rows.push({ label: `⚠ ${stray} posting(s) on this business line use non-T2125 accounts (personal/uncategorized) — review them`, indent: 1, cls: 'warn', values: [''] });
      // inputs
      extra.append(h('div', { class: 'inline-inputs' }, h('strong', null, `${personName(owner)} — ${bz.name}: `),
        bz.vehicle ? field('Vehicle business-use %', h('input', { type: 'number', min: 0, max: 100, value: pct, onchange: e => { setTaxInput(key, 'vehiclePct', +e.target.value); } })) : null,
        field('CCA claim (9936)', h('input', { type: 'number', step: '0.01', value: ti.cca ?? '', onchange: e => setTaxInput(key, 'cca', e.target.value === '' ? '' : +e.target.value) }))));
    }
  }
  return { title: 'T2125 — Statement of business or professional activities', cols: ['Amount'], rows, extra, note: 'Per spouse and business line. HST collected/ITCs are excluded when the owner is an HST registrant (posted to GST34 accounts). CCA is a manual input; Chart A vehicle costs use the business-use %.' };
}

// ---------- T776 ----------
function t776Model(f) {
  const books = B(); const I = idx(books); const rows = []; const L = TAX_LINES.T776; const extra = h('div', { class: 'tax-inputs no-print' });
  const year = (f.to || '').slice(0, 4);
  const people = books.people;
  for (const pr of books.properties) {
    const bizIds = books.businesses.filter(b => b.property === pr.id).map(b => b.id);
    const ps = allPostings(books, { from: f.from, to: f.to }).filter(p => p.prop === pr.id || (!p.prop && bizIds.includes(p.biz)));
    const t = {};
    for (const p of ps) { const a = I.acc[p.acct]; if (!a || a.taxForm !== 'T776') continue; t[a.taxLine] = r2((t[a.taxLine] || 0) + natural(books, p.acct, p.amount)); }
    const key = `t776:${year}:${pr.id}`; const ti = taxInputs(key); const cca = +ti.cca || 0;
    const split = pr.split || {}; const shares = people.map(p => (split[p.id] ?? (100 / people.length)) / 100);
    const row = (label, v, cls, indent = 1) => rows.push({ label, indent, cls, values: [v, ...shares.map(s => typeof v === 'number' ? r2(v * s) : '')] });
    rows.push({ label: pr.label, cls: 'section', values: ['', ...shares.map(() => '')] });
    const gross = r2((t['8141'] || 0) + (t['8230'] || 0));
    row(L['8141'], r2(t['8141'] || 0)); if (t['8230']) row(L['8230'], r2(t['8230']));
    row('Gross rental income (8299)', gross, 'sub');
    let exp = 0;
    for (const [line, label] of Object.entries(L)) { if (['8141', '8230', '9936'].includes(line)) continue; const v = r2(t[line] || 0); if (!v) continue; row(label, v); exp += v; }
    exp = r2(exp); row('Total expenses (9368)', exp, 'sub');
    const net = r2(gross - exp); row('Net income (loss) before CCA (9369)', net, 'total');
    if (cca) row('CCA (9936, manual input)', cca);
    row('Net rental income (loss) after CCA', r2(net - cca), 'total strong');
    const sched = (books.mortgageSchedules || []).filter(m => m.prop === pr.id && (!f.from || m.date >= f.from) && (!f.to || m.date <= f.to));
    if (sched.length) row(`Reference: mortgage interest per lender schedule (${sched.length} payments)`, r2(sched.reduce((s, m) => s + +m.interest, 0)), 'muted');
    extra.append(h('div', { class: 'inline-inputs' }, h('strong', null, pr.label + ': '), field('CCA claim (9936)', h('input', { type: 'number', step: '0.01', value: ti.cca ?? '', onchange: e => setTaxInput(key, 'cca', e.target.value === '' ? '' : +e.target.value) })),
      h('span', { class: 'muted small' }, 'Ownership: ' + people.map((p, i) => `${p.name} ${r2(shares[i] * 100)}%`).join(' / ') + ' (edit in Settings → Properties)')));
  }
  return { title: 'T776 — Statement of real estate rentals', cols: ['Property total', ...people.map(p => p.name + ' share')], rows, extra, noBiz: true, note: 'Totals include every owner\'s postings for the property, then split by the ownership % in Settings. Mortgage interest posts to the rental interest account (principal reduces the mortgage liability).' };
}

// ---------- GST34 ----------
export function gstPeriods(person, year) {
  const fr = person.hstPeriod || 'annual';
  if (fr === 'quarterly') return [1, 2, 3, 4].map(q => ({ id: `${year}-Q${q}`, from: `${year}-${String(q * 3 - 2).padStart(2, '0')}-01`, to: `${year}-${String(q * 3).padStart(2, '0')}-${q === 1 || q === 4 ? 31 : 30}` }));
  if (fr === 'monthly') return Array.from({ length: 12 }, (_, i) => { const m = String(i + 1).padStart(2, '0'); const last = new Date(+year, i + 1, 0).getDate(); return { id: `${year}-${m}`, from: `${year}-${m}-01`, to: `${year}-${m}-${last}` }; });
  return [{ id: `${year}`, from: `${year}-01-01`, to: `${year}-12-31` }];
}
export function gstCalc(books, personId, from, to) {
  const I = idx(books); const person = I.people[personId];
  const ps = allPostings(books, { owner: personId, from, to });
  let sales = 0, collected = 0, itc = 0, paid = 0, hstPaidRecorded = 0;
  for (const p of ps) {
    const a = I.acc[p.acct]; if (!a) continue;
    if (a.type === 'income' && a.taxable && p.biz !== 'personal') sales = r2(sales - p.amount);
    if (a.role === 'hstCollected') collected = r2(collected - p.amount);
    if (a.role === 'itc') itc = r2(itc + p.amount);
    if (a.role === 'hstPaid') paid = r2(paid + p.amount);
  }
  for (const t of books.txns) if (t.owner === personId && t.date >= from && t.date <= to && t.kind !== 'journal') for (const s of t.splits || []) if ((s.biz || t.biz) !== 'personal' && +s.hst && r2(s.amount) > 0) hstPaidRecorded = r2(hstPaidRecorded + +s.hst);
  return { person, sales, collected, itc, paid, hstPaidRecorded, net: r2(collected - itc) };
}
function gstModel(f) {
  const books = B(); const rows = []; const year = (f.to || String(new Date().getFullYear())).slice(0, 4); const extra = h('div', { class: 'tax-inputs no-print' });
  for (const pid of ownersFor(f)) {
    const person = idx(books).people[pid];
    rows.push({ label: `${person.name} — ${person.hstRegistrant ? 'HST registrant' + (person.hstNumber ? ' · BN ' + person.hstNumber : '') : 'not registered (small supplier?)'} · ${person.quickMethod ? 'Quick method ' + (person.qmRate || 8.8) + '%' : 'Regular method'} · ${person.hstPeriod || 'annual'} filer`, cls: 'section', values: [''] });
    for (const per of gstPeriods(person, year)) {
      const c = gstCalc(books, pid, per.from, per.to); const key = `gst:${pid}:${per.id}`; const ti = taxInputs(key);
      const adj104 = +ti.adj104 || 0, adj107 = +ti.adj107 || 0, capItc = +ti.capItc || 0, inst = +ti.instalments || 0;
      rows.push({ label: `Period ${per.id} (${per.from} – ${per.to})`, cls: 'sub', indent: 1, values: [''] });
      rows.push({ label: 'Line 101 — Sales and other revenue (taxable supplies, excl. HST)', indent: 2, values: [c.sales] });
      if (person.quickMethod) {
        const rate = +(person.qmRate || 8.8) / 100; const elig = r2(c.sales + c.collected);
        const remit = r2(elig * rate); const credit = r2(Math.min(30000, elig) * 0.01);
        rows.push({ label: 'Eligible supplies incl. HST (101 + HST collected)', indent: 2, values: [elig] });
        rows.push({ label: `Line 103 — HST collected: remittance ${(rate * 100).toFixed(1)}% of eligible supplies`, indent: 2, values: [remit] });
        rows.push({ label: 'Line 107 — 1% credit on first $30,000 (shown as adjustment)', indent: 2, values: [-credit] });
        rows.push({ label: 'Line 104 — Adjustments (input)', indent: 2, values: [adj104] });
        rows.push({ label: 'Line 106 — ITCs on capital purchases only (input)', indent: 2, values: [capItc] });
        const net = r2(remit + adj104 - credit - capItc - adj107);
        rows.push({ label: 'Line 109 — Net tax', indent: 2, cls: 'total', values: [net] });
        rows.push({ label: 'Line 110 — Instalments paid (input)', indent: 2, values: [inst] });
        rows.push({ label: 'Line 113/114/115 — Balance owing (refund if negative)', indent: 2, cls: 'total strong', values: [r2(net - inst)] });
      } else {
        rows.push({ label: 'Line 103 — GST/HST collected or collectible', indent: 2, values: [c.collected] });
        rows.push({ label: 'Line 104 — Adjustments (input)', indent: 2, values: [adj104] });
        rows.push({ label: 'Line 105 — Total GST/HST and adjustments', indent: 2, cls: 'sub', values: [r2(c.collected + adj104)] });
        rows.push({ label: 'Line 106 — Input tax credits (ITCs)', indent: 2, values: [c.itc] });
        rows.push({ label: 'Line 107 — Adjustments (input)', indent: 2, values: [adj107] });
        rows.push({ label: 'Line 108 — Total ITCs and adjustments', indent: 2, cls: 'sub', values: [r2(c.itc + adj107)] });
        const net = r2(c.collected + adj104 - c.itc - adj107);
        rows.push({ label: 'Line 109 — Net tax', indent: 2, cls: 'total', values: [net] });
        rows.push({ label: 'Line 110 — Instalments paid (input)', indent: 2, values: [inst] });
        rows.push({ label: 'Line 113/114/115 — Balance owing (refund if negative)', indent: 2, cls: 'total strong', values: [r2(net - inst)] });
      }
      if (!person.hstRegistrant) rows.push({ label: `Not registered: HST is not split out of postings. Recorded HST on business purchases this period: ${money(c.hstPaidRecorded)} (claimable only if registered).`, indent: 2, cls: 'muted', values: [''] });
      extra.append(h('div', { class: 'inline-inputs' }, h('strong', null, `${person.name} ${per.id}: `),
        ...[['adj104', 'Adj. 104'], ['adj107', 'Adj. 107'], ['capItc', 'Capital ITCs (quick method)'], ['instalments', 'Instalments 110']].map(([k, l]) => field(l, h('input', { type: 'number', step: '0.01', value: ti[k] ?? '', onchange: e => setTaxInput(key, k, e.target.value === '' ? '' : +e.target.value) })))));
    }
    // small supplier test (last 4 quarters ending at report end)
    const end = f.to || new Date().toISOString().slice(0, 10); const start = String(+end.slice(0, 4) - 1) + end.slice(4);
    const s4 = gstCalc(books, pid, start, end).sales;
    rows.push({ label: `Small-supplier test: taxable supplies in the 12 months to ${end} = ${money(s4)} of $30,000 threshold`, indent: 1, cls: s4 > 30000 ? 'warn' : 'muted', values: [''] });
  }
  return { title: 'HST return worksheet — GST34 (Ontario 13% HST)', cols: ['Amount'], rows, extra, noBiz: true, note: 'Filing period comes from Settings → People. Quick method uses the Ontario remittance rate set per person (8.8% services / 4.4% goods resale). Marketplace platforms (Etsy, Amazon) may collect and remit HST on your behalf — confirm before reporting it as collected. Verify with CRA before filing.' };
}
function salesTaxModel(f) {
  const books = B(); const I = idx(books); const rows = [];
  for (const pid of ownersFor(f)) {
    rows.push({ label: personName(pid), cls: 'section', values: ['', '', '', '', ''] });
    const months = monthsIn(f); let bal = 0;
    const before = allPostings(books, { owner: pid, to: f.from ? prevDay(f.from) : '' }).filter(p => ['hstCollected', 'itc', 'hstPaid'].includes(I.acc[p.acct]?.role));
    if (f.from) bal = r2(-before.reduce((s, p) => s + p.amount, 0));
    rows.push({ label: 'Opening HST balance owing', indent: 1, values: ['', '', '', '', bal] });
    for (const m of months) {
      const ps = allPostings(books, { owner: pid, from: m + '-01', to: m + '-31' });
      let col = 0, itc = 0, pay = 0;
      for (const p of ps) { const r = I.acc[p.acct]?.role; if (r === 'hstCollected') col -= p.amount; if (r === 'itc') itc += p.amount; if (r === 'hstPaid') pay += p.amount; }
      col = r2(col); itc = r2(itc); pay = r2(pay); if (!col && !itc && !pay) continue;
      bal = r2(bal + col - itc - pay);
      rows.push({ label: MN[+m.slice(5) - 1] + ' ' + m.slice(0, 4), indent: 1, values: [col, itc, r2(col - itc), pay, bal] });
    }
    rows.push({ label: 'Balance owing at ' + (f.to || 'today'), cls: 'total strong', values: ['', '', '', '', bal] });
  }
  return { title: 'Sales tax liability', cols: ['HST collected', 'ITCs', 'Net tax', 'Payments', 'Balance owing'], rows, noBiz: true, note: 'Record HST remittances to CRA as a transfer from the bank account to "HST payments / remittances".' };
}
const prevDay = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

const BUILD = {
  pl: f => plModel(f, ['t'], () => 't', [], 'Profit & Loss'),
  plmonth: f => { const ms = monthsIn(f); return plModel(f, ms, p => p.date.slice(0, 7), ms.map(m => MN[+m.slice(5) - 1] + ' ' + m.slice(2, 4)), 'Profit & Loss by month'); },
  plclass: f => { const bz = B().businesses.filter(b => f.biz === 'all' || b.id === f.biz); return plModel(f, bz.map(b => b.id), p => p.biz || 'personal', bz.map(b => b.name), 'Profit & Loss by class'); },
  bs: bsModel, tb: tbModel, gl: f => glModel(f), quick: f => glModel(f, RP.acct || B().accounts[0].id),
  t2125: t2125Model, t776: t776Model, gst34: gstModel, salestax: salesTaxModel,
};

import { h, money, cad } from './ui.js';
import { S } from './store.js';
import { idx, r2, allPostings, balances, natural, isUncategorized, acctName } from './ledger.js';
import { B, curFilter, personName, go } from './common.js';
import { gstPeriods, gstCalc } from './reports.js';
import { setRegisterFilter } from './register.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, ...kids) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); } kids.forEach(k => k != null && e.append(k instanceof Node ? k : document.createTextNode(String(k)))); return e; };
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function renderDashboard(root) {
  const books = B(); const I = idx(books); const f = curFilter();
  const year = S.ui.year === 'all' ? String(new Date().getFullYear()) : S.ui.year;
  const ps = allPostings(books, f);
  const bizInc = Array(12).fill(0), bizExp = Array(12).fill(0), persExp = Array(12).fill(0);
  const byBiz = {};
  let incT = 0, expT = 0, persT = 0, otherInc = 0;
  for (const p of ps) {
    const a = I.acc[p.acct]; if (!a || (a.type !== 'income' && a.type !== 'expense')) continue;
    const m = +p.date.slice(5, 7) - 1; const v = natural(books, p.acct, p.amount);
    const busy = a.group === 'business' || a.group === 'rental';
    if (a.type === 'income') { if (busy) { bizInc[m] += v; incT += v; } else otherInc += v; }
    else if (busy) { bizExp[m] += v; expT += v; } else { persExp[m] += v; persT += v; }
    if (busy || p.biz !== 'personal') { const b = byBiz[p.biz] = byBiz[p.biz] || { inc: 0, exp: 0 }; if (a.type === 'income') b.inc += v; else b.exp += v; }
  }
  const bal = balances(books, { owner: f.owner, to: f.to });
  const cash = books.accounts.filter(a => a.type === 'asset' && ['bank', 'cash'].includes(a.detail) && a.active !== false);
  const cards = books.accounts.filter(a => a.type === 'liability' && ['card', 'loan', 'mortgage'].includes(a.detail) && a.active !== false);
  const review = books.txns.filter(t => t.review && (f.owner === 'all' || t.owner === f.owner)).length;
  const uncat = books.txns.filter(t => isUncategorized(books, t) && (f.owner === 'all' || t.owner === f.owner)).length;
  const openItems = (books.openItems || []).filter(o => !/^(done|answered|closed)$/i.test(o.status || '')).length;

  // HST estimate
  const hstRows = books.people.filter(p => f.owner === 'all' || p.id === f.owner).map(p => {
    if (!p.hstRegistrant) { const c = gstCalc(books, p.id, `${year}-01-01`, `${year}-12-31`); return h('div', { class: 'kv' }, h('span', null, p.name), h('span', { class: 'muted small' }, `not registered · taxable sales ${cad(c.sales)} / $30k`)); }
    const per = gstPeriods(p, year); const tot = per.reduce((s, x) => s + gstCalc(books, p.id, x.from, x.to).net, 0);
    return h('div', { class: 'kv' }, h('span', null, p.name), h('strong', null, cad(tot)));
  });

  const kpi = (label, val, sub, onclick, cls = '') => h('div', { class: 'card kpi ' + cls, onclick, role: onclick ? 'button' : null }, h('small', null, label), h('strong', null, val), sub ? h('span', { class: 'muted small' }, sub) : null);
  const kpis = h('div', { class: 'kpis' },
    kpi('Business & rental income', cad(incT), `FY ${S.ui.year}`, () => go('#/report/pl')),
    kpi('Business & rental expenses', cad(expT), 'deductible categories', () => go('#/report/pl')),
    kpi('Net business profit', cad(incT - expT), incT - expT < 0 ? 'loss' : 'before CCA & tax', () => go('#/report/plclass'), incT - expT < 0 ? 'neg' : 'pos'),
    kpi('Personal spending', cad(persT), `other income ${cad(otherInc)}`, () => go('#/report/pl')),
    kpi('For review', String(review), 'needs-review items', () => go('#/review'), review ? 'warn' : ''),
    kpi('Uncategorized', String(uncat), 'or paid from unknown account', () => { setRegisterFilter({ status: 'uncat' }); go('#/register'); }, uncat ? 'warn' : ''),
    kpi('Open items', String(openItems), 'questions & missing docs', () => go('#/open'), openItems ? 'warn' : ''));

  // chart
  const W = 760, H = 240, pad = 36; const max = Math.max(1, ...bizInc, ...bizExp.map((x, i) => x + persExp[i]));
  const bw = (W - pad * 2) / 12;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 24}`, class: 'chart', role: 'img', 'aria-label': 'Income vs expenses by month' });
  for (let g = 0; g <= 4; g++) { const y = pad / 2 + (H - pad) * (1 - g / 4); svg.append(s('line', { x1: pad, x2: W - 8, y1: y, y2: y, class: 'gridline' }), s('text', { x: pad - 6, y: y + 4, class: 'axis', 'text-anchor': 'end' }, shortMoney(max * g / 4))); }
  for (let m = 0; m < 12; m++) {
    const x = pad + m * bw; const sc = v => (H - pad) * v / max; const base = pad / 2 + (H - pad);
    const from = `${year}-${String(m + 1).padStart(2, '0')}-01`, to = `${year}-${String(m + 1).padStart(2, '0')}-31`;
    const click = () => go(`#/report/pl?from=${from}&to=${to}`);
    const g = s('g', { class: 'bar-group', onclick: click });
    g.append(s('title', {}, `${MN[m]}: income ${cad(bizInc[m])}, business expenses ${cad(bizExp[m])}, personal ${cad(persExp[m])}`));
    g.append(s('rect', { x: x + bw * 0.12, y: base - sc(bizInc[m]), width: bw * 0.36, height: sc(bizInc[m]), class: 'bar inc' }));
    g.append(s('rect', { x: x + bw * 0.52, y: base - sc(bizExp[m]), width: bw * 0.36, height: sc(bizExp[m]), class: 'bar exp' }));
    g.append(s('rect', { x: x + bw * 0.52, y: base - sc(bizExp[m]) - sc(persExp[m]), width: bw * 0.36, height: sc(persExp[m]), class: 'bar pers' }));
    g.append(s('rect', { x, y: 0, width: bw, height: H, class: 'hit' }));
    svg.append(g, s('text', { x: x + bw / 2, y: H + 14, class: 'axis', 'text-anchor': 'middle' }, MN[m]));
  }
  const legend = h('div', { class: 'legend' }, h('span', { class: 'dot inc' }), 'Business & rental income', h('span', { class: 'dot exp' }), 'Business & rental expenses', h('span', { class: 'dot pers' }), 'Personal spending', h('span', { class: 'muted small' }, ' · click a month to drill down'));

  // business lines
  const lines = books.businesses.filter(b => b.id !== 'personal').map(b => ({ b, v: byBiz[b.id] || { inc: 0, exp: 0 } }));
  const bmax = Math.max(1, ...lines.map(l => Math.abs(l.v.inc - l.v.exp)), ...lines.map(l => l.v.inc));
  const bizList = h('div', { class: 'bizlines' }, lines.map(({ b, v }) => { const net = r2(v.inc - v.exp); return h('div', { class: 'bizline', onclick: () => go(`#/report/pl?biz=${b.id}`), role: 'button' },
    h('div', { class: 'bl-head' }, h('span', null, b.name, h('span', { class: 'muted small' }, ' · ' + personName(b.owner))), h('strong', { class: net < 0 ? 'neg' : 'pos' }, cad(net))),
    h('div', { class: 'bl-bar' }, h('span', { class: 'inc', style: { width: (100 * v.inc / bmax) + '%' } }), h('span', { class: 'exp', style: { width: (100 * v.exp / bmax) + '%' } })),
    h('div', { class: 'muted small' }, `income ${cad(v.inc)} · expenses ${cad(v.exp)}`)); }));

  const balList = (title, list) => h('div', { class: 'card pad' }, h('h3', null, title), list.length ? list.map(a => h('a', { class: 'kv link-row', href: '#/report/quick/' + a.id }, h('span', null, a.name), h('strong', null, cad(natural(books, a.id, bal[a.id] || 0))))) : h('p', { class: 'muted' }, 'None'));

  root.replaceChildren(
    h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Dashboard'), h('p', { class: 'muted' }, `${S.ui.owner === 'all' ? 'Household' : personName(S.ui.owner)} · fiscal year ${S.ui.year}`))),
    kpis,
    h('div', { class: 'dash-grid' },
      h('div', { class: 'card pad span2' }, h('h3', null, 'Income vs expenses by month'), svg, legend),
      h('div', { class: 'card pad' }, h('h3', null, 'Profit by business line'), bizList),
      balList('Cash & bank balances', cash),
      balList('Credit cards & loans (owed)', cards),
      h('div', { class: 'card pad' }, h('h3', null, 'HST owing estimate (' + year + ')'), hstRows, h('a', { href: '#/report/gst34', class: 'link small' }, 'Open GST34 worksheet ›'))));
}
function shortMoney(v) { return v >= 1000 ? '$' + (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : '$' + Math.round(v); }

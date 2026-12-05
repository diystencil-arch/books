// Double-entry core. A transaction (txn) is either:
//  kind 'entry': funding account `acct` with signed `amount` (money in +, out -) and
//                splits [{cat, amount, hst, biz, prop, memo}] where sum(split.amount) = -amount
//  kind 'journal': lines [{acct, amount, memo, biz, prop}] (debit +, credit -), sum = 0
// HST: when the txn owner is an HST registrant and the split is a business line with hst > 0,
// the split posts net of HST and the HST goes to ITC receivable (purchases) or HST collected (sales).
export const TYPES = ['asset', 'liability', 'equity', 'income', 'expense'];
export const TYPE_LABEL = { asset: 'Asset', liability: 'Liability', equity: 'Equity', income: 'Income', expense: 'Expense' };
export const r2 = n => Math.round((+n || 0) * 100) / 100;
export const uid = (p = 't') => p + '_' + crypto.getRandomValues(new Uint32Array(2)).reduce((s, x) => s + x.toString(36), '');

let _cache = { books: null, ver: null };
export function idx(books) {
  const ver = books.meta.savedAt + ':' + books.accounts.length;
  if (_cache.books === books && _cache.ver === ver && _cache.acc) return _cache;
  const acc = {}; books.accounts.forEach(a => acc[a.id] = a);
  const role = {}; books.accounts.forEach(a => { if (a.role) role[a.role] = a.id; });
  const people = {}; books.people.forEach(p => people[p.id] = p);
  const biz = {}; books.businesses.forEach(b => biz[b.id] = b);
  const prop = {}; books.properties.forEach(p => prop[p.id] = p);
  _cache = { books, ver, acc, role, people, biz, prop };
  return _cache;
}
export function invalidate() { _cache = { books: null }; }

export function acctName(books, id) { const a = idx(books).acc[id]; return a ? (a.code ? a.code + ' ' : '') + a.name : '(missing account)'; }

export function postings(books, t) {
  const I = idx(books); const out = [];
  const base = { txn: t, date: t.date, owner: t.owner };
  if (t.kind === 'journal') {
    (t.lines || []).forEach((l, i) => out.push({ ...base, acct: l.acct, amount: r2(l.amount), biz: l.biz || t.biz || 'personal', prop: l.prop || t.prop || '', li: 'l' + i, memo: l.memo }));
    return out;
  }
  out.push({ ...base, acct: t.acct, amount: r2(t.amount), biz: t.biz || 'personal', prop: t.prop || '', li: 'f', funding: true });
  const reg = I.people[t.owner] && I.people[t.owner].hstRegistrant;
  (t.splits || []).forEach((s, i) => {
    const a = I.acc[s.cat]; const b = s.biz || t.biz || 'personal'; const p = s.prop || t.prop || '';
    let amt = r2(s.amount); const hst = r2(s.hst);
    if (reg && hst > 0 && b !== 'personal' && a && (a.type === 'expense' || a.type === 'income')) {
      const h = amt > 0 ? hst : -hst;
      const hAcct = amt > 0 ? I.role.itc : I.role.hstCollected;
      if (hAcct) { out.push({ ...base, acct: hAcct, amount: h, biz: b, prop: p, li: 's' + i + 'h', hst: true }); amt = r2(amt - h); }
    }
    out.push({ ...base, acct: s.cat, amount: amt, biz: b, prop: p, li: 's' + i, memo: s.memo });
  });
  return out;
}

export function txnBalanced(t) {
  if (t.kind === 'journal') return Math.abs((t.lines || []).reduce((s, l) => s + r2(l.amount), 0)) < 0.005;
  return Math.abs(r2(t.amount) + (t.splits || []).reduce((s, x) => s + r2(x.amount), 0)) < 0.005;
}

// filter: {owner:'all'|id, from, to, biz, prop, acct}
export function allPostings(books, f = {}) {
  const out = [];
  for (const t of books.txns) {
    if (f.owner && f.owner !== 'all' && t.owner !== f.owner) continue;
    if (f.from && t.date < f.from) continue;
    if (f.to && t.date > f.to) continue;
    for (const p of postings(books, t)) {
      if (f.biz && f.biz !== 'all' && p.biz !== f.biz) continue;
      if (f.prop && p.prop !== f.prop) continue;
      if (f.acct && p.acct !== f.acct) continue;
      out.push(p);
    }
  }
  return out;
}

export function balances(books, f = {}) {
  const b = {}; for (const p of allPostings(books, f)) b[p.acct] = r2((b[p.acct] || 0) + p.amount);
  if (!f.from) {
    const eq = idx(books).role.openingEquity;
    for (const a of books.accounts) if (a.opening && a.opening.amount && (!f.to || a.opening.date <= f.to) && (!f.owner || f.owner === 'all' || !a.owner || a.owner === f.owner)) {
      b[a.id] = r2((b[a.id] || 0) + +a.opening.amount);
      if (eq) b[eq] = r2((b[eq] || 0) - +a.opening.amount);   // offset to Opening balance equity so the books balance
    }
  }
  return b;
}
// natural-sign display: assets/expenses debit-positive; liab/equity/income credit-positive
export function natural(books, id, v) { const a = idx(books).acc[id]; return a && (a.type === 'liability' || a.type === 'equity' || a.type === 'income') ? -v : v; }

export function cleared(t, acct) { return (t.clr && t.clr[acct]) || ''; }

export function catSummary(books, t, fromAcct) {
  if (t.kind === 'journal') return 'Journal entry (' + (t.lines || []).length + ' lines)';
  if (fromAcct && fromAcct !== t.acct) return acctName(books, t.acct);
  if (!t.splits || !t.splits.length) return '';
  if (t.splits.length > 1) return '— Split (' + t.splits.length + ') —';
  return acctName(books, t.splits[0].cat);
}

// amount from the perspective of an account
export function amountFor(books, t, acct) {
  if (!acct || acct === 'all') return t.kind === 'journal' ? (t.lines || []).filter(l => l.amount > 0).reduce((s, l) => s + l.amount, 0) : t.amount;
  return r2(postings(books, t).filter(p => p.acct === acct).reduce((s, p) => s + p.amount, 0));
}

export function fyRange(year) { return year === 'all' ? { from: '', to: '' } : { from: year + '-01-01', to: year + '-12-31' }; }

export function isUncategorized(books, t) {
  const I = idx(books);
  if (t.kind === 'journal') return false;
  return (t.splits || []).some(s => !s.cat || s.cat === I.role.uncatExpense || s.cat === I.role.uncatIncome) || t.acct === I.role.suspense;
}

export function lockedTxn(books, t) { return books.settings.lockDate && t.date <= books.settings.lockDate; }

export function hasReconciled(t) { return t.clr && Object.values(t.clr).includes('R'); }

export function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

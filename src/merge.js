// Three-way-ish merge of a newer remote copy of the books into the local (edited) copy.
// Keeps every local edit, adds remote transactions whose ids are not present locally, and puts field-level
// conflicts into For review. Only transactions are merged; accounts, rules, openings etc. stay as they are locally.

export function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
const strip = t => { const { seq, ...rest } = t; return rest; };
// called by the delete actions so a deleted transaction is not re-added by a later merge or append
export function recordDeleted(books, txns) {
  books.deleted = books.deleted || [];
  for (const t of txns) books.deleted.push({ id: t.id, date: t.date, amount: t.amount, payee: t.payee || '', acct: t.acct || '', ...(t.sid ? { sid: t.sid } : {}), ...(t.sidAlso && t.sidAlso.length ? { sidAlso: [...t.sidAlso] } : {}) });
}

const sidsOf = t => [t.sid, ...(t.sidAlso || [])].filter(Boolean);
const short = v => { const s = typeof v === 'string' ? v : canon(v); return s.length > 60 ? s.slice(0, 57) + '…' : s; };

// merge remote books (decrypted object) into `local` in place. Returns counts + the conflicting ids.
// `base` = {id: txn} as they were in the remote copy this browser last saw (or null if unknown)
export function mergeInto(local, remote, base = null) {
  const st = { added: 0, updated: 0, conflicts: 0, kept: 0, skippedDeleted: 0, conflictIds: [] };
  const byId = new Map(local.txns.map(t => [t.id, t]));
  const bySid = new Map(); for (const t of local.txns) for (const s of sidsOf(t)) bySid.set(s, t);
  const deadSig = new Map(); const sigOf = t => [t.date, Math.round((+t.amount || 0) * 100), (t.payee || '').trim(), t.acct || ''].join('|');
  for (const d of local.deleted || []) if (d.date) deadSig.set(sigOf(d), (deadSig.get(sigOf(d)) || 0) + 1);
  const deadIds = new Set((local.deleted || []).map(d => d.id)); const deadSids = new Set((local.deleted || []).flatMap(d => [d.sid, ...(d.sidAlso || [])]).filter(Boolean));
  local.meta = local.meta || {}; let seq = Math.max(+local.meta.seq || 0, +(remote.meta || {}).seq || 0, ...local.txns.map(t => +t.seq || 0));

  for (const r of remote.txns || []) {
    let l = byId.get(r.id) || sidsOf(r).map(s => bySid.get(s)).find(Boolean);
    if (!l) {
      const sg = sigOf(r);
      if (deadIds.has(r.id) || sidsOf(r).some(s => deadSids.has(s)) || deadSig.get(sg) > 0) { if (!deadIds.has(r.id) && !sidsOf(r).some(s => deadSids.has(s))) deadSig.set(sg, deadSig.get(sg) - 1); st.skippedDeleted++; continue; }
      const c = JSON.parse(JSON.stringify(r)); c.seq = ++seq; local.txns.push(c); byId.set(c.id, c); for (const s of sidsOf(c)) bySid.set(s, c); st.added++; continue;
    }
    if (canon(strip(l)) === canon(strip(r))) continue;
    const bt = base && base[l.id] ? base[l.id] : null;
    // fields that merge without asking
    l.clr = Object.assign({}, r.clr || {}, l.clr || {});
    l.statementRef = l.statementRef || r.statementRef || '';
    if (!l.syncedStmt && r.syncedStmt) l.syncedStmt = r.syncedStmt;
    if (!l.sid && r.sid) l.sid = r.sid;
    const ss = [...new Set([...(l.sidAlso || []), ...(r.sidAlso || [])])].filter(x => x !== l.sid); if (ss.length) l.sidAlso = ss;
    l.tags = [...new Set([...(l.tags || []), ...(r.tags || [])])].filter(x => x !== 'needs-review' || l.review);
    // everything else: field-level three-way (base = what the remote looked like when we last synced)
    const skip = new Set(['seq', 'id', 'clr', 'statementRef', 'syncedStmt', 'sid', 'sidAlso', 'tags', 'review']);
    const diffs = []; let took = false;
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
      if (skip.has(k)) continue;
      const lv = canon(l[k]), rv = canon(r[k]);
      if (lv === rv) continue;
      if (bt && rv === canon(bt[k])) continue;                       // only we changed it: keep ours
      if (bt && lv === canon(bt[k])) { if (r[k] === undefined) delete l[k]; else l[k] = JSON.parse(JSON.stringify(r[k])); took = true; continue; }   // only GitHub changed it: take it
      diffs.push([k, r[k]]);                                        // both changed (or no base): ours stays, flagged
    }
    if (diffs.length) {
      l.review = true; if (!l.tags.includes('merge-conflict')) l.tags.push('merge-conflict'); if (!l.tags.includes('needs-review')) l.tags.push('needs-review');
      l.memo = ((l.memo || '') + ' [Merge conflict - your edit kept; the GitHub copy has ' + diffs.map(([k, v]) => k + ' = ' + short(v)).join(', ') + ']').trim();
      st.conflicts++; st.conflictIds.push(l.id);
    } else if (took) st.updated++; else st.kept++;
  }
  local.meta.seq = seq;
  if (remote.deleted) { local.deleted = local.deleted || []; const have = new Set(local.deleted.map(d => d.id)); for (const d of remote.deleted) if (!have.has(d.id)) local.deleted.push(d); }
  local.meta.lastMerge = { at: new Date().toISOString(), added: st.added, updated: st.updated, conflicts: st.conflicts };
  return st;
}
export const mergeSummary = st => `${st.added} new transaction${st.added === 1 ? '' : 's'} from GitHub, ${st.updated} updated, ${st.conflicts} conflict${st.conflicts === 1 ? '' : 's'} sent to For review`;

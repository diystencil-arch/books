import { S } from './store.js';
import { idx, TYPE_LABEL, TYPES, fyRange } from './ledger.js';

export const B = () => S.books;
export function acctOptions(filter = () => true, blank = '— choose account —') {
  const groups = TYPES.map(t => ({ group: TYPE_LABEL[t], items: B().accounts.filter(a => a.type === t && a.active !== false && filter(a)).sort((x, y) => (x.code || '').localeCompare(y.code || '') || x.name.localeCompare(y.name)).map(a => [a.id, (a.code ? a.code + ' · ' : '') + a.name]) })).filter(g => g.items.length);
  return blank ? [['', blank], ...groups] : groups;
}
export const fundingFilter = a => a.type === 'asset' || a.type === 'liability';
export function ownerOptions(all) { const o = B().people.map(p => [p.id, p.name]); return all ? [['all', 'Household'], ...o] : o; }
export function bizOptions(all) { const o = B().businesses.filter(b => b.active !== false).map(b => [b.id, b.name]); return all ? [['all', 'All business lines'], ...o] : o; }
export function propOptions() { return [['', '—'], ...B().properties.map(p => [p.id, p.label])]; }
export function personName(id) { const p = idx(B()).people[id]; return p ? p.name : id || ''; }
export function bizName(id) { const b = idx(B()).biz[id]; return b ? b.name : id || ''; }
export function propLabel(id) { const p = idx(B()).prop[id]; return p ? p.label : ''; }
export function curRange() { return fyRange(S.ui.year); }
export function curFilter(extra = {}) { return { owner: S.ui.owner, ...curRange(), ...extra }; }
export function years() {
  const ys = new Set([String(new Date().getFullYear())]); B().txns.forEach(t => ys.add(t.date.slice(0, 4)));
  return [...ys].sort().reverse();
}
export function go(hash) { location.hash = hash; }

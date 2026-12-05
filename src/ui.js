// Tiny DOM helpers (no framework).
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const nf = new Intl.NumberFormat('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (n, opts = {}) => { const v = Math.round((+n || 0) * 100) / 100; const s = nf.format(Math.abs(v)); return (v < 0 ? (opts.paren ? '(' + s + ')' : '-' + s) : s); };
export const cad = n => (n < 0 ? '-$' : '$') + nf.format(Math.abs(Math.round((+n || 0) * 100) / 100));
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toast(msg, action) {
  const box = $('#toasts');
  const t = h('div', { class: 'toast' }, h('span', null, msg));
  if (action) t.append(h('button', { class: 'link', onclick: () => { action.fn(); t.remove(); } }, action.label));
  box.append(t); setTimeout(() => t.remove(), action ? 8000 : 3500);
}

export function modal(title, body, buttons = [], opts = {}) {
  const close = () => wrap.remove();
  const foot = h('div', { class: 'modal-foot' }, buttons.map(b => h('button', { class: 'btn ' + (b.cls || ''), onclick: async () => { const r = await b.fn?.(close); if (r !== false) close(); } }, b.label)));
  const wrap = h('div', { class: 'modal-back', onmousedown: e => { if (e.target === wrap && !opts.sticky) close(); } },
    h('div', { class: 'modal ' + (opts.wide ? 'wide' : '') },
      h('div', { class: 'modal-head' }, h('h3', null, title), h('button', { class: 'icon-btn', title: 'Close', onclick: close }, '×')),
      h('div', { class: 'modal-body' }, body), buttons.length ? foot : null));
  document.body.append(wrap);
  const f = wrap.querySelector('input,select,textarea'); if (f) setTimeout(() => f.focus(), 30);
  return close;
}
export function confirmBox(msg, label = 'OK') {
  return new Promise(res => modal('Please confirm', h('p', null, msg), [{ label: 'Cancel', fn: () => res(false) }, { label, cls: 'primary', fn: () => res(true) }]));
}

export function select(options, value, attrs = {}) {
  // options: [[value,label]] or [{group, items:[[v,l]]}]
  const s = h('select', attrs);
  for (const o of options) {
    if (o && o.group) { const g = h('optgroup', { label: o.group }); o.items.forEach(([v, l]) => g.append(h('option', { value: v }, l))); s.append(g); }
    else s.append(h('option', { value: o[0] }, o[1]));
  }
  s.value = value ?? ''; return s;
}
export function field(label, input, hint) { return h('label', { class: 'field' }, h('span', null, label), input, hint ? h('small', null, hint) : null); }

export function downloadBlob(name, data, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function toCSV(rows) { return rows.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\n'); }
export function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

#!/usr/bin/env python3
"""Build the encrypted books file (data/books.enc) from the private finance-system folder.

Usage:
  DASHBOARD_PASSPHRASE=... python3 tools/encrypt_seed.py [--finance-dir DIR] [--config FILE] [--out data/books.enc]
                                                         [--dump-json /tmp/x.json] [--iterations 600000]

* Reads transactions.csv, openings.csv, mortgage_*_schedule.csv and Open_Items_2026.xlsx from the
  finance folder, plus a PRIVATE config (books_private_config.json, kept outside this repo) that holds
  account names, owners, properties and bank rules.
* Writes ONLY the encrypted file. Format (same as src/crypto.js):
    "BKS1" | uint32 BE iterations | 16-byte salt | 12-byte IV | AES-256-GCM(ciphertext+tag)
  key = PBKDF2-HMAC-SHA256(passphrase, salt, iterations, 32 bytes)
* Never invents numbers: every amount comes from the source files.
"""
import argparse, csv, glob, hashlib, json, os, re, secrets, struct, sys, datetime as dt

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

def load_template():
    src = open(os.path.join(ROOT, 'src', 'coa_template.js')).read()
    return json.loads(src.split('/*BEGIN*/', 1)[1].split('/*END*/', 1)[0])

def r2(x): return round(float(x) + 0.0, 2)

def encrypt(obj, passphrase, iterations):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    salt, iv = secrets.token_bytes(16), secrets.token_bytes(12)
    key = hashlib.pbkdf2_hmac('sha256', passphrase.encode('utf-8'), salt, iterations, 32)
    ct = AESGCM(key).encrypt(iv, json.dumps(obj, separators=(',', ':')).encode('utf-8'), None)
    return b'BKS1' + struct.pack('>I', iterations) + salt + iv + ct

def decrypt(blob, passphrase):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    assert blob[:4] == b'BKS1'
    it = struct.unpack('>I', blob[4:8])[0]; salt, iv = blob[8:24], blob[24:36]
    key = hashlib.pbkdf2_hmac('sha256', passphrase.encode('utf-8'), salt, it, 32)
    return json.loads(AESGCM(key).decrypt(iv, blob[36:], None))

# ---------------------------------------------------------------- mapping
PERSONAL_MAP = [  # (category startswith, account code)
    ('Groceries', '7000'), ('Restaurants', '7010'), ('Dining', '7010'), ('Household', '7020'),
    ('Health', '7030'), ('Clothing', '7040'), ('Education', '7050'), ('Entertainment', '7060'),
    ('Kids', '7070'), ('Subscriptions', '7080'), ('Vehicle', '7090'), ('Insurance', '7100'),
    ('Utilities', '7110'), ('Bank Fees', '7120'), ('Government', '7130'), ('Shopping', '7140'),
    ('Home', '7150'), ('Property Tax', '7160'), ('Postage', '7170'),
]
RENTAL_MAP = [('Property Tax', '6080'), ('Utilities', '6100'), ('Insurance', '6010'), ('Condo Fees', '6050'),
              ('Home', '6060'), ('Household', '6060'), ('Repairs', '6060'), ('Advertising', '6000')]

def stable_id(r, used):
    base = 't_' + hashlib.sha1('|'.join([r['date'], r['vendor'], r['amount'], r['account'], r['statement_ref'], r['notes'][:120]]).encode()).hexdigest()[:10]
    i, k = base, 1
    while i in used: k += 1; i = f'{base}_{k}'
    used.add(i); return i

def source_id(r, seen):
    """Stable id of a transactions.csv row: hash of date+amount+vendor+account+receipt_ref (+ occurrence number for
    exact repeats). Stored on every app transaction as `sid` so tools/append_to_books.py can tell what is already loaded."""
    base = hashlib.sha1('|'.join([r['date'].strip(), r['amount'].strip(), r['vendor'].strip(), r['account'].strip(), r['receipt_ref'].strip()]).encode()).hexdigest()[:16]
    seen[base] = seen.get(base, 0) + 1
    return base if seen[base] == 1 else f'{base}-{seen[base]}'

def build(fin, cfg, template):
    rows = list(csv.DictReader(open(os.path.join(fin, 'transactions.csv'), newline='')))
    br = os.path.join(fin, 'bulk_rules.py')     # the owner's standing categorisation rules (private, idempotent)
    if os.path.exists(br):
        import importlib.util
        sp = importlib.util.spec_from_file_location('bulk_rules_' + hashlib.md5(os.path.abspath(br).encode()).hexdigest()[:6], br)
        mod = importlib.util.module_from_spec(sp); sp.loader.exec_module(mod); mod.apply_rows(rows)
    props = cfg['properties']
    prop_by_alias = {a: p['id'] for p in props for a in p['aliases']}
    prop_by_tag = {p['tag']: p['id'] for p in props}
    prop_by_mtg = {p['mortgage']: p['id'] for p in props}
    mtg_acct = {'house1': '2400', 'apt1': '2410'}

    # accounts
    drop = set(cfg.get('drop_template_codes', []))
    accounts = []
    for a in template:
        if a['code'] in drop: continue
        accounts.append(dict({'id': 'a' + a['code'], 'active': True}, **a))
    for f in cfg['funding_accounts']:
        accounts.append({'id': 'a' + f['code'], 'code': f['code'], 'name': f['name'], 'type': f['type'], 'detail': f['detail'],
                         'group': '', 'taxForm': '', 'taxLine': '', 'owner': f.get('owner', ''), 'active': True})
    for code, note in cfg.get('account_notes', {}).items():
        for a in accounts:
            if a['code'] == code: a['note'] = note
    A = lambda code: 'a' + code
    codes = {a['code'] for a in accounts}
    fund_map = {}
    for f in cfg['funding_accounts']:
        for m in f['match']: fund_map[m] = f['code']
    fund_map.update(cfg.get('funding_aliases', {}))

    def funding(r):
        for key in (r['account'].strip(), r['payment_method'].strip()):
            if key and key in fund_map: return fund_map[key]
        return fund_map.get('', '1090')

    sched = {}
    for path in glob.glob(os.path.join(fin, 'mortgage_*_schedule.csv')):
        for s in csv.DictReader(open(path, newline='')):
            sched[(s['mortgage'], s['date'][:7])] = s

    primary_biz = {}
    for b_ in cfg['businesses']:
        if b_.get('type') == 't2125' and not b_.get('vehicle') and b_.get('owner') and b_['owner'] not in primary_biz: primary_biz[b_['owner']] = b_['id']
    OWNER_BIZ_CATS = ('Meals & Entertainment', 'Supplies', 'Other Business Expenses', 'Vehicle/Fuel')   # business costs with no business named: the owner's main business
    acc_owner0 = {'a' + f['code']: f.get('owner', '') for f in cfg['funding_accounts']}

    def biz_of(r, tags, prop, owner=''):
        c = r['category']
        if c in OWNER_BIZ_CATS and (r['business_personal'] or '').startswith('Business'): return primary_biz.get(owner, 'personal')
        if 'rental-house1' in tags or prop == 'house1': return 'house1'
        if 'rental-apt1' in tags or prop == 'apt1': return 'apt1'
        if c == 'Rental Income': return prop or 'personal'
        if c == 'Etsy': return 'etsy'
        if c == 'Amazon': return 'amazon'
        if c == 'Turo' or c == 'Vehicle/Turo' or 'turo' in tags: return 'turo'
        if c in ('Materials', 'Postage & Shipping') and r['business_personal'].startswith('Business'): return 'etsy'
        return 'personal'

    def cat_of(r, amt, biz, prop):
        c, sub = r['category'].strip(), r['subcategory']
        if c == 'Rental Income': return {'house1': '4100', 'apt1': '4110'}.get(prop, '4900')
        if c == 'Etsy': return '4000'
        if c == 'Turo': return '4020'
        if c == 'Amazon': return '4030'
        if c == 'Government Benefits': return '4500'
        if c == 'Other Work': return '4600'
        if c == 'Transfers - Card Payment': return cfg['card_payment_account']
        if c.startswith('Transfers - Household'): return '1096'
        if c == 'Transfers - Personal Friends': return '3110'
        if c == 'Transfers - Own Cash': return '1050'
        if c == 'Transfers':
            if 'TD Visa' in sub: return cfg['td_visa_payment_account']
            return '1095'
        if c.startswith('Business Capital'): return '3200'
        if c == 'Loan Payment': return '2300'
        if c == 'Meals & Entertainment': return '5110'
        if c == 'Supplies' and biz != 'personal': return '5170'
        if c == 'Other Business Expenses' and biz != 'personal': return '5300'
        if c == 'Vehicle/Turo':
            return '5285' if 'fuel' in sub.lower() else '5280'
        if c == 'Vehicle/Fuel' and biz != 'personal':
            return '5285' if 'fuel' in sub.lower() else '5280'
        if c == 'Materials' and biz == 'etsy': return '5000'
        if c == 'Postage & Shipping' and biz == 'etsy': return '5270'
        if biz in ('house1', 'apt1'):
            for k, code in RENTAL_MAP:
                if c.startswith(k): return code
            return '6120'
        for k, code in PERSONAL_MAP:
            if c.startswith(k): return code
        return '7900' if amt < 0 else '4900'

    txns, seq, stats = [], 0, {'mortgage_split': 0, 'mortgage_unsplit': 0}
    pending_twins = []
    used_ids, seen_sid = set(), {}
    for r in sorted(rows, key=lambda r: r['date']):
        amt = r2(r['amount'])
        tags = [t.strip() for t in (r['tags'] or '').split(';') if t.strip()]
        owner = cfg['default_owner']
        for tg, who in cfg.get('owner_tags', {}).items():
            if tg in tags: owner = who
        prop = prop_by_alias.get(r['property'].strip(), '')
        if not prop:
            for tg, pid in prop_by_tag.items():
                if tg in tags: prop = pid
        fcode = funding(r)
        biz = biz_of(r, tags, prop, owner)
        hst = r2(r['tax']) if (r['tax'] or '').strip() not in ('', '0', '0.00') else 0
        memo = '; '.join(x for x in [r['subcategory'].strip(), r['notes'].strip()] if x)
        seq += 1
        t = {'id': stable_id(r, used_ids), 'sid': source_id(r, seen_sid), 'seq': seq, 'date': r['date'], 'payee': r['vendor'], 'owner': owner, 'kind': 'entry',
             'acct': A(fcode), 'amount': amt, 'biz': biz, 'prop': prop, 'tags': tags, 'memo': memo,
             'receipt': os.path.basename(r['receipt_file']) if r['receipt_file'] else '',
             'ded': bool(re.match(r'^(Y|Partial)', r['tax_deductible'] or '')), 'review': ('needs-review' in tags or 'owner-check' in tags),
             'clr': {A(fcode): 'C'} if r['reconciled'] == 'Y' else {}, 'statementRef': r['statement_ref'],
             'src': {'payment_method': r['payment_method'], 'receipt_ref': r['receipt_ref'], 'category': r['category'],
                     'business_personal': r['business_personal'], 'tax_deductible': r['tax_deductible']}}
        if r['category'] == 'Mortgage':
            m = re.search(r'MTG\d+\.\d+', r['vendor'] + ' ' + r['notes'] + ' ' + r['subcategory'])
            mid = m.group(0) if m else ''
            pid = prop_by_mtg.get(mid, prop)
            t['prop'] = pid; t['biz'] = pid or biz
            s = sched.get((mid, r['date'][:7]))
            liab = A(mtg_acct.get(pid, '2400'))
            if s and abs(r2(s['total']) + amt) < 0.005:
                t['splits'] = [{'cat': liab, 'amount': r2(s['principal']), 'hst': 0, 'memo': 'Principal (lender schedule)'},
                               {'cat': A('6020'), 'amount': r2(s['interest']), 'hst': 0, 'memo': 'Interest (lender schedule)'}]
                stats['mortgage_split'] += 1
            else:
                t['splits'] = [{'cat': liab, 'amount': -amt, 'hst': 0, 'memo': 'Interest/principal split unknown'}]
                if 'needs-review' not in t['tags']: t['tags'].append('needs-review')
                t['review'] = True
                stats['mortgage_unsplit'] += 1
        else:
            code = cat_of(r, amt, biz, prop)
            if code not in codes: code = '7900' if amt < 0 else '4900'
            t['splits'] = [{'cat': A(code), 'amount': -amt, 'hst': hst}]
        txns.append(t)
        ao = acc_owner0.get(t['acct'], '')
        if t['biz'] == 'turo' and ao and ao != owner and 'splits' in t:
            # Turo item (belongs to `owner`'s T2125) that moved through the OTHER spouse's account: keep the bank leg with the
            # account holder (Dr/Cr spouse clearing 1096) and add a twin owned by the Turo owner (Dr/Cr clearing, income/expense).
            a_ = t['amount']
            twin = {'id': t['id'] + '_sp', 'sid': t['sid'] + '-sp', 'twinOf': t['sid'], 'seq': 0, 'date': t['date'], 'payee': t['payee'], 'owner': owner, 'kind': 'entry',
                    'acct': A('1096'), 'amount': a_, 'biz': 'turo', 'prop': '', 'tags': list(dict.fromkeys(t['tags'] + ['spouse-funding'])),
                    'memo': 'Paid through the other spouse\'s account: due from/to spouse via clearing account 1096 (' + t['sid'][:8] + ')', 'receipt': t['receipt'], 'ded': t['ded'],
                    'review': False, 'clr': {}, 'statementRef': '', 'src': dict(t['src']), 'splits': [dict(x) for x in t['splits']]}
            t['owner'] = ao; t['biz'] = 'personal'; t['splits'] = [{'cat': A('1096'), 'amount': -a_, 'hst': 0}]
            t['memo'] = (t['memo'] + '; ' if t['memo'] else '') + 'Turo item (the Turo owner\'s business) paid through this account - spouse clearing 1096; twin entry carries the income/expense'
            pending_twins.append(twin); stats['turo_cross_spouse_twins'] = stats.get('turo_cross_spouse_twins', 0) + 1

    for tw in pending_twins:
        seq += 1; tw['seq'] = seq; txns.append(tw)

    # spouse-to-spouse chequing transfers: two statement lines -> ONE transfer
    groups = {}
    for t in txns:
        for tg in t['tags']:
            if tg.startswith('xfer-pair-'): groups.setdefault(tg, []).append(t)
    acc_owner = {'a' + f['code']: f.get('owner', '') for f in cfg['funding_accounts']}
    drop_ids, pairs = set(), 0
    for tg, g in groups.items():
        if len(g) != 2: continue
        src = next((x for x in g if x['amount'] < 0), None); dst = next((x for x in g if x['amount'] > 0), None)
        if not src or not dst or abs(src['amount'] + dst['amount']) > 0.005: continue
        a = abs(src['amount'])
        src['splits'] = [{'cat': dst['acct'], 'amount': a, 'hst': 0}]
        src['clr'] = dict(dst['clr'], **src['clr'])
        src['tags'] = [x for x in dict.fromkeys(src['tags'] + dst['tags']) if x != 'needs-review']
        src['review'] = False; src['biz'] = 'personal'; src['prop'] = ''
        src['memo'] = 'Transfer between the two chequing accounts (one entry; both statement lines matched by shared bank reference)'
        nm = lambda aid: next((p['name'] for p in cfg['people'] if p['id'] == acc_owner.get(aid)), 'account')
        src['payee'] = 'Transfer: ' + nm(src['acct']) + ' chequing \u2192 ' + nm(dst['acct']) + ' chequing'
        src['sidAlso'] = [dst['sid']]
        drop_ids.add(dst['id']); pairs += 1
    txns = [t for t in txns if t['id'] not in drop_ids]
    stats['spouse_transfers_paired'] = pairs

    # openings
    om = cfg.get('openings_map', {})
    op_path = os.path.join(fin, 'openings.csv'); n_open = 0
    if os.path.exists(op_path):
        for o in csv.DictReader(open(op_path, newline='')):
            if (o.get('balance') or '').strip() and (o.get('as_of_date') or '').strip() and o['account'] in om:
                for a in accounts:
                    if a['code'] == om[o['account']]:
                        a['opening'] = {'date': o['as_of_date'], 'amount': r2(o['balance'])}; n_open += 1

    # mortgage schedules
    ms = []
    for (mid, _), s in sorted(sched.items(), key=lambda kv: kv[1]['date']):
        ms.append({'prop': prop_by_mtg.get(mid, ''), 'date': s['date'], 'principal': r2(s['principal']), 'interest': r2(s['interest']), 'total': r2(s['total'])})

    # rules
    rules = []
    for i, rl in enumerate(cfg.get('rules', [])):
        st = dict(rl.get('set', {}))
        if st.get('cat'): st['cat'] = A(st['cat'])
        rules.append({'id': 'r_s%02d' % i, 'name': rl['name'], 'match': rl['match'], 'dir': rl.get('dir', 'any'), 'set': st, 'active': True})

    # open items
    items = load_open_items(fin, cfg, txns)

    people = cfg['people']
    books = {
        'meta': {'version': 1, 'rev': dt.datetime.now(dt.timezone.utc).isoformat(), 'created': dt.datetime.now(dt.timezone.utc).isoformat(), 'savedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
                 'seq': seq, 'source': 'tools/encrypt_seed.py', 'dirty': False},
        'settings': {'fiscalYearStart': '01-01', 'lockDate': '', 'currency': 'CAD', 'province': 'ON'},
        'people': people, 'businesses': cfg['businesses'],
        'properties': [{'id': p['id'], 'label': p['label'], 'split': p.get('split', {})} for p in props],
        'accounts': accounts, 'txns': txns, 'rules': rules, 'reconciliations': [], 'openItems': items,
        'mortgageSchedules': ms, 'attachments': {}, 'taxInputs': {},
    }
    stats.update(txns=len(txns), accounts=len(accounts), rules=len(rules), open_items=len(items), openings=n_open,
                 review=sum(1 for t in txns if t['review']), linked_items=sum(1 for o in items if o['txns']))
    return books, stats

def load_open_items(fin, cfg, txns):
    path = os.path.join(fin, 'Open_Items_2026.xlsx')
    if not os.path.exists(path): return []
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=True)
    names = {p['name'].lower(): p['id'] for p in cfg['people']}
    def owner(v): return names.get(str(v or '').strip().lower(), '')
    def s(v): return '' if v is None else (v.strftime('%Y-%m-%d') if hasattr(v, 'strftime') else str(v))
    out = []
    def link(date, amount):
        if not re.match(r'^\d{4}-\d{2}-\d{2}$', date or ''): return []
        try: a = abs(float(str(amount).replace(',', '').replace('$', '')))
        except Exception: return []
        hits = [t['id'] for t in txns if t['date'] == date and abs(abs(t['amount']) - a) < 0.005]
        return hits if len(hits) == 1 else []
    if 'Questions' in wb.sheetnames:
        for row in wb['Questions'].iter_rows(min_row=2, values_only=True):
            if not any(row): continue
            num, area, date, amount, desc, q, own, status, ans = (list(row) + [None] * 9)[:9]
            out.append({'id': 'oi_q%03d' % len(out), 'type': 'question', 'num': s(num), 'area': s(area), 'date': s(date), 'amount': s(amount),
                        'description': s(desc), 'question': s(q), 'owner': owner(own), 'status': s(status) or 'Open', 'answer': s(ans), 'txns': link(s(date), amount)})
    if 'Missing Documents' in wb.sheetnames:
        for row in wb['Missing Documents'].iter_rows(min_row=2, values_only=True):
            if not any(row): continue
            acct, month, have, notes, own, status, ans = (list(row) + [None] * 7)[:7]
            if str(have or '').lower() == 'have' and str(status or '').lower() == 'done': continue
            out.append({'id': 'oi_d%03d' % len(out), 'type': 'document', 'area': s(acct), 'date': s(month), 'amount': '', 'description': f'Statement status: {s(have)}',
                        'question': s(notes) or f'Please provide the {s(acct)} statement for {s(month)}.', 'owner': owner(own), 'status': s(status) or 'Open', 'answer': s(ans), 'txns': []})
    if 'Missing Transactions' in wb.sheetnames:
        for row in wb['Missing Transactions'].iter_rows(min_row=2, values_only=True):
            if not any(row): continue
            acct, period, cnt, wd, dep, issue, own, status, ans = (list(row) + [None] * 9)[:9]
            loaded = any(str(acct).startswith(p['name'] + ' CIBC') for p in cfg['people'])
            if loaded: status, ans = 'Done', 'Statement lines loaded into the books on 2026-12-04 (unknown items are in For review).'
            out.append({'id': 'oi_t%03d' % len(out), 'type': 'transaction', 'area': s(acct), 'date': s(period), 'amount': '',
                        'description': f'Lines: {s(cnt)} · withdrawals/gap: {s(wd)} · deposits: {s(dep)}', 'question': s(issue), 'owner': owner(own), 'status': s(status) or 'Open', 'answer': s(ans), 'txns': []})
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--finance-dir', default=os.environ.get('FINANCE_DIR', '/workspace/finance-system'))
    ap.add_argument('--config', default=None)
    ap.add_argument('--out', default=os.path.join(ROOT, 'data', 'books.enc'))
    ap.add_argument('--dump-json', default=None, help='write plaintext JSON for local testing (must be outside the repo)')
    ap.add_argument('--iterations', type=int, default=600000)
    ap.add_argument('--passphrase-env', default='DASHBOARD_PASSPHRASE')
    ap.add_argument('--no-encrypt', action='store_true')
    ap.add_argument('--wipe-app-edits', action='store_true', help='required to overwrite --out: this rebuilds from scratch and LOSES edits made in the app. Use tools/append_to_books.py instead.')
    a = ap.parse_args()
    cfg = json.load(open(a.config or os.path.join(a.finance_dir, 'books_private_config.json')))
    books, stats = build(a.finance_dir, cfg, load_template())
    # sanity: every txn balanced
    for t in books['txns']:
        assert abs(t['amount'] + sum(s['amount'] for s in t['splits'])) < 0.005, t['id']
    if a.dump_json:
        if os.path.abspath(a.dump_json).startswith(ROOT + os.sep): sys.exit('refusing to write plaintext inside the repo')
        json.dump(books, open(a.dump_json, 'w'), indent=1)
    if not a.no_encrypt:
        pw = os.environ.get(a.passphrase_env, '')
        if not pw: sys.exit(f'{a.passphrase_env} is not set - nothing encrypted')
        if a.iterations < 600000: sys.exit('iterations must be >= 600000')
        if os.path.exists(a.out) and not a.wipe_app_edits: sys.exit('refusing to overwrite ' + a.out + ': a rebuild would wipe edits made in the app. Use tools/append_to_books.py (or pass --wipe-app-edits).')
        blob = encrypt(books, pw, a.iterations)
        assert decrypt(blob, pw)['meta']['seq'] == books['meta']['seq']
        os.makedirs(os.path.dirname(a.out), exist_ok=True)
        open(a.out, 'wb').write(blob)
        stats['bytes'] = len(blob)
    print(json.dumps(stats))

if __name__ == '__main__':
    main()

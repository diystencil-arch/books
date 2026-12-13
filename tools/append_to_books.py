#!/usr/bin/env python3
"""Append new rows from the private transactions.csv to the live encrypted books WITHOUT touching edits made in the app.

  DASHBOARD_PASSPHRASE=... python3 tools/append_to_books.py [--dry-run] [--no-push] [--finance-dir DIR] [--config FILE]

What it does
  1. git fetch, then reads data/books.enc from origin/main (the live copy - never the local file) and decrypts it with
     $DASHBOARD_PASSPHRASE (never printed).
  2. Maps every row of transactions.csv exactly like tools/encrypt_seed.py (same build()), each tagged with a stable
     source id `sid` = sha1(date|amount|vendor|account|receipt_ref)[:16] (+ "-n" for exact repeats).
  3. Backfills `sid` on app transactions that lack it (match by seed id, then by date+amount+payee+account).
  4. Rows whose sid is already in the books, or that were deleted in the app (books.deleted tombstones), are skipped.
     Existing app transactions are NEVER overwritten; the only change to an existing one is marking it cleared when the
     CSV newly shows it matched to a statement line (clr + statementRef).
  5. A new statement line that matches a receipt already in the app (same account and amount, within 3 days) marks that
     receipt cleared instead of adding a duplicate. A new receipt that matches an existing statement line is added but
     flagged For review as a possible duplicate.
  6. Bumps meta.rev / meta.dataVersion, re-encrypts (same salt, fresh IV), runs tools/prepush_check.sh, commits and does a
     normal `git push`.
--dry-run prints counts only and writes nothing. Output never contains payees or amounts.
Not appended: accounts, rules, openings, mortgage schedules, open items (change those in the app).
"""
import argparse, datetime as dt, hashlib, json, os, struct, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import encrypt_seed as es  # noqa: E402

STATEMENT = 'Statement (private)'

def git(*a, check=True, text=True):
    r = subprocess.run(['git', '-C', ROOT, *a], capture_output=True, text=text)
    if check and r.returncode: sys.exit('git ' + ' '.join(a) + ' failed: ' + (r.stderr if text else r.stderr.decode()).strip()[:300])
    return r

def encrypt_same_key(obj, pw, salt, it):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    iv = os.urandom(12)
    key = hashlib.pbkdf2_hmac('sha256', pw.encode('utf-8'), salt, it, 32)
    ct = AESGCM(key).encrypt(iv, json.dumps(obj, separators=(',', ':')).encode('utf-8'), None)
    return b'BKS1' + struct.pack('>I', it) + salt + iv + ct

def days(a, b):
    f = lambda s: dt.date.fromisoformat(s[:10])
    try: return abs((f(a) - f(b)).days)
    except Exception: return 999

def is_stmt(t): return (t.get('src') or {}).get('receipt_ref') == STATEMENT

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--finance-dir', default=os.environ.get('FINANCE_DIR', '/workspace/finance-system'))
    ap.add_argument('--config', default=None)
    ap.add_argument('--dry-run', action='store_true', help='print counts only; write/commit/push nothing')
    ap.add_argument('--no-push', action='store_true', help='write data/books.enc and commit, but do not push')
    ap.add_argument('--apply-csv-changes', action='store_true', help='also push CATEGORY/OWNER changes of rows already in the books (see baseline)')
    ap.add_argument('--baseline-csv', default=None, help='the transactions.csv BEFORE the change (used to tell an untouched app row from one the user edited)')
    ap.add_argument('--patch', default=None, help='JSON config patch (people/businesses/rules) with expect-guards; applied once per patch id')
    ap.add_argument('--remote', default='origin'); ap.add_argument('--branch', default='main')
    ap.add_argument('--input-enc', default=None, help='TEST ONLY: read this file instead of origin/main and write to --output-enc')
    ap.add_argument('--output-enc', default=None, help='TEST ONLY: write here and skip git entirely')
    a = ap.parse_args()
    pw = os.environ.get('DASHBOARD_PASSPHRASE', '')
    if not pw: sys.exit('DASHBOARD_PASSPHRASE is not set')

    # 1. live copy
    testing = bool(a.input_enc)
    if testing:
        blob = open(a.input_enc, 'rb').read()
    else:
        git('fetch', '-q', a.remote, a.branch)
        blob = git('show', f'{a.remote}/{a.branch}:data/books.enc', text=False).stdout
    if blob[:4] != b'BKS1': sys.exit('remote data/books.enc is not a BKS1 file')
    it = struct.unpack('>I', blob[4:8])[0]; salt = blob[8:24]
    if it < 600000: sys.exit('remote file uses fewer than 600000 PBKDF2 iterations - refusing')
    try: books = es.decrypt(blob, pw)
    except Exception: sys.exit('could not decrypt the live books.enc with DASHBOARD_PASSPHRASE')
    T = books['txns']
    acct_ids = {x['id'] for x in books['accounts']}

    # 2. map the whole CSV with the seed's own logic
    cfg = json.load(open(a.config or os.path.join(a.finance_dir, 'books_private_config.json')))
    mapped, _ = es.build(a.finance_dir, cfg, es.load_template())
    M = sorted(mapped['txns'], key=lambda t: t['seq'])

    base_rows = None; relink = {}; relinked = 0
    if a.apply_csv_changes and a.baseline_csv:
        import csv as _csv
        base_rows = list(_csv.DictReader(open(a.baseline_csv, newline='')))
        cur_rows = list(_csv.DictReader(open(os.path.join(a.finance_dir, 'transactions.csv'), newline='')))
        def _sids(rows):
            seen, out = {}, []
            for r in sorted(rows, key=lambda r: r['date']):
                out.append((r, es.source_id(r, seen)))
            return out
        bs, cs = _sids(base_rows), _sids(cur_rows)
        bset = {x for _, x in bs}; cset = {x for _, x in cs}
        gone = [(r, x) for r, x in bs if x not in cset]; fresh = [(r, x) for r, x in cs if x not in bset]
        ident = lambda r: (r['date'].strip(), r['amount'].strip(), r['vendor'].strip(), r['receipt_ref'].strip(), r['receipt_file'].strip())
        for r, ns in fresh:
            cands = [x for br, x in gone if ident(br) == ident(r)]
            if len(cands) == 1 and sum(1 for r2, _ in fresh if ident(r2) == ident(r)) == 1:
                relink[ns] = cands[0]

    dele = books.get('deleted') or []
    dead_ids = {d['id'] for d in dele if isinstance(d, dict) and d.get('id')}
    dead_sids = {s for d in dele if isinstance(d, dict) for s in ([d.get('sid')] + list(d.get('sidAlso') or [])) if s}

    from collections import Counter
    dead_sig = Counter((d.get('date'), int(round(float(d.get('amount', 0)) * 100)), (d.get('payee') or '').strip(), d.get('acct')) for d in dele if isinstance(d, dict) and d.get('date'))
    msig = lambda t: (t.get('date'), int(round(float(t.get('amount', 0)) * 100)), (t.get('payee') or '').strip(), t.get('acct'))

    # 3. backfill sids
    def sids_of(t): return ([t['sid']] if t.get('sid') else []) + list(t.get('sidAlso') or [])
    by_sid = {}
    for t in T:
        for s in sids_of(t): by_sid[s] = t
    by_id = {t['id']: t for t in T}
    nosid = [t for t in T if not t.get('sid') and t.get('kind', 'entry') == 'entry']
    sig = lambda t: (t.get('date'), round(float(t.get('amount', 0)), 2), (t.get('payee') or '').strip(), t.get('acct'))
    sig_map = {}
    for t in nosid: sig_map.setdefault(sig(t), []).append(t)
    claimed = set(); backfilled = 0; present = 0; skipped_deleted = 0; partial = 0
    new, pair_of = [], {}
    for m in M:
        keys = sids_of(m)
        hits = [by_sid[k] for k in keys if k in by_sid]
        e = hits[0] if hits else None
        if e is not None and len({id(h) for h in hits}) == 1 and len(hits) < len(keys) and m.get('sidAlso'):
            partial += 1   # one half of a paired transfer is already in the books on its own
        if e is None and (m['id'] in dead_ids or any(k in dead_sids for k in keys)):
            skipped_deleted += 1; continue
        if e is None and by_id.get(m['id']) is None and dead_sig.get(msig(m), 0) > 0 and not [x for x in sig_map.get(sig(m), []) if id(x) not in claimed]:
            dead_sig[msig(m)] -= 1; skipped_deleted += 1; continue   # deleted in the app (id drifted since)
        if e is None:
            c = by_id.get(m['id'])
            if c is not None and not c.get('sid') and id(c) not in claimed: e = c
            else:
                c = [x for x in sig_map.get(sig(m), []) if id(x) not in claimed and not x.get('sid')]
                if len(c) >= 1: e = c[0]
            if e is not None:
                e['sid'] = m['sid']
                if m.get('sidAlso'): e['sidAlso'] = list(m['sidAlso'])
                for k in keys: by_sid[k] = e
                backfilled += 1
        if e is None and m['sid'] in relink and relink[m['sid']] in by_sid:
            e = by_sid[relink[m['sid']]]          # same CSV row, sid changed because a key field (e.g. the card) was corrected
            if id(e) not in claimed:
                e.setdefault('sidAlso', [])
                if e.get('sid') and e['sid'] not in e['sidAlso']: e['sidAlso'].append(e['sid'])
                e['sidAlso'] = [x for x in e['sidAlso'] if x != m['sid']]
                e['sid'] = m['sid']; by_sid[m['sid']] = e; relinked += 1
            else:
                e = None
        if e is None:
            new.append(m); continue
        claimed.add(id(e)); present += 1; pair_of[m['sid']] = (m, e)
        for k in m.get('sidAlso') or []:
            if k not in sids_of(e): e.setdefault('sidAlso', []).append(k); by_sid[k] = e

    # newly matched-to-statement status on rows already in the books (set once per statement_ref)
    status_updates = 0
    for m, e in pair_of.values():
        ref = m.get('statementRef') or ''
        if ref and e.get('syncedStmt') != ref and not e.get('statementRef'):
            for ac, v in (m.get('clr') or {}).items():
                e.setdefault('clr', {}).setdefault(ac, v)
            e['statementRef'] = ref; e['syncedStmt'] = ref; status_updates += 1

    # 3b. optional: push category/owner changes of existing rows (only rows the user has NOT edited in the app)
    upd = {'rows_changed_in_csv': 0, 'rows_updated': 0, 'skipped_user_edited': 0, 'skipped_missing_account': 0}
    updated_sids = set()
    if a.apply_csv_changes:
        if not a.baseline_csv: sys.exit('--apply-csv-changes needs --baseline-csv (the CSV as it was when the app copy was last in sync)')
        import tempfile, shutil
        with tempfile.TemporaryDirectory() as td:
            for f in os.listdir(a.finance_dir):
                if f.endswith(('.csv', '.xlsx', '.json')) and f != 'transactions.csv':
                    try: os.symlink(os.path.join(a.finance_dir, f), os.path.join(td, f))
                    except OSError: pass
            shutil.copy(a.baseline_csv, os.path.join(td, 'transactions.csv'))   # no bulk_rules.py here -> the pre-change mapping
            old_mapped, _ = es.build(td, cfg, es.load_template())
        O = {m_['sid']: m_ for m_ in old_mapped['txns']}
        def tracked(t):
            return {'owner': t.get('owner'), 'biz': t.get('biz'), 'prop': t.get('prop') or '', 'tags': sorted(set(t.get('tags') or [])), 'review': bool(t.get('review')),
                    'splits': [(x.get('cat'), round(float(x.get('amount', 0)), 2), round(float(x.get('hst') or 0), 2)) for x in (t.get('splits') or [])], 'ded': bool(t.get('ded')), 'payee': t.get('payee'),
                    'acct': t.get('acct'), 'amount': round(float(t.get('amount', 0)), 2), 'memo': (t.get('memo') or '')}
        for m_ in M:
            e = by_sid.get(m_['sid'])
            okey = m_['sid'] if m_['sid'] in O else relink.get(m_['sid'])
            if e is None or okey not in O or m_.get('twinOf'): continue
            o_ = O[okey]
            if tracked(o_) == tracked(m_): continue
            upd['rows_changed_in_csv'] += 1
            if tracked(e) != tracked(o_): upd['skipped_user_edited'] += 1; continue          # the user touched this row in the app
            if any(x['cat'] not in acct_ids for x in m_['splits']): upd['skipped_missing_account'] += 1; continue
            if m_['acct'] in acct_ids:
                if e.get('acct') != m_['acct'] and (e.get('clr') or {}).get(e.get('acct')):
                    e['clr'][m_['acct']] = e['clr'].pop(e.get('acct'))
                e['acct'] = m_['acct']
            for k in ('payment_method', 'receipt_ref'):
                if k in (m_.get('src') or {}): e.setdefault('src', {})[k] = m_['src'][k]
            for k in ('owner', 'biz', 'prop', 'ded', 'review'): e[k] = m_[k]
            e['tags'] = list(m_['tags']); e['splits'] = [dict(x) for x in m_['splits']]
            if e.get('memo') == o_.get('memo'): e['memo'] = m_['memo']
            e['src'] = dict(e.get('src') or {}, **{k: v for k, v in (m_.get('src') or {}).items() if k in ('category', 'business_personal', 'tax_deductible')})
            e['bulkUpdated'] = dt.date.today().isoformat()
            upd['rows_updated'] += 1; updated_sids.add(m_['sid'])
    # cross-spouse twin rows follow their base row: add only when the base row was updated or is being added
    new_sids = {n['sid'] for n in new}; keep = []
    for n in new:
        if n.get('twinOf') and n['twinOf'] not in updated_sids and n['twinOf'] not in new_sids: upd['twin_skipped_base_not_updated'] = upd.get('twin_skipped_base_not_updated', 0) + 1; continue
        keep.append(n)
    new = keep

    # 3c. config patch (people / businesses / rules) - guarded and applied once
    patch_stats = {}
    if a.patch:
        P = json.load(open(a.patch)); pid = P['id']; applied = books['meta'].setdefault('patchesApplied', [])
        if pid in applied: patch_stats['already_applied'] = True
        else:
            ch = []
            for coll, key in (('people', 'people'), ('businesses', 'businesses')):
                for pit in P.get(key, []):
                    obj = next((x for x in books[coll] if x['id'] == pit['id']), None)
                    if obj is None: patch_stats[f'{coll}:{pit["id"]}'] = 'missing'; continue
                    exp = pit.get('expect', {})
                    if any(obj.get(k) != v for k, v in exp.items()): patch_stats[f'{coll}:{pit["id"]}'] = 'skipped (changed in app)'; continue
                    obj.update(pit['set']); ch.append(f'{coll}:{pit["id"]}'); patch_stats[f'{coll}:{pit["id"]}'] = 'updated'
            have = {r_['id'] for r_ in books.get('rules', [])}
            for r_ in P.get('rules_add', []):
                if r_['id'] not in have: books.setdefault('rules', []).append(r_); ch.append('rule:' + r_['id'])
            for pit in P.get('rules_update', []):
                r_ = next((x for x in books.get('rules', []) if x['id'] == pit['id']), None)
                if r_ is None or any(r_.get('set', {}).get(k) != v for k, v in pit.get('expect_set', {}).items()): patch_stats['rule:' + pit['id']] = 'skipped'; continue
                r_.setdefault('set', {}).update(pit['set']); ch.append('rule:' + pit['id'])
            for coll, key in (('accounts', 'accounts_update'), ('openItems', 'open_items_update')):
                for pit in P.get(key, []):
                    obj = next((x for x in books.get(coll, []) if x['id'] == pit['id']), None)
                    if obj is None: patch_stats[f'{coll}:{pit["id"]}'] = 'missing'; continue
                    exp = pit.get('expect', {})
                    if any(obj.get(k) != v for k, v in exp.items()): patch_stats[f'{coll}:{pit["id"]}'] = 'skipped (changed in app)'; continue
                    obj.update(pit['set']); ch.append(f'{coll}:{pit["id"]}'); patch_stats[f'{coll}:{pit["id"]}'] = 'updated'
            for coll, key in (('accounts', 'accounts_add'), ('openItems', 'open_items_add')):
                for pit in P.get(key, []):
                    if any(x.get('id') == pit['id'] for x in books.get(coll, [])):
                        patch_stats[f'{coll}:{pit["id"]}'] = 'already present'; continue
                    books.setdefault(coll, []).append(pit); ch.append(f'{coll}:{pit["id"]}'); patch_stats[f'{coll}:{pit["id"]}'] = 'added'
            patch_stats['changed'] = len(ch); patch_stats['rules_added'] = sum(1 for c in ch if c.startswith('rule:') and c[5:] not in {x['id'] for x in P.get('rules_update', [])})
            if ch: applied.append(pid)

    # funding accounts added by a patch must be visible to the new-row validator
    acct_ids = {x['id'] for x in books['accounts']}

    # 4. new rows: dedupe against receipts already in the app, validate, append
    seq = int(books['meta'].get('seq') or 0); seq = max([seq] + [int(t.get('seq') or 0) for t in T])
    used_ids = set(by_id); matched = 0; dup_flag = 0; added = 0; fixed_cats = 0
    added_by = {}
    consumed = set()
    for m in sorted(new, key=lambda t: (t['date'], t['seq'])):
        cand = [e for e in T if e.get('kind', 'entry') == 'entry' and e.get('acct') == m['acct'] and id(e) not in consumed
                and abs(float(e['amount']) - float(m['amount'])) < 0.005 and days(e['date'], m['date']) <= 3 and m['acct'] in acct_ids]
        if is_stmt(m):
            rc = [e for e in cand if not is_stmt(e) and not e.get('statementRef') and not (e.get('clr') or {}).get(m['acct'])]
            if rc:
                e = min(rc, key=lambda x: days(x['date'], m['date']))
                consumed.add(id(e))
                e.setdefault('clr', {})[m['acct']] = 'C'
                if m.get('statementRef'): e['statementRef'] = m['statementRef']; e['syncedStmt'] = m['statementRef']
                e.setdefault('sidAlso', []).extend(sids_of(m))
                matched += 1; continue
        else:
            if any(is_stmt(e) for e in cand):
                for k in ('needs-review', 'possible-duplicate'):
                    if k not in m['tags']: m['tags'].append(k)
                m['review'] = True
                m['memo'] = (m['memo'] + '; ' if m['memo'] else '') + 'Possible duplicate of a bank-statement line already in the books (same account and amount within 3 days)'
                dup_flag += 1
        bad = [s for s in m['splits'] if s['cat'] not in acct_ids]
        if m['acct'] not in acct_ids or bad:
            if m['acct'] not in acct_ids: m['acct'] = 'a1090' if 'a1090' in acct_ids else m['acct']
            for s in bad: s['cat'] = 'a7900' if m['amount'] < 0 else 'a4900'
            for k in ('needs-review',):
                if k not in m['tags']: m['tags'].append(k)
            m['review'] = True; m['memo'] = (m['memo'] + '; ' if m['memo'] else '') + 'Account or category from the CSV is not in the app chart - set it'
            fixed_cats += 1
        seq += 1; m['seq'] = seq
        base = m['id']; i = base; n = 1
        while i in used_ids: n += 1; i = f'{base}_{n}'
        m['id'] = i; used_ids.add(i)
        T.append(m); added += 1
        key = (m['acct'], m['date'][:7]); added_by[key] = added_by.get(key, 0) + 1
    # integrity
    assert len({t['id'] for t in T}) == len(T), 'duplicate ids'
    sd = [s for t in T for s in sids_of(t)]
    assert len(set(sd)) == len(sd), 'duplicate source ids'
    for t in T:
        if t.get('kind', 'entry') == 'entry' and t.get('splits'):
            assert abs(float(t['amount']) + sum(float(s['amount']) for s in t['splits'])) < 0.005, 'unbalanced txn'

    names = {x['id']: x['name'] for x in books['accounts']}
    stats = {'csv_rows_mapped': len(M), 'already_in_books': present, 'sid_backfilled': backfilled, 'new_rows_added': added,
             'matched_existing_receipts': matched, 'possible_duplicates_flagged': dup_flag, 'reconciled_status_updates': status_updates,
             'skipped_deleted_in_app': skipped_deleted, 'relinked_sid_changed': relinked, 'partial_pairs_skipped': partial, 'unknown_account_or_category': fixed_cats,
             'added_by_account_month': {f'{ac}|{mo}': n for (ac, mo), n in sorted(added_by.items())}}
    stats.update(upd); stats['patch'] = patch_stats
    changed = added + backfilled + status_updates + matched + upd['rows_updated'] + (1 if patch_stats.get('changed') else 0)
    stats['dry_run'] = bool(a.dry_run); stats['will_write'] = bool(changed)
    if a.dry_run or not changed:
        print(json.dumps(stats, indent=1))
        if not changed: print('Nothing to append.')
        return

    # 5. bump version, re-encrypt, commit, push
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    m_ = books['meta']; m_['rev'] = now; m_['savedAt'] = now; m_['seq'] = seq; m_['source'] = 'tools/append_to_books.py'
    m_['dataVersion'] = int(m_.get('dataVersion') or 1) + 1; m_['appendedAt'] = now; m_['dirty'] = False
    for k in ('baseSha', 'lastSync', 'baseHashes', 'lastMerge'): m_.pop(k, None)
    out = encrypt_same_key(books, pw, salt, it)
    assert es.decrypt(out, pw)['meta']['dataVersion'] == m_['dataVersion']
    if a.output_enc:
        open(a.output_enc, 'wb').write(out); stats['wrote'] = a.output_enc; print(json.dumps(stats, indent=1)); return
    if git('status', '--porcelain').stdout.strip(): sys.exit('books-app working tree is not clean - commit or stash first')
    git('merge', '--ff-only', f'{a.remote}/{a.branch}')
    open(os.path.join(ROOT, 'data', 'books.enc'), 'wb').write(out)
    r = subprocess.run([os.path.join(HERE, 'prepush_check.sh'), ROOT], capture_output=True, text=True)
    print((r.stdout + r.stderr).strip()[-300:])
    if r.returncode:
        git('checkout', '--', 'data/books.enc'); sys.exit('pre-push check failed - nothing committed')
    git('add', 'data/books.enc')
    git('commit', '-q', '-m', f'Append data (encrypted): {added} new, {matched} matched, {status_updates + backfilled + upd["rows_updated"]} updated')
    stats['commit'] = git('rev-parse', '--short', 'HEAD').stdout.strip()
    if not a.no_push:
        p = git('push', a.remote, 'HEAD:' + a.branch, check=False)
        if p.returncode: sys.exit('push failed (remote moved?). Re-run the script; nothing was force-pushed.\n' + p.stderr.strip()[:300])
        stats['pushed'] = True
    print(json.dumps(stats, indent=1))

if __name__ == '__main__':
    main()

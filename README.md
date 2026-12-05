# Household Books

A QuickBooks-style double-entry bookkeeping app for a two-person household where both people are self-employed and file separate Canadian returns. It runs entirely in the browser as a static site on GitHub Pages.

## Privacy model

* The repository holds **only app code** plus `data/books.enc`, which is the books file encrypted with **AES-256-GCM**. The key is derived from a passphrase with **PBKDF2-SHA256** (600,000 iterations). The random salt and IV are in the file header.
* Decryption happens only in your browser through WebCrypto. There's no server, no analytics and no third-party scripts, and a strict Content-Security-Policy is set.
* Edits autosave, encrypted, to this browser's IndexedDB. **Sync to GitHub** re-encrypts the books and commits `data/books.enc` through the GitHub contents API. It uses a fine-grained token that is stored only in this browser's localStorage.
* Receipt images are never committed. A transaction keeps the receipt filename, and small images can be attached inside the encrypted file.
* `tools/prepush_check.sh` runs before every push. It aborts if any data file (csv/json/images/pdf/xlsx…) or any private term from a list kept *outside* the repo is found.

## Features

* Dashboard with income vs expenses by month, profit per business line, balances, an HST estimate and review counts
* Chart of accounts mapped to CRA lines (T2125, T776, GST34). You can add, edit, merge or deactivate accounts.
* Bank-feed style register with inline category/owner/business edits, bulk move/owner/tags, splits, transfers, journal entries and undo
* CSV import with column mapping, bank rules and duplicate detection, plus a For-review queue
* QuickBooks-style reconciliation with a reconciliation history
* Reports: P&L (total, by month, by class), Balance Sheet, Trial Balance, General Ledger, QuickReport, T2125 per spouse, T776 per property with an ownership split, a GST34 worksheet (regular and quick method) and Sales tax liability. All reports export to CSV and print.
* Open-items task list with answers and linked transactions
* Settings for people and HST registration, business lines, properties (labels only), lock date, GitHub sync, passphrase change and encrypted backup export/import

## Building the encrypted seed (owner only)

```
DASHBOARD_PASSPHRASE=… python3 tools/encrypt_seed.py      # writes data/books.enc
tools/prepush_check.sh && git add data/books.enc && git commit -m "Update encrypted books" && git push
```

`encrypt_seed.py` reads the private source folder and a private config, both of which live outside this repository.

This app supports bookkeeping only. Confirm tax treatment with CRA or a professional before you file.

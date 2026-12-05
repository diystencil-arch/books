#!/usr/bin/env bash
# Pre-push privacy check. Aborts (exit 1) if the repo would publish private data.
# Usage: tools/prepush_check.sh [repo_dir] [--history]
# Forbidden terms are read from a PRIVATE file kept outside the repo:
#   $BOOKS_FORBIDDEN_TERMS (default /workspace/finance-system/books_forbidden_terms.txt)
# The check fails closed when that file is missing.
set -u
REPO="${1:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
HIST=0; for a in "$@"; do [ "$a" = "--history" ] && HIST=1; done
TERMS="${BOOKS_FORBIDDEN_TERMS:-/workspace/finance-system/books_forbidden_terms.txt}"
cd "$REPO" || exit 1
fail=0
say() { echo "PREPUSH: $*" >&2; }
if [ ! -s "$TERMS" ]; then say "forbidden-terms file not found ($TERMS) - refusing to continue"; exit 1; fi
mapfile -t PATTERNS < <(grep -v '^\s*#' "$TERMS" | sed '/^\s*$/d')

# files that would be published: tracked + untracked-not-ignored
mapfile -t FILES < <( (git ls-files; git ls-files --others --exclude-standard) | sort -u)

# 1. forbidden file types (only data/books.enc may hold data)
for f in "${FILES[@]}"; do
  case "$f" in
    data/books.enc) head -c 4 "$f" | grep -q '^BKS1' || { say "data/books.enc is not an encrypted BKS1 file"; fail=1; } ;;
    *.csv|*.json|*.jpg|*.jpeg|*.png|*.gif|*.webp|*.heic|*.pdf|*.xlsx|*.xls|*.journal|*.ledger|*.zip|*.txt|*.enc|*.db|*.sqlite)
      say "forbidden data file: $f"; fail=1 ;;
    data/*) say "unexpected file under data/: $f"; fail=1 ;;
  esac
done

# 2. forbidden terms and patterns in text files
TEXT=(); for f in "${FILES[@]}"; do [ "$f" = "data/books.enc" ] && continue; [ -f "$f" ] && TEXT+=("$f"); done
if [ ${#TEXT[@]} -gt 0 ]; then
  for p in "${PATTERNS[@]}"; do
    hits=$(grep -I -i -n -F -- "$p" "${TEXT[@]}" 2>/dev/null | cut -c1-160)
    if [ -n "$hits" ]; then say "forbidden term found: [$p]"; echo "$hits" | sed 's/^/    /' >&2; fail=1; fi
  done
  # generic patterns: mortgage ids, card-number-like digit runs, VIN-like tokens, street-address-like strings
  hits=$(grep -I -n -E 'MTG[0-9]|\b[0-9]{13,19}\b|\b[0-9]{4}[ -][0-9]{4}[ -][0-9]{4}[ -][0-9]{4}\b|\b[0-9]{2,5} [A-Z][a-z]+ (St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Cres|Crescent|Blvd|Way|Glen|Crt|Court)\b' "${TEXT[@]}" 2>/dev/null | cut -c1-160)
  if [ -n "$hits" ]; then say "private-looking pattern found:"; echo "$hits" | sed 's/^/    /' >&2; fail=1; fi
  vin=$(grep -I -n -o -E '\b[A-HJ-NPR-Z0-9]{17}\b' "${TEXT[@]}" 2>/dev/null | grep -E ':[^:]*[0-9][^:]*$' | grep -E ':[^:]*[A-Z][^:]*$')
  if [ -n "$vin" ]; then say "VIN-like token found:"; echo "$vin" | sed 's/^/    /' >&2; fail=1; fi
fi

# 3. optional: scan the whole git history (every blob ever committed)
if [ $HIST -eq 1 ]; then
  allfiles=$(git log --all --pretty=format: --name-only | sort -u | sed '/^$/d')
  bad=$(echo "$allfiles" | grep -E '\.(csv|json|jpe?g|png|pdf|xlsx?|journal|zip|txt)$' || true)
  [ -n "$bad" ] && { say "history contains data files:"; echo "$bad" >&2; fail=1; }
  for p in "${PATTERNS[@]}"; do
    if git log --all -p --no-color -- . ':!data/books.enc' 2>/dev/null | grep -i -q -F -- "$p"; then say "history contains forbidden term [$p]"; fail=1; fi
  done
fi

if [ $fail -ne 0 ]; then say "FAILED - push aborted"; exit 1; fi
echo "PREPUSH: OK - ${#FILES[@]} files checked, ${#PATTERNS[@]} private terms, no plaintext data found" >&2
exit 0

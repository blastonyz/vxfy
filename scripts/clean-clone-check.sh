#!/usr/bin/env bash
# Clean-clone check: clones the repo into a temp dir and runs the offline checks. Touches no keys.
#   bash scripts/clean-clone-check.sh [repo-url-or-path] [branch]
# Default source: the repository this script lives in (its committed HEAD, so commit first).
# Does NOT cover: Aiken build/tests and the devnet integration test (run `just test` in WSL),
# and anything that needs a provider key or preprod funds.
set -euo pipefail
SRC="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
BRANCH="${2:-main}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
step() { printf '\n== %s ==\n' "$*"; }

step "clone $SRC ($BRANCH)"
git clone --quiet --branch "$BRANCH" "$SRC" "$TMP/vxfy"
cd "$TMP/vxfy"
echo "HEAD $(git rev-parse HEAD)"

step "no secrets or local files tracked"
if git ls-files | grep -E '(^|/)\.env\.local$|(^|/)\.claude/|(^|/)HISTORY\.md$'; then echo "FAIL: forbidden file tracked"; exit 1; fi

step "plan sync check"
node scripts/sync-plan.mjs --check

step "off-chain: npm ci --ignore-scripts, tsc, tests"
( cd off-chain && npm ci --ignore-scripts && npx tsc --noEmit && npm test )

step "frontend: npm ci --ignore-scripts, tsc, tests, next build"
( cd frontend && npm ci --ignore-scripts && npx tsc --noEmit && npm test && npm run build )

step "no ^ or ~ in package.json dependencies"
if grep -nE '"[^"]+": *"[\^~]' off-chain/package.json frontend/package.json; then echo "FAIL: unpinned dependency"; exit 1; fi

printf '\nOK: clean clone passes the offline checks (HEAD %s)\n' "$(git rev-parse --short HEAD)"

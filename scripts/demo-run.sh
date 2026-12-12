#!/usr/bin/env bash
# One command, non-interactive: starts the local demo server (if none is running), runs the preprod end-to-end flow
# against it, and stops ONLY the server it started. Exit code = the flow's exit code.
#   just demo-run                       (or: bash scripts/demo-run.sh [--amounts 40,30] [--ends 1,2] [--start-in 8] [--recovery 20])
# Needs (see README): off-chain/.env.local with MNEMONIC, DEMETER_API_KEY, BLOCKFROST_URL; the funder wallet funded with preprod tADA.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/off-chain"
PORT="${DEMO_PORT:-8787}"
BASE="http://127.0.0.1:${PORT}"
ENVF=".env.local"
LOG=".demo-state/server.log"

command -v node >/dev/null || { echo "node is not installed"; exit 2; }
command -v curl >/dev/null || { echo "curl is not installed"; exit 2; }
[ -d node_modules ] || { echo "off-chain/node_modules is missing: run  npm ci --ignore-scripts  in off-chain/"; exit 2; }
# Presence checks only: values are never printed.
for k in MNEMONIC DEMETER_API_KEY BLOCKFROST_URL; do
  grep -Eq "^${k}=.+" "$ENVF" 2>/dev/null || { echo "missing ${k} in off-chain/${ENVF} (see off-chain/.env.example)"; exit 2; }
done

healthy() { curl -fsS -m 25 "${BASE}/api/demo/status" >/dev/null 2>&1; }

SERVER_PID=""
cleanup() {
  if [ -n "${SERVER_PID}" ]; then
    kill -TERM -- "-${SERVER_PID}" 2>/dev/null || kill -TERM "${SERVER_PID}" 2>/dev/null || true
    wait "${SERVER_PID}" 2>/dev/null || true
    echo "demo server stopped"
  fi
}
trap cleanup EXIT INT TERM

if healthy; then
  echo "demo server already running on ${BASE}: reusing it (it will be left running)"
else
  mkdir -p .demo-state
  echo "starting demo server (log: off-chain/${LOG})"
  DEMO_SERVER=1 DEMO_PORT="${PORT}" setsid ./node_modules/.bin/tsx src/demo-server/main.ts >"${LOG}" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 90); do
    healthy && break
    if ! kill -0 "${SERVER_PID}" 2>/dev/null; then
      echo "the demo server exited at startup:"; tail -n 20 "${LOG}"; SERVER_PID=""; exit 1
    fi
    sleep 1
  done
  healthy || { echo "the demo server did not answer in 90 s:"; tail -n 20 "${LOG}"; exit 1; }
fi

set +e
./node_modules/.bin/tsx src/demo-e2e.ts --base "${BASE}" "$@"
rc=$?
set -e
[ "${rc}" -eq 0 ] || { echo "flow failed (exit ${rc}). Last server log lines:"; tail -n 15 "${LOG}" 2>/dev/null || true; }
exit "${rc}"

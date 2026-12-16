#!/usr/bin/env bash
# End to end, on two local chains, with no hardware and no testnet.
#
# Starts two anvils (chain ids 10200 and 84532), runs the whole path through the real
# contracts, the real policy compiler and the real `cellier` CLI, and stops them again.
# Nothing here is mocked except the Dabao, which is a key in the process, and the tokens,
# which are the mock ERC20 from the contract tests.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"
work="$here/.e2e"
: "${CHIADO_PORT:=8545}"
: "${BASE_PORT:=8546}"

cleanup() {
  local code=$?
  for pid in ${ANVIL_PIDS:-}; do kill "$pid" 2>/dev/null || true; done
  exit $code
}
trap cleanup EXIT INT TERM

for port in "$CHIADO_PORT" "$BASE_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "e2e: something is already listening on $port — stop it, or set CHIADO_PORT/BASE_PORT" >&2
    exit 1
  fi
done

rm -rf "$work"
mkdir -p "$work"

echo "building contracts"
(cd "$root/contracts" && forge build >/dev/null)

echo "starting anvil on $CHIADO_PORT (chain 10200) and $BASE_PORT (chain 84532)"
anvil --port "$CHIADO_PORT" --chain-id 10200 --silent > "$work/anvil-10200.log" 2>&1 &
ANVIL_PIDS="$!"
anvil --port "$BASE_PORT" --chain-id 84532 --silent > "$work/anvil-84532.log" 2>&1 &
ANVIL_PIDS="$ANVIL_PIDS $!"

for port in "$CHIADO_PORT" "$BASE_PORT"; do
  for _ in $(seq 1 50); do
    if curl -s -X POST "http://127.0.0.1:$port" \
        -H 'content-type: application/json' \
        --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}' >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
done

echo "running the path"
CHIADO_RPC="http://127.0.0.1:$CHIADO_PORT" \
BASE_RPC="http://127.0.0.1:$BASE_PORT" \
CELLIER_HOME="$work/home" \
  npx tsx "$here/e2e.ts"

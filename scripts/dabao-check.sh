#!/usr/bin/env bash
# Sign a real policy with a real Dabao, and let a real vault verify it.
#
# This is the one check nothing else can stand in for: the software Dabao proves the
# signature format, but only the device proves the device agrees with it. It starts one
# anvil, deploys a vault whose Dabao is whatever address the board reports, has the board
# sign that vault's `SetPolicy` digest over USB, and sends it. If `setPolicy` goes
# through, the chain's own ecrecover matched the device.
#
# Nothing is flashed and nothing on a testnet is touched.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$here")"
work="$here/.dabao"
: "${PORT:=8547}"

python="${PYTHON:-$root/.venv/bin/python}"
client="${ETH_CLIENT:-$root/../dabao/ethereum-app/dabao-app-eth-burner/tools/eth_client.py}"

if [ ! -x "$python" ]; then
  echo "no python with hidapi at $python" >&2
  echo "make one:  python3 -m venv .venv && .venv/bin/pip install hidapi" >&2
  exit 2
fi
if [ ! -f "$client" ]; then
  echo "the reference client is not at $client" >&2
  echo "set ETH_CLIENT to dabao-app-eth-burner/tools/eth_client.py" >&2
  exit 2
fi

if ! "$python" - <<'PY'
import sys
try:
    import hid
except Exception:
    sys.exit(2)
found = [d for d in hid.enumerate() if d["vendor_id"] == 0x1D50]
if not found:
    print("No Dabao HID interface found (vendor 0x1d50).")
    print("If the board is plugged in and /Volumes/BAOCHIP is mounted, it is running the")
    print("updater, not the signing app: flash the eth-burner image built with")
    print("--feature usb-bao1x/generic-hid, then run this again.")
    sys.exit(1)
for d in found:
    print(f"found {d['product_string']} vid {d['vendor_id']:#06x} pid {d['product_id']:#06x}")
PY
then
  echo "dabao-check: no device to talk to — skipping" >&2
  exit 1
fi

cleanup() {
  local code=$?
  [ -n "${ANVIL_PID:-}" ] && kill "$ANVIL_PID" 2>/dev/null
  exit $code
}
trap cleanup EXIT INT TERM

rm -rf "$work"; mkdir -p "$work"
(cd "$root/contracts" && forge build >/dev/null)

anvil --port "$PORT" --chain-id 10200 --silent > "$work/anvil.log" 2>&1 &
ANVIL_PID=$!
for _ in $(seq 1 50); do
  curl -s -X POST "http://127.0.0.1:$PORT" -H 'content-type: application/json' \
    --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}' >/dev/null 2>&1 && break
  sleep 0.2
done

RPC="http://127.0.0.1:$PORT" WORK="$work" PYTHON="$python" ETH_CLIENT="$client" \
  npx tsx "$here/dabao-check.ts"

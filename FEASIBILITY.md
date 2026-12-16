# Cellier V1 — feasibility

Written **before any code**, from a read-only check of this machine, `../dabao` and the
upstream repos. Every claim here is something a command printed; anything unverified is
marked as such. It is kept as the record of what was known at the start — for what was
actually built, and for the estimates against the outcome, see [README.md](README.md).

## Environment, as found

| Thing | State |
|---|---|
| node / npm | v22.15.1 / 10.9.2 |
| foundry | forge + anvil 1.2.3-stable |
| rust | 1.100.1 stable. `rustup target list` shows no Xous target — but it turned out to be installed anyway, and the device build worked without `install-toolkit`. The listing is not the thing to go by here. |
| `gh` CLI | not installed — the GitHub id came from the public API instead |
| git | repo initialised here, remote `origin` set, **nothing pushed** |
| python | 3.x; no `hidapi`, no `cbor2` anywhere. A venv at `.venv/` (git-ignored) now has `hidapi` |
| `../dabao/ethereum-app` | branch `devcon8-workshop`, head `9a9795e` |
| `../dabao/xous-core` | branch `devcon8-workshop`; `services/usb-bao1x` does declare the `generic-hid` feature |
| Dabao | plugged in, **but see below** |

### The Dabao is in update mode, not signing mode

`system_profiler` finds `Baochip-1x`, VID `0x1d50`, **PID `0x6196`**, exposing a
134 MB `USB update vdisk` mounted at `/Volumes/BAOCHIP`. A full HID enumeration
(12 devices) returns **no interface at all from VID 0x1d50**.

So the board is running the updater, not an `eth-burner` image built with
`--feature usb-bao1x/generic-hid`. Two consequences:

- The host client cannot reach it. `tools/eth_client.py --hid` opens VID `0x1d50` /
  PID **`0x6197`**, which is not present.
- The prompt's PID (`0x6197`) matches the upstream client, not the device as plugged
  in today. The UI will match on both, and will say which one it found.

Flashing the signing image would fix it, and the prompt says not to flash. So **every
test in this build runs against the software Dabao**, and the real-device check ships as
a script plus instructions, run by the owner after flashing.

## Build-prompt points that are wrong or risky

1. **The Dabao protocol is not BTChip/Ledger APDUs.** The prompt says "btchip
   ethereum-app style APDUs over HID". `protocol.cddl` on the flashed branch defines
   something else entirely: `length (u32 BE) || type (1 byte) || CBOR`, cut into 64-byte
   HID reports. Type `0x01` carries an ERC-4527 `eth-sign-request` (EIP-712 is data type
   2); type `0x02` carries `get-address` / `get-version` with integer-keyed CBOR maps
   (`command: 1`, `path: 2`, …). `local/src/dabao.ts` follows the CDDL, not the prompt.
2. **The burner signs without a press, by design.** "No PIN, no recovery phrase and no
   review … anyone who can reach the USB port can sign anything." A press is exactly what
   the `firmware/` patch adds, so until that patch is flashed, physical presence is the
   only protection on the signing step, and the README will say so rather than implying
   a confirmation that does not exist.
3. **"Same address on every chain" needs identical CREATE2 inputs.** CREATE2 gives the
   same address only when the factory address, the salt and the *init code hash* all
   match. The deploy script creates the factory with a salt, so forge routes it through
   the canonical CREATE2 deployer (`0x4e59b4...4956C`) and the deployer's nonce stops
   mattering — at the cost of requiring that contract to exist on the chain. The vault's
   constructor arguments must still be byte-identical across chains. Anything chain-specific
   (an RPC, a token address) therefore belongs in the policy, which is set after
   deployment, not in the constructor. If the owner's nonce differs between chains, the
   addresses will differ and no contract change can rescue it.
4. **`day = block.timestamp / 1 days` is a UTC-midnight reset, not a rolling window.**
   It is cheap and it is what the prompt asks for, but a cap of X/day permits 2X across
   a few minutes spanning midnight. Stated in the README, not hidden.
5. **Real Swarm addresses on Chiado could not be verified from this machine.** They are
   config params, per the prompt's own rule, and the vault checks batch ownership on
   whatever PostageStamp address the policy names.
6. **Vendored contract dependencies.** `contracts/lib/` is git-ignored, so a clone needs
   `forge install`; the README will say which commit of each dependency the tests ran
   against.

## What I can build fully

| Part | Estimate |
|---|---|
| `contracts/` — factory, vault, policy encoding, EIP-712 `setPolicy` / `setHotKey` / `unfreeze`, freeze, Dabao replacement timelock, owner withdraw, Swarm top-up hook | 3–4 h |
| Foundry tests — caps, allowlists, per-address limits, replay across chain + vault, nonce, deadline, freeze, rotation, timelock, Swarm hook against a mock postage, fuzzed caps | 2 h |
| `recipes/` — schema, `swarm-gateway`, `ai-agent`, five community templates, no addresses | 45 m |
| `server/` — `cellier` CLI (`init`, `connect`, `status`, `exec`, `swarm-topup`, `rotate`) and the loopback-only HTTP API | 2–3 h |
| `local/` — Vite + TS + viem UI, both flows, recipe browser, plain-English summary, MetaMask, software Dabao behind a DEV toggle | 3–4 h |
| `scripts/e2e.sh` — two anvils (10200, 84532), deploy, sign, connect, allowed call passes, over-cap / non-allowlisted / frozen all revert, rotation and replacement | 1–2 h |
| `local/src/dabao.ts` — the CDDL framing, with unit tests over fixed byte vectors | 1 h |

## What I can build only partly

- **WebHID against a real Dabao.** The transport is written to the CDDL and unit-tested
  on vectors, but it cannot be exercised end-to-end while the board exposes no HID
  interface. Treated as untested-on-hardware until the owner flashes and runs it.
- **Playwright smoke test.** It will drive the UI against anvil with the software Dabao.
  The WebHID path cannot be driven by Playwright (no device, and Chrome gates
  `navigator.hid` behind a user gesture and a permission prompt).
- **Firmware press patch.** The patch itself is small and I will write it. Building it
  needs the Xous toolchain, which is not installed; the prompt caps this at 45 minutes,
  so if `install-toolkit` plus a first build does not fit, the patch and build notes
  ship without a UF2.

## What I will not do

- Flash the device, or run `lockdown`, `paranoid enable`, `require-pq`, `self_destruct`,
  or touch developer-mode settings.
- Deploy to Chiado or Base Sepolia. No funded key is in `.env`, so `script/Deploy.s.sol`
  ships with steps instead.
- Push. Commits are left local, as instructed.
- Read, list or copy anything in `~/.ssh`, or commit `.env`, `*.key`, `~/.cellier/`, or
  anything out of `../dabao/python-key-output.md`.

## Blockers, in order of how much they cost

1. **No HID interface on the Dabao** → no real-device signature in this build. Needs a
   flash by the owner. Everything else routes around it.
2. **No Xous target** → the firmware build may not fit the time cap.
3. **Unverified Chiado Swarm addresses** → config params, not constants.
4. **Nothing is deployed** → the demo is anvil, and the README will not claim otherwise.

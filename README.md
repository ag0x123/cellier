# Cellier

A server gets a key that can only spend inside rules written on chain. The rules are one
JSON file, signed with one press on a [Dabao](https://github.com/baochip) and deployed by
the owner's own wallet. Lose the server, and the attacker inherits the rules — not the
funds.

**Testnets only. Unaudited. Nothing here is deployed.**

```
owner's EOA ──freeze, withdraw, send──┐
                                      ▼
Dabao (signs, never sends) ──────▶ CellierVault ◀── hot key: execute() only,
                                      ▲              inside the policy, inside
                                      │              today's budget
policy: allowed calls, caps, recipients
```

Three roles that are deliberately unequal. The owner can stop the server instantly and
move funds to one allowlisted address. The Dabao decides what the rules say but can never
send a transaction. The hot key — the one on a box that faces the internet — can only call
`execute`, and only in ways the policy already named.

## What works today

Every line here is covered by a test that runs on this machine.

| | |
|---|---|
| **62 Foundry tests** | `npm run test:contracts` — caps, allowlists, per-address limits, replay across chain and vault, nonce, deadline, freeze, rotation, the Dabao timelock, the Swarm hook, reentrancy, and the signature-malleability check. The caps are fuzzed at 512 runs. |
| **60 Node tests** | `npm test` — the policy compiler, the setup-code codec, the plain-English summary, and the Dabao wire format against byte vectors taken from the firmware repo's own client. |
| **25 end-to-end checks** | `npm run e2e` — two anvils, the real contracts, the real CLI. Deploy, sign, connect, spend inside the cap; over-cap, over-ceiling, unnamed address, unallowlisted recipient and frozen all refused; hot-key rotation and Dabao replacement both work. |
| **4 browser tests** | `npm run test:ui` — the real UI in Chromium against a live chain, from picking a recipe to the setup code the server is handed. |

Two facts those tests pin that are easy to get wrong:

- **One policy hash, two languages.** `contracts/test/PolicyHash.t.sol` and
  `shared/test/policy.test.ts` assert the same constant for the same policy. If the
  encodings ever drift, every signature the UI makes is rejected on chain with nothing in
  the revert to explain why.
- **One wire format, two implementations.** `local/test/dabao.test.ts` checks the framed
  `get-address` request byte for byte against what `tools/eth_client.py` in the firmware
  repo puts on the wire. The protocol is **not** BTChip/Ledger APDUs, whatever a
  specification elsewhere says: it is `length (u32 BE) || type || CBOR`, with ERC-4527
  sign requests on type `0x01`.

## Quickstart

```sh
npm install
npm test                 # 60 node tests
npm run test:contracts   # 62 foundry tests
npm run e2e              # the whole path on two local anvils
npm run ui               # the local UI on http://127.0.0.1:4848
```

On the server:

```sh
./server/cellier init                    # makes the hot key, prints only its address
./server/cellier connect <setup code>    # checks the code against the chain, then adopts it
./server/cellier status                  # what is left to spend today
./server/cellier exec --chain 10200 --to 0x… --data 0x…
./server/cellier swarm-topup 0x<batchId> 50
./server/cellier serve                   # loopback API for apps on this box
```

The private key is written to `~/.cellier/key` at mode 0600 and is never printed, logged
or sent. `cellier` refuses to load a key file that anyone else can read, and refuses to
overwrite one that already exists.

## Deploying it yourself

Nothing in this repository has been deployed, and there is no funded key in it.

1. **Get testnet funds.** Gnosis Chiado: <https://faucet.chiadochain.net>. Base Sepolia:
   any Sepolia faucet plus the Base bridge, or a Base Sepolia faucet directly.
2. **Deploy the factory and your vault, once per chain, with the same arguments.**

   ```sh
   cd contracts
   export OWNER_PRIVATE_KEY=0x…      # your EOA; never commit this
   export DABAO_ADDRESS=0x…          # from the UI, or `eth_client.py --hid get-address`
   export HOT_KEY_ADDRESS=0x…        # from `cellier init`
   forge script script/Deploy.s.sol:Deploy --rpc-url https://rpc.chiadochain.net --broadcast
   forge script script/Deploy.s.sol:Deploy --rpc-url https://sepolia.base.org   --broadcast
   ```

   The factory is created through the canonical CREATE2 deployer, so it lands at the same
   address on both chains regardless of your nonce — and so does the vault, as long as
   `(owner, dabao, hotKey, replaceDelay, salt)` match. The script prints the predicted
   address before it spends anything; compare the two runs.
3. **Plug the Dabao in** and open the UI (`npm run ui`, Chrome or Edge — WebHID). Put the
   factory address into the Chains tab.
4. **Pick a recipe, fill in the addresses, read the summary, sign.** The summary is built
   from the policy itself, not from the form, so what you read is what the device signs.
5. **Set the policy**, then copy the setup code to the server and run `cellier connect`.

Until a policy is set the vault refuses every call, including the owner's withdrawals:
there is no allowlisted recipient yet.

## Recipes

A recipe is rules with the addresses left out, so it is safe to share and pointless to
tamper with. `recipes/schema.json` is the shape; the UI fills in the blanks and compiles
the result into the struct the vault takes.

- `swarm-gateway` — keeps its own postage batches topped up, takes USDC, can move money
  nowhere else.
- `ai-agent` — pays allowlisted x402 sellers, bounded per call and per day.
- `community/` — `webshop`, `payroll`, `trading-bot`, `node-operator`, `pinesign-escrow`.
  Unverified, badged as such in the UI, and an imported recipe is forced to `community`
  whatever it claims about itself.

## Known limits

- **Unaudited, and on testnets.** Chiado and Base Sepolia. Nothing here has handled real
  money and nothing should until it has been looked at by someone else.
- **The V1 Dabao has no screen.** It cannot show you what it is signing, so the host does
  — which means a compromised host can show you one thing and send another. The device's
  own refusal to sign for a key that is not its own is the only check it can make by
  itself.
- **Stock firmware signs without a press.** The burner's README says it plainly: anyone
  who can reach the USB port can sign anything. `firmware/press-gate.patch` fixes that, and
  the device images are **built** and waiting in `firmware/out/` — but **nothing has been
  flashed**, so no board has yet run the gate.
- **No hardware signature has been made.** The board on this machine is in its updater
  (vendor `0x1d50`, product `0x6196`, no HID interface at all), so every test ran against
  the software Dabao. `scripts/dabao-check.sh` is the check for a real one: it deploys a
  vault whose Dabao is whatever address the board reports, has the board sign that vault's
  `SetPolicy` digest, and sends it. If `setPolicy` goes through, the chain's own ecrecover
  matched the device.
- **Daily caps reset at UTC midnight, not on a rolling 24 hours.** A cap of X per day
  therefore allows 2X across a few minutes spanning midnight.
- **A router call is a budget, not a guarantee.** `community/trading-bot` can bound what a
  router is allowed to take; it cannot bound what the router then does with it. The vault
  charges approvals against the daily cap for exactly this reason, so an unlimited
  approval is impossible, but that is the limit of what a `(target, selector)` allowlist
  can say.
- **No Swarm addresses are hardcoded.** The PostageStamp and xBZZ addresses could not be
  verified from official sources on this machine, so they are policy parameters. The vault
  reads batch ownership off whatever contract the policy names.
- **The loopback API has no authentication.** It binds to `127.0.0.1` and nothing else;
  anything that can reach it is already running on the box. If it ever needs to be
  reachable from elsewhere, that needs a real answer rather than a flag.

## Roadmap

- **V2 Dabao, with a screen.** Then the policy summary can be shown on the device and the
  host stops being trusted to describe what it is asking for.
- **MCP setup**, so an agent can walk an operator through a vault rather than a form.
- **More community recipes**, and a way to publish them that does not involve pasting JSON.
- **A real audit**, before anything but test funds.

## Layout

| Path | What |
|---|---|
| `contracts/` | `CellierVault`, `CellierFactory`, the policy struct, and their tests |
| `shared/` | the policy compiler, EIP-712 messages, setup codes, the plain-English summary |
| `server/` | the `cellier` CLI and the loopback API |
| `local/` | the browser UI, the Dabao transport, the CBOR codec |
| `recipes/` | rule templates with no addresses in them |
| `firmware/` | the PROG-button patch for the burner, and how to build it |
| `scripts/` | the end-to-end run and the real-device check |

## Status

**Done** — contracts and their tests; the recipe schema and seven recipes; the policy
compiler pinned to the Solidity encoding; the server CLI and its loopback API; the browser
UI, both flows; the Dabao transport, pinned byte for byte to the reference client; the
software Dabao; the end-to-end run on two chains; the browser smoke test; the deploy
script.

**Partial** — the firmware press gate: written, applied, and built for the device
(`firmware/out/{loader,xous,apps}.uf2`), but nothing flashed, so it has never run. WebHID:
implemented and unit-tested on fixed vectors, never exercised against a board.

**Not done** — any deployment; any transaction with real funds; any signature from real
hardware; an audit.

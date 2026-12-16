# Cellier

Hardware-protected vault for servers. Easy setup from localhost; one Dabao press signs all
addresses, rules and limits on every chain.

**Status: V1 beta · testnets · unaudited.**

## What's here

| Folder | What | State |
|---|---|---|
| `contracts/` | Factory, vault, policy (one signature over all chains) | 67 Foundry tests green |
| `local/` | Setup tool on localhost:4848: wallet creates + funds vault, rules, Dabao signs | 7 browser tests green, driving the whole flow against a local chain |
| `shared/` | Policy compiler, the signing tree, setup codes, the factory's bytecode | 45 tests; the policy hash and the tree root are pinned to identical constants in Solidity and TypeScript |
| `server/` | `cellier` CLI: hot key, connect, exec | 16 tests + 27 end-to-end checks on two local chains |
| `recipes/` | Swarm gateway, AI agent, community templates | — |
| `firmware/out-stock/` | Stock Dabao signer | Works on device. Signs without a press. |
| `firmware/out-jumper/` | Press-to-sign: jumper from pad **PD0** to GND | Built, not yet tested on device |

## Try it (stock Dabao)

```sh
git clone https://github.com/ag0x123/cellier && cd cellier
npm i && npm run local        # → http://localhost:4848
```

Connect your wallet, plug in the Dabao, then follow the eight steps — one card at a time,
one button each: connect → vault → fund → rules → review → sign → send → server. The tool
deploys the vault from your wallet, funds it, compiles the rules, shows them in five plain
lines, takes **one** Dabao signature covering every chain you picked, sends it to each
vault, and hands you the setup code.

Server: `cd server && ./cellier init`, then `./cellier connect <setup-code>`.

### On a real testnet, with your wallet and your Dabao

Nothing is deployed yet, so the first run deploys the factory too — **from the browser, no
foundry needed**. If a chain you pick has no factory, the Vault step says so and its one
button deploys it, through the standard CREATE2 deployer at
`0x4e59b44847b379578588920cA78FbF26c0B4956C`, with the same salt and the same init code
`forge script` uses. That is what puts the factory, and therefore the vault, on the same
address on every chain — which is what lets one signature cover them all.

1. `cd server && ./cellier init` — copy the address it prints.
2. `npm run local`, open http://localhost:4848 in **Chrome or Edge** (the Dabao talks over
   WebHID, which Firefox and Safari do not have).
3. Connect the wallet, connect the Dabao, tick the chains, and walk the eight steps. Have
   ~0.01 testnet ETH per chain for gas, plus whatever the vault should hold — the tool's
   default is 0.003.

The `forge script` route still works and lands on the same addresses:

```sh
cd contracts
export OWNER_PRIVATE_KEY=0x…     # your EOA. Never commit this.
export DABAO_ADDRESS=0x…         # printed by the tool, or: eth_client.py --hid get-address
export HOT_KEY_ADDRESS=0x…       # printed by ./cellier init
forge script script/Deploy.s.sol:Deploy --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
```

After any change to the contracts, run `node scripts/sync-bytecode.mjs` so the copy the
browser deploys matches the one forge compiles. A test fails if you forget.

## Press-to-sign firmware

Flash `firmware/out-jumper/` (hold PROG while plugging in, drag the three `.uf2` files onto
`BAOCHIP`, eject properly). Wire a button or a jumper between the pad marked **`PD0`** and
any **`GND`** pad; bridging the two is the press.

PROG can't be the button: it *is* the USB SE0 line, so holding it disconnects the board —
measured, not guessed. Check `PD0` against your board's silkscreen before soldering, and
see [`firmware/README.md`](firmware/README.md) to rebuild on another pad.

## Not yet

Testnet deploy links, device test of the jumper build, Dabao with a screen (V2), MCP setup.

## License

MIT OR Apache-2.0, at your option. © 2026 ag0x123.
See [`LICENSE-MIT`](LICENSE-MIT) and [`LICENSE-APACHE`](LICENSE-APACHE).

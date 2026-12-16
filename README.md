# Cellier

Hardware-protected vault for servers. Easy setup from localhost; one Dabao press signs all
addresses, rules and limits on every chain.

**Status: V1 beta · testnets · unaudited.**

## What's here

| Folder | What | State |
|---|---|---|
| `contracts/` | Factory, vault, policy (one signature over all chains) | 67 Foundry tests green |
| `local/` | Setup tool on localhost:4848: wallet creates + funds vault, rules, Dabao signs | 5 browser tests green, driving the whole flow against a local chain |
| `shared/` | Policy compiler, the signing tree, setup codes | 38 tests; the policy hash and the tree root are pinned to identical constants in Solidity and TypeScript |
| `server/` | `cellier` CLI: hot key, connect, exec | 32 tests + 27 end-to-end checks on two local chains |
| `recipes/` | Swarm gateway, AI agent, community templates | — |
| `firmware/out-stock/` | Stock Dabao signer | Works on device. Signs without a press. |
| `firmware/out-jumper/` | Press-to-sign: jumper from pad **PD0** to GND | Built, not yet tested on device |

## Try it (stock Dabao)

```sh
git clone https://github.com/ag0x123/cellier && cd cellier
npm i && npm run local        # → http://localhost:4848
```

Connect your wallet, plug in the Dabao, then follow the eight steps: connect → vault →
fund → rules → review → sign → send → server. The tool deploys the vault from your wallet,
funds it, compiles the rules, shows them in plain English, takes **one** Dabao signature
covering every chain you picked, sends it to each vault, and hands you the setup code.

Server: `cd server && ./cellier init`, then `./cellier connect <setup-code>`.

### On a real testnet, with your wallet and your Dabao

The factory is not deployed anywhere yet, so the first run deploys it:

```sh
cd contracts
export OWNER_PRIVATE_KEY=0x…     # your EOA. Never commit this.
export DABAO_ADDRESS=0x…         # printed by the tool, or: eth_client.py --hid get-address
export HOT_KEY_ADDRESS=0x…       # printed by ./cellier init
forge script script/Deploy.s.sol:Deploy --rpc-url https://ethereum-sepolia-rpc.publicnode.com --broadcast
```

Then `npm run local`, open the **Chains** tab, paste that factory address against Sepolia,
and run the eight steps. Fund with ~0.01 ETH of Sepolia for gas plus whatever the vault
should hold; the tool's default is 0.003 per chain. Repeating the same `forge script` on
Base Sepolia and Arbitrum Sepolia with identical arguments puts the factory — and therefore
the vault — at the same address on all three, which is what lets one signature cover them.

Chrome or Edge only: the Dabao talks over WebHID, which Firefox and Safari do not have.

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

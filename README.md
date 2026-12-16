# Cellier (beta)

**Server wallets, locked by hardware.** Proof of concept on the 
[Dabao](https://github.com/baochip/dabao) (Baochip-1x, Xous).

A server gets a budget, not the keys. The operator sets up a vault from localhost; 
**one Dabao press signs every rule, address and limit on every chain**. The server's 
hot key can only spend within those rules.

- **One click for complex setups.** Recipes, multi-chain policies and address lists, 
approved in one Dabao press: one EIP-712 signature over a root of all chain policies; 
each vault verifies its entry. Same vault address on every chain (CREATE2).
- **Owned by the operator's wallet.** Create, fund and freeze from the EOA; rule or key 
changes need the Dabao.
- **Replaceable, verifiable device.** A new Dabao, its key generated on auditable 
silicon, takes over after a timelock.
- **Simple setup.** Eight steps in a local tool; the factory deploys from the browser.

## Try it

```sh
git clone https://github.com/ag0x123/cellier && cd cellier
npm i && npm run local        # → http://localhost:4848 (Chrome or Edge, WebHID)
```

Wallet → Dabao → chains → **vault → fund → rules → review → sign → send** → 
setup code.
Server: `cd server && ./cellier init`, then `./cellier connect <setup-code>`.
No board: **Use software Dabao (DEV)**.

## Inside

| | |
|---|---|
| `contracts/` | Factory, vault, multi-chain policy · 67 Foundry tests, caps fuzzed |
| `shared/` | Policy compiler, signing tree, setup codes · hashes pinned across 
Solidity and TypeScript |
| `local/` | Setup tool · browser-tested end to end on a live chain |
| `server/` | `cellier` CLI: init, connect, status, exec, rotate, swarm-topup, serve · 
27 end-to-end checks |
| `recipes/` | Swarm gateway, AI agent, community templates |
| `firmware/` | Stock signer; press-to-sign build (button on `PD0` → GND) |

Stock firmware signs every request; the press-to-sign build adds physical confirmation. 
PROG shares the USB SE0 line, so it can't be the button. See 
[`firmware/README.md`](firmware/README.md); forge deploys in 
[`contracts/README.md`](contracts/README.md).

## Next

Dabao with a screen · MCP setup for agents · more community recipes.

Testnets only, unaudited. License: MIT OR Apache-2.0. © 2026 ag0x123.

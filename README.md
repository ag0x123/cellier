Cellier

Hardware-protected vault for servers. Easy setup from localhost; one Dabao press signs 
all addresses, rules and limits on every chain.

Status: V1 beta · testnets · unaudited.

What's here
Folder	What	State
contracts/	Factory, vault, policy (one signature over all chains)	62 Foundry 
tests green
local/	Setup tool on localhost:4848: wallet creates + funds vault, rules, Dabao signs	
Browser-tested on local chains
server/	cellier CLI: hot key, connect, exec	25 end-to-end checks
recipes/	Swarm gateway, AI agent, community templates	—
firmware/out-stock/	Stock Dabao signer	Works on device. Signs without a press.
firmware/out-jumper/	Press-to-sign: button/jumper on a free GPIO to GND	Built, 
not yet tested on device
Try it (stock Dabao)
git clone https://github.com/ag0x123/cellier && cd cellier
npm i && npm run local        # → http://localhost:4848

Connect your wallet, plug in Dabao, New vault → fund → rules → sign with Dabao.

Server: cd server && ./cellier init, then ./cellier connect <setup-code>.

Press-to-sign firmware

Flash firmware/out-jumper/ (hold PROG while plugging in, drag the three .uf2 files onto 
BAOCHIP, eject). Wire a button between the pad in firmware/README.md and GND. PROG 
can't be the button: it shares the USB line and disconnects the board when pressed.

Not yet

Testnet deploy links, device test of the jumper build, Dabao with a screen (V2), MCP 
setup.

import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const PORT = Number(process.env.UI_ANVIL_PORT ?? 8547)
export const RPC = `http://127.0.0.1:${PORT}`
export const STATE = fileURLToPath(new URL('./.state.json', import.meta.url))

export type State = { pid: number; factory: `0x${string}`; token: `0x${string}`; postage: `0x${string}` }

export const readState = (): State => JSON.parse(readFileSync(STATE, 'utf8')) as State
export const writeState = (s: State) => writeFileSync(STATE, JSON.stringify(s))
export const clearState = () => {
  if (existsSync(STATE)) rmSync(STATE)
}

export async function startAnvil(): Promise<number> {
  const proc = spawn('anvil', ['--port', String(PORT), '--chain-id', '11155111', '--silent'], {
    stdio: 'ignore',
    detached: true,
  })
  proc.unref()
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId' }),
      })
      if (res.ok) return proc.pid!
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`anvil did not come up on ${PORT}`)
}

import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { getAddress, isAddress, isHex, formatUnits } from 'viem'
import { VAULT_ABI, ZERO_ADDRESS } from '@cellier/shared'
import { loadSetup, chainEntry } from './state.js'
import { readerFor, senderFor } from './clients.js'
import { loadAccount, addressOf } from './keystore.js'

/**
 * The API the apps on this box talk to.
 *
 * It binds to loopback and nothing else. There is no authentication because there is no
 * network path to it: anything that can reach it is already running as something on this
 * machine, and at that point a token in a config file would be theatre. If this ever
 * needs to be reachable from elsewhere, it needs a real answer, not a flag.
 */
export function startApi(port = 4849): Server {
  const server = createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      const text = JSON.stringify(body)
      res.writeHead(status, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(text),
        // It is a local API, not a web page; nothing should be embedding it.
        'x-content-type-options': 'nosniff',
      })
      res.end(text)
    }

    const url = new URL(req.url ?? '/', 'http://localhost')

    void (async () => {
      try {
        if (req.method === 'GET' && url.pathname === '/status') {
          return reply(200, await statusJson(url.searchParams.get('chain')))
        }
        if (req.method === 'POST' && url.pathname === '/exec') {
          const body = await readJson(req)
          return reply(200, await execJson(body))
        }
        reply(404, { error: 'not found' })
      } catch (e) {
        // The message is the useful part: it is usually the vault saying which rule was
        // broken. The stack is not, and could carry paths.
        reply(400, { error: e instanceof Error ? e.message : String(e) })
      }
    })()
  })

  server.listen(port, '127.0.0.1')
  return server
}

async function readJson(req: import('node:http').IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 64 * 1024) throw new Error('request too large')
    chunks.push(chunk as Buffer)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}

async function statusJson(chainFilter: string | null) {
  const code = loadSetup()
  const me = addressOf()
  const chains = []

  for (const entry of code.chains) {
    if (chainFilter && entry.chainId !== Number(chainFilter)) continue
    const reader = readerFor(code, entry.chainId)
    const vault = { address: entry.vault, abi: VAULT_ABI } as const

    const [frozen, epoch, policyHash] = await Promise.all([
      reader.readContract({ ...vault, functionName: 'frozen' }),
      reader.readContract({ ...vault, functionName: 'epoch' }),
      reader.readContract({ ...vault, functionName: 'currentPolicyHash' }),
    ])

    const budgets = []
    for (const a of [{ address: ZERO_ADDRESS, symbol: 'native', decimals: 18 }, ...(entry.assets ?? [])]) {
      const [tokenLeft, , capped] = await reader.readContract({
        ...vault,
        functionName: 'remaining',
        args: [a.address, me],
      })
      budgets.push({
        token: a.address,
        symbol: a.symbol,
        capped,
        remaining: tokenLeft.toString(),
        remainingFormatted: capped ? formatUnits(tokenLeft, a.decimals) : null,
      })
    }

    chains.push({
      chainId: entry.chainId,
      vault: entry.vault,
      frozen,
      epoch: epoch.toString(),
      policyHash,
      policyMatchesSetup: policyHash.toLowerCase() === entry.policyHash.toLowerCase(),
      budgets,
    })
  }

  return { hotKey: me, chains }
}

async function execJson(body: Record<string, unknown>) {
  const chainId = Number(body.chainId)
  if (!Number.isInteger(chainId)) throw new Error('chainId is required')
  const to = String(body.to ?? '')
  if (!isAddress(to, { strict: false })) throw new Error('to must be an address')
  const data = String(body.data ?? '0x')
  if (!isHex(data)) throw new Error('data must be hex')
  const value = BigInt(String(body.value ?? '0'))

  const code = loadSetup()
  const entry = chainEntry(code, chainId)
  const account = loadAccount()
  const reader = readerFor(code, chainId)

  const { request } = await reader.simulateContract({
    account,
    address: entry.vault,
    abi: VAULT_ABI,
    functionName: 'execute',
    args: [getAddress(to), value, data],
  })

  if (body.dryRun === true) return { dryRun: true, ok: true }

  const hash = await senderFor(code, chainId, account).writeContract(request)
  const receipt = await reader.waitForTransactionReceipt({ hash })
  return { hash, status: receipt.status }
}

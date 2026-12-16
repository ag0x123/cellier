import { encodeFunctionData, formatUnits, getAddress, isAddress, parseUnits, isHex } from 'viem'
import type { Hex } from 'viem'
import { VAULT_ABI, ERC20_ABI, POSTAGE_ABI, decodeSetupCode, ZERO_ADDRESS } from '@cellier/shared'
import type { SetupCode } from '@cellier/shared'
import { createKey, loadAccount, addressOf, stageNextKey, promoteNextKey } from './keystore.js'
import { keyPath } from './home.js'
import { saveSetup, loadSetup, chainEntry } from './state.js'
import { readerFor, senderFor } from './clients.js'

export class CommandError extends Error {}

/** `cellier init` — make the hot key. Prints the address and nothing else, ever. */
export async function init(): Promise<string[]> {
  const address = createKey()
  return [
    address,
    '',
    'That is the hot key. Put it into the local UI when it asks for the server address.',
    `The private key stays in ${keyPath()}, mode 0600, and is never printed or sent.`,
  ]
}

/** `cellier connect <code>` — adopt a setup, after checking it against the chain. */
export async function connect(codeString: string): Promise<string[]> {
  if (!codeString) throw new CommandError('usage: cellier connect <code>')
  const code = decodeSetupCode(codeString)
  const me = addressOf()
  const out: string[] = []

  for (const entry of code.chains) {
    const reader = readerFor(code, entry.chainId)
    const vault = { address: entry.vault, abi: VAULT_ABI } as const

    const bytecode = await reader.getCode({ address: entry.vault })
    if (!bytecode || bytecode === '0x') {
      throw new CommandError(`no contract at ${entry.vault} on chain ${entry.chainId}`)
    }

    const [hotKey, onChainHash, frozen] = await Promise.all([
      reader.readContract({ ...vault, functionName: 'hotKey' }),
      reader.readContract({ ...vault, functionName: 'currentPolicyHash' }),
      reader.readContract({ ...vault, functionName: 'frozen' }),
    ])

    // The code is public and unsigned, so none of it is believed: each claim is checked
    // against the vault before the server acts as if it were connected.
    if (getAddress(hotKey) !== me) {
      throw new CommandError(
        `chain ${entry.chainId}: the vault's hot key is ${hotKey}, not this server's ${me}`,
      )
    }
    if (onChainHash.toLowerCase() !== entry.policyHash.toLowerCase()) {
      throw new CommandError(
        `chain ${entry.chainId}: the vault is running policy ${onChainHash}, but the code says ${entry.policyHash}`,
      )
    }

    out.push(
      `chain ${entry.chainId}: vault ${entry.vault} — policy matches${frozen ? ', FROZEN' : ''}`,
    )
  }

  saveSetup(code)
  out.push('', 'Connected. `cellier status` shows what is left to spend today.')
  return out
}

/** `cellier status` — what the server may still do today. */
export async function status(args: Args): Promise<string[]> {
  const code = loadSetup()
  const me = addressOf()
  const only = args.number('chain')
  const out: string[] = [`hot key ${me}`]

  for (const entry of code.chains) {
    if (only !== undefined && entry.chainId !== only) continue
    const reader = readerFor(code, entry.chainId)
    const vault = { address: entry.vault, abi: VAULT_ABI } as const

    const [frozen, epoch, onChainHash, hotKey] = await Promise.all([
      reader.readContract({ ...vault, functionName: 'frozen' }),
      reader.readContract({ ...vault, functionName: 'epoch' }),
      reader.readContract({ ...vault, functionName: 'currentPolicyHash' }),
      reader.readContract({ ...vault, functionName: 'hotKey' }),
    ])

    out.push('', `chain ${entry.chainId} — vault ${entry.vault}`)
    out.push(`  frozen         ${frozen ? 'YES — nothing can be spent' : 'no'}`)
    out.push(`  policy         epoch ${epoch}${
      onChainHash.toLowerCase() === entry.policyHash.toLowerCase()
        ? ''
        : ' — CHANGED since this server connected, re-run `cellier connect`'
    }`)
    if (getAddress(hotKey) !== me) {
      out.push(`  hot key        ${hotKey} — this server has been rotated out`)
    }

    const assets = [
      { address: ZERO_ADDRESS, symbol: 'native', decimals: 18 },
      ...(entry.assets ?? []),
    ]
    for (const a of assets) {
      const [tokenLeft, , capped] = await reader.readContract({
        ...vault,
        functionName: 'remaining',
        args: [a.address, me],
      })
      out.push(
        `  ${a.symbol.padEnd(14)} ${
          capped ? `${formatUnits(tokenLeft, a.decimals)} left today` : 'no cap set — cannot be spent'
        }`,
      )
    }
  }
  return out
}

/** `cellier exec` — make one policy-allowed call. */
export async function exec(args: Args): Promise<string[]> {
  const code = loadSetup()
  const chainId = args.requireNumber('chain')
  const to = args.requireAddress('to')
  const data = (args.string('data') ?? '0x') as Hex
  if (!isHex(data)) throw new CommandError('--data must be hex')
  const value = args.string('value') ? BigInt(args.string('value')!) : 0n

  return send(code, chainId, to, value, data, args.flag('dry-run'))
}

/** `cellier swarm-topup <batchId> <amount>` — keep our own postage alive. */
export async function swarmTopup(args: Args): Promise<string[]> {
  const code = loadSetup()
  const [batchId, amountText] = args.positional
  if (!batchId || !amountText) {
    throw new CommandError('usage: cellier swarm-topup <batchId> <amount> [--chain N]')
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(batchId)) throw new CommandError('batch id must be 32 bytes of hex')

  const chainId = args.number('chain') ?? code.chains[0]!.chainId
  const entry = chainEntry(code, chainId)
  const reader = readerFor(code, chainId)
  const vault = { address: entry.vault, abi: VAULT_ABI } as const

  const epoch = await reader.readContract({ ...vault, functionName: 'epoch' })
  const [stamp, token] = await Promise.all([
    reader.readContract({ ...vault, functionName: 'postageStamp', args: [epoch] }),
    reader.readContract({ ...vault, functionName: 'postageToken', args: [epoch] }),
  ])
  if (stamp === ZERO_ADDRESS) {
    throw new CommandError(`chain ${chainId}: this policy has no Swarm hook — nothing to top up`)
  }

  const decimals =
    entry.assets?.find((a) => getAddress(a.address) === getAddress(token))?.decimals ??
    (await reader.readContract({ address: token, abi: ERC20_ABI, functionName: 'decimals' }))
  const amount = parseUnits(amountText, Number(decimals))

  const out: string[] = []

  // PostageStamp pulls the token, so the vault has to have approved it. Topping up the
  // approval only when it is short keeps the day's budget for the top-ups themselves.
  const allowance = await reader.readContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [entry.vault, stamp],
  })
  if (allowance < amount) {
    out.push(...(await send(
      code,
      chainId,
      token,
      0n,
      encodeFunctionData({ abi: ERC20_ABI, functionName: 'approve', args: [stamp, amount] }),
      args.flag('dry-run'),
    )))
  }

  out.push(...(await send(
    code,
    chainId,
    stamp,
    0n,
    encodeFunctionData({
      abi: POSTAGE_ABI,
      functionName: 'topUp',
      args: [batchId as Hex, amount],
    }),
    args.flag('dry-run'),
  )))
  return out
}

/** `cellier rotate` — stage a new key; `--finish` promotes it once the vault knows. */
export async function rotate(args: Args): Promise<string[]> {
  if (args.flag('finish')) {
    const address = promoteNextKey()
    return [address, '', 'Rotation finished. The old key is gone from this box.']
  }
  const next = stageNextKey()
  return [
    next,
    '',
    'That is the new address. The current key keeps working until you finish.',
    'In the local UI: Manage vault → rotate hot key, sign with the Dabao, send it.',
    'Then run: cellier rotate --finish',
  ]
}

// --- the one place a transaction is sent --------------------------------------------

async function send(
  code: SetupCode,
  chainId: number,
  to: `0x${string}`,
  value: bigint,
  data: Hex,
  dryRun: boolean,
): Promise<string[]> {
  const entry = chainEntry(code, chainId)
  const account = loadAccount()
  const reader = readerFor(code, chainId)

  // Simulated first so a refusal arrives as the vault's own error rather than as a
  // failed transaction the operator pays for.
  const { request } = await reader.simulateContract({
    account,
    address: entry.vault,
    abi: VAULT_ABI,
    functionName: 'execute',
    args: [to, value, data],
  })

  if (dryRun) return [`would send execute(${to}, ${value}, ${data.slice(0, 10)}…) on ${chainId}`]

  const hash = await senderFor(code, chainId, account).writeContract(request)
  const receipt = await reader.waitForTransactionReceipt({ hash })
  return [`${receipt.status === 'success' ? 'ok' : 'reverted'} ${hash}`]
}

// --- argument parsing ------------------------------------------------------------------

export class Args {
  readonly positional: string[] = []
  private readonly flags = new Map<string, string | true>()

  constructor(argv: string[]) {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i]!
      if (a.startsWith('--')) {
        const [name, inline] = a.slice(2).split('=', 2)
        if (inline !== undefined) this.flags.set(name!, inline)
        else if (argv[i + 1] && !argv[i + 1]!.startsWith('--')) this.flags.set(name!, argv[++i]!)
        else this.flags.set(name!, true)
      } else {
        this.positional.push(a)
      }
    }
  }

  flag(name: string): boolean {
    return this.flags.has(name)
  }

  string(name: string): string | undefined {
    const v = this.flags.get(name)
    return typeof v === 'string' ? v : undefined
  }

  number(name: string): number | undefined {
    const v = this.string(name)
    if (v === undefined) return undefined
    const n = Number(v)
    if (!Number.isInteger(n)) throw new CommandError(`--${name} must be a whole number`)
    return n
  }

  requireNumber(name: string): number {
    const v = this.number(name)
    if (v === undefined) throw new CommandError(`--${name} is required`)
    return v
  }

  requireAddress(name: string): `0x${string}` {
    const v = this.string(name)
    // Not strict: an operator pasting a lowercase address from a block explorer is
    // doing nothing wrong, and `getAddress` puts the checksum back.
    if (!v || !isAddress(v, { strict: false })) {
      throw new CommandError(`--${name} must be an address`)
    }
    return getAddress(v)
  }
}

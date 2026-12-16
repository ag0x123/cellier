import { privateKeyToAccount } from 'viem/accounts'
import { getAddress } from 'viem'
import type { TypedDataDefinition } from 'viem'
import { HidTransport, getAddressFrom, getVersion, signTypedData, DEFAULT_PATH, DabaoError } from './dabao.js'
import type { Transport } from './dabao.js'

/** Whatever is holding the key that governs the vault. */
export interface DabaoSigner {
  readonly label: string
  readonly isDev: boolean
  address(): Promise<`0x${string}`>
  signTypedData(typedData: TypedDataDefinition): Promise<`0x${string}`>
  close(): Promise<void>
}

/** The real device. */
export class HardwareDabao implements DabaoSigner {
  readonly isDev = false
  private cached: `0x${string}` | null = null

  constructor(
    private readonly transport: Transport,
    private readonly path = DEFAULT_PATH,
    readonly label = 'Dabao',
  ) {}

  static async connect(path = DEFAULT_PATH): Promise<HardwareDabao> {
    const transport = await HidTransport.request()
    const dabao = new HardwareDabao(transport, path, transport.label)
    // Ask for the version first: it is the cheapest proof that the framing works, and it
    // fails before anything is signed if the board is running the wrong image.
    await getVersion(transport)
    return dabao
  }

  async address(): Promise<`0x${string}`> {
    this.cached ??= (await getAddressFrom(this.transport, this.path)).address
    return this.cached
  }

  async signTypedData(typedData: TypedDataDefinition): Promise<`0x${string}`> {
    return signTypedData(this.transport, typedData, {
      path: this.path,
      address: await this.address(),
    })
  }

  async close(): Promise<void> {
    await this.transport.close()
  }
}

/**
 * A key in the page, for tests and for driving the UI without hardware.
 *
 * It exists because the end-to-end script has to run without a board plugged in. It is
 * behind a toggle that says DEV on it in the interface, and the summary shown before a
 * signature says so too: a policy signed by this is governed by a key that was in a
 * browser tab.
 */
export class SoftwareDabao implements DabaoSigner {
  readonly isDev = true
  readonly label = 'software Dabao (DEV)'
  private readonly account

  constructor(privateKey: string) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
      throw new DabaoError('DABAO_DEV_KEY must be 32 bytes of hex')
    }
    this.account = privateKeyToAccount(privateKey as `0x${string}`)
  }

  async address(): Promise<`0x${string}`> {
    return getAddress(this.account.address)
  }

  async signTypedData(typedData: TypedDataDefinition): Promise<`0x${string}`> {
    return this.account.signTypedData(typedData)
  }

  async close(): Promise<void> {}
}

/** The dev key, if this build was given one. Never falls back to a built-in default. */
export function devKeyFromEnv(): string | null {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env
  return env?.VITE_DABAO_DEV_KEY ?? null
}

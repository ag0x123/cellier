/** The policy as the vault takes it. Amounts are already scaled to base units. */
export type Policy = {
  version: bigint
  maxNativePerCall: bigint
  postageStamp: `0x${string}`
  postageToken: `0x${string}`
  calls: { target: `0x${string}`; selector: `0x${string}` }[]
  recipients: `0x${string}`[]
  caps: { token: `0x${string}`; perDay: bigint }[]
  limits: { token: `0x${string}`; who: `0x${string}`; perDay: bigint }[]
}

export type Ref = string | { param: string }

export type Amount = { value: string; editable?: boolean; label?: string }

export type RecipeParam = {
  key: string
  type: 'address' | 'token' | 'addressList'
  label: string
  description?: string
  chainId?: number
  required?: boolean
}

export type RecipeChain = {
  chainId: number
  label: string
  maxNativePerCall?: Amount
  postageStamp?: Ref
  postageToken?: Ref
  allow: { to: Ref; call: string; why: string }[]
  recipients?: Ref[]
  caps: { token: Ref; perDay: Amount; label?: string }[]
  limits?: { token: Ref; who: Ref; perDay: Amount; label?: string }[]
}

export type Recipe = {
  id: string
  title: string
  status: 'verified' | 'community'
  summary: string
  notes?: string[]
  params: RecipeParam[]
  chains: RecipeChain[]
}

/** What the UI has collected for one recipe. A token carries its decimals. */
export type TokenValue = { address: `0x${string}`; symbol: string; decimals: number }

export type ParamValues = Record<string, `0x${string}` | `0x${string}`[] | TokenValue>

/** Public, shareable: what the server needs to act, and nothing it could be robbed for. */
export type SetupCode = {
  v: 1
  chains: {
    chainId: number
    rpc: string
    vault: `0x${string}`
    policyHash: `0x${string}`
    /**
     * Only so `cellier status` can print "12.5 USDC left today" instead of a raw
     * integer against an address. Nothing is authorised by this list.
     */
    assets?: { address: `0x${string}`; symbol: string; decimals: number }[]
  }[]
}

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const

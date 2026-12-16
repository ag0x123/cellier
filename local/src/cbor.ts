/**
 * The subset of CBOR the Dabao speaks.
 *
 * A library would do, but this protocol uses exactly five major types and one tag, the
 * device's own encoder is the same subset, and the host side of a signing protocol is a
 * poor place to pull in code nobody has read. `tools/ethlib.py` in the firmware repo is
 * the same subset in Python; these two have to agree byte for byte.
 */

export class Tag {
  constructor(
    readonly tag: number,
    readonly value: CborValue,
  ) {}
}

export type CborValue =
  | number
  | bigint
  | boolean
  | null
  | string
  | Uint8Array
  | CborValue[]
  | Map<CborValue, CborValue>
  | { [k: number]: CborValue }
  | Tag

export class CborError extends Error {}

function head(major: number, n: number): Uint8Array {
  if (n < 24) return Uint8Array.of((major << 5) | n)
  if (n < 0x100) return Uint8Array.of((major << 5) | 24, n)
  if (n < 0x10000) return Uint8Array.of((major << 5) | 25, n >> 8, n & 0xff)
  if (n < 0x100000000) {
    return Uint8Array.of((major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff)
  }
  throw new CborError('value too large for this encoder')
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export function encode(v: CborValue): Uint8Array {
  if (typeof v === 'boolean') return Uint8Array.of(v ? 0xf5 : 0xf4)
  if (v === null) return Uint8Array.of(0xf6)
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new CborError('only integers are encodable here')
    return v >= 0 ? head(0, v) : head(1, -1 - v)
  }
  if (typeof v === 'bigint') {
    if (v < 0n) throw new CborError('negative bigints are not used by this protocol')
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new CborError('bigint too large for this encoder')
    return head(0, Number(v))
  }
  if (typeof v === 'string') {
    const bytes = new TextEncoder().encode(v)
    return concat([head(3, bytes.length), bytes])
  }
  if (v instanceof Uint8Array) return concat([head(2, v.length), v])
  if (v instanceof Tag) return concat([head(6, v.tag), encode(v.value)])
  if (Array.isArray(v)) return concat([head(4, v.length), ...v.map(encode)])
  if (v instanceof Map) {
    const parts: Uint8Array[] = [head(5, v.size)]
    for (const [k, x] of v) parts.push(encode(k), encode(x))
    return concat(parts)
  }
  // A plain object is treated as an integer-keyed map, which is what every message in
  // this protocol is.
  const entries = Object.entries(v).map(([k, x]) => [Number(k), x] as const)
  const parts: Uint8Array[] = [head(5, entries.length)]
  for (const [k, x] of entries) parts.push(encode(k), encode(x as CborValue))
  return concat(parts)
}

export function decode(b: Uint8Array, at = 0): [CborValue, number] {
  if (at >= b.length) throw new CborError('ran off the end of the message')
  const ib = b[at]!
  const major = ib >> 5
  const ai = ib & 31
  let i = at + 1
  let n = ai

  if (ai >= 24) {
    if (ai > 27) throw new CborError(`unsupported additional info ${ai}`)
    const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[ai]!
    if (i + size > b.length) throw new CborError('truncated length')
    n = 0
    for (let k = 0; k < size; k++) n = n * 256 + b[i + k]!
    i += size
  }

  switch (major) {
    case 0:
      return [n, i]
    case 1:
      return [-1 - n, i]
    case 2: {
      if (i + n > b.length) throw new CborError('truncated byte string')
      return [b.slice(i, i + n), i + n]
    }
    case 3: {
      if (i + n > b.length) throw new CborError('truncated text string')
      return [new TextDecoder().decode(b.slice(i, i + n)), i + n]
    }
    case 4: {
      const out: CborValue[] = []
      for (let k = 0; k < n; k++) {
        const [v, next] = decode(b, i)
        out.push(v)
        i = next
      }
      return [out, i]
    }
    case 5: {
      const out = new Map<CborValue, CborValue>()
      for (let k = 0; k < n; k++) {
        const [key, afterKey] = decode(b, i)
        const [value, afterValue] = decode(b, afterKey)
        out.set(key, value)
        i = afterValue
      }
      return [out, i]
    }
    case 6: {
      const [value, next] = decode(b, i)
      return [new Tag(n, value), next]
    }
    case 7: {
      if (ai === 20) return [false, i]
      if (ai === 21) return [true, i]
      if (ai === 22) return [null, i]
      throw new CborError(`unsupported simple value ${ai}`)
    }
    default:
      throw new CborError('unreachable major type')
  }
}

/** Decode a whole message and refuse trailing bytes. */
export function decodeOne(b: Uint8Array): CborValue {
  const [v, used] = decode(b)
  if (used !== b.length) throw new CborError(`${b.length - used} trailing bytes after the message`)
  return v
}

/** Integer-keyed maps are what every reply is; this reads one field out. */
export function field(map: CborValue, key: number): CborValue | undefined {
  if (!(map instanceof Map)) throw new CborError('expected a map')
  return map.get(key)
}

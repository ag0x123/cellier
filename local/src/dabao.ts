import { bytesToHex, getAddress, hexToBytes } from 'viem'
import type { TypedDataDefinition } from 'viem'
import { Tag, encode, decodeOne, field } from './cbor.js'
import type { CborValue } from './cbor.js'

/**
 * Host side of the Dabao's USB protocol.
 *
 * This is **not** BTChip/Ledger APDUs. The flashed `eth-burner` app speaks its own
 * framing — `length (u32 BE) || type (1 byte) || CBOR` — with ERC-4527 sign requests on
 * type 0x01 and two integer-keyed messages on type 0x02. `protocol.cddl` in the firmware
 * repo is the definition; `tools/eth_client.py` is the reference implementation these
 * bytes were checked against.
 *
 * The burner has no screen and, on stock firmware, signs without any confirmation.
 * `firmware/` adds a button press; until that is flashed, physical access to the port is
 * the only thing standing between a request and a signature.
 */

export const VENDOR_ID = 0x1d50
/** 0x6197 is the signing image. 0x6196 is the same board in its updater, which exposes
 *  no HID interface at all — worth naming so "device not found" can say which it is. */
export const PRODUCT_IDS = [0x6197, 0x6196] as const
export const SIGNING_PRODUCT_ID = 0x6197

export const TYPE_ERC4527 = 0x01
export const TYPE_CUSTOM = 0x02

export const REPORT_SIZE = 64

const ERRORS: Record<number, string> = {
  1: 'the device rejected it',
  2: 'the device could not read the request',
  3: 'this device does not support that',
  4: 'the device is busy',
  5: 'the device hit an internal error',
  6: 'the device is not ready',
}

export class DabaoError extends Error {}

export const DEFAULT_PATH = "m/44'/60'/0'/0/0"

// --- framing -------------------------------------------------------------------------

/** `length (u32 BE, counting the type byte) || type || message`. */
export function frame(type: number, message: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + 1 + message.length)
  new DataView(out.buffer).setUint32(0, message.length + 1, false)
  out[4] = type
  out.set(message, 5)
  return out
}

/** Split a framed message into 64-byte reports, the last padded with zeros. */
export function toReports(framed: Uint8Array): Uint8Array[] {
  const reports: Uint8Array[] = []
  for (let at = 0; at < framed.length; at += REPORT_SIZE) {
    const report = new Uint8Array(REPORT_SIZE)
    report.set(framed.subarray(at, at + REPORT_SIZE))
    reports.push(report)
  }
  return reports
}

/**
 * Put the reply back together.
 *
 * The first four bytes say how long it is, and the device pads the last report, so the
 * padding has to be cut rather than parsed — a CBOR decoder handed trailing zeros reads
 * them as more map entries.
 */
export function fromReports(reports: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(reports.reduce((n, r) => n + r.length, 0))
  let at = 0
  for (const r of reports) {
    joined.set(r, at)
    at += r.length
  }
  if (joined.length < 4) throw new DabaoError('the reply was shorter than its own length prefix')
  const length = new DataView(joined.buffer, joined.byteOffset).getUint32(0, false)
  if (length === 0 || length > 65536) throw new DabaoError(`the reply claims to be ${length} bytes`)
  if (joined.length < 4 + length) {
    throw new DabaoError(`the reply says ${length} bytes but only ${joined.length - 4} arrived`)
  }
  return joined.slice(4, 4 + length)
}

/** How many reports a reply of this declared length occupies. */
export function reportsNeeded(declaredLength: number): number {
  return Math.ceil((4 + declaredLength) / REPORT_SIZE)
}

// --- key paths ----------------------------------------------------------------------

/** ERC-4527 `crypto-keypath`: `[index, hardened, index, hardened, …]` under tag 304. */
export function keypath(path: string): Tag {
  const parts = path.split('/')
  if (parts[0] !== 'm') throw new DabaoError(`not a derivation path: ${path}`)
  const components: CborValue[] = []
  for (const part of parts.slice(1)) {
    const hardened = part.endsWith("'") || part.endsWith('h')
    const index = Number(part.replace(/['h]$/, ''))
    if (!Number.isInteger(index) || index < 0 || index >= 2 ** 31) {
      throw new DabaoError(`bad path component: ${part}`)
    }
    components.push(index, hardened)
  }
  return new Tag(304, new Map<CborValue, CborValue>([[1, components]]))
}

// --- transports -----------------------------------------------------------------------

export interface Transport {
  /** Send a framed request, get the reply body back (the type byte and the CBOR). */
  exchange(framed: Uint8Array): Promise<Uint8Array>
  close(): Promise<void>
  readonly label: string
}

/** WebHID. Chrome only, needs a user gesture, and the page must be on localhost. */
export class HidTransport implements Transport {
  readonly label: string

  private constructor(private readonly device: HIDDevice) {
    this.label = device.productName || 'Dabao'
  }

  static async request(): Promise<HidTransport> {
    if (!('hid' in navigator)) {
      throw new DabaoError('this browser has no WebHID — Chrome or Edge can talk to the device')
    }
    const devices = await navigator.hid.requestDevice({
      filters: PRODUCT_IDS.map((productId) => ({ vendorId: VENDOR_ID, productId })),
    })
    const device = devices[0]
    if (!device) throw new DabaoError('no device chosen')
    if (device.collections.length === 0) {
      throw new DabaoError(
        'that board exposes no HID interface — it is running the updater, not the signing app',
      )
    }
    if (!device.opened) await device.open()
    return new HidTransport(device)
  }

  async exchange(framed: Uint8Array): Promise<Uint8Array> {
    const reply: Uint8Array[] = []
    let expected: number | null = null

    const done = new Promise<void>((resolve, reject) => {
      const onReport = (event: HIDInputReportEvent) => {
        reply.push(new Uint8Array(event.data.buffer.slice(event.data.byteOffset, event.data.byteOffset + event.data.byteLength)))
        if (expected === null && reply[0]!.length >= 4) {
          expected = reportsNeeded(new DataView(reply[0]!.buffer).getUint32(0, false))
        }
        if (expected !== null && reply.length >= expected) {
          this.device.removeEventListener('inputreport', onReport)
          resolve()
        }
      }
      this.device.addEventListener('inputreport', onReport)
      setTimeout(() => {
        this.device.removeEventListener('inputreport', onReport)
        reject(new DabaoError('the device did not answer within 30 seconds'))
      }, 30_000)
    })

    // One request at a time, report id 0.
    for (const report of toReports(framed)) await this.device.sendReport(0, report)
    await done
    return fromReports(reply)
  }

  async close(): Promise<void> {
    if (this.device.opened) await this.device.close()
  }
}

// --- the two things we ask it for -------------------------------------------------------

async function custom(transport: Transport, message: CborValue): Promise<Map<CborValue, CborValue>> {
  const body = await transport.exchange(frame(TYPE_CUSTOM, encode(message)))
  return readBody(body, TYPE_CUSTOM)
}

function readBody(body: Uint8Array, expectedType: number): Map<CborValue, CborValue> {
  if (body.length < 2) throw new DabaoError('the reply had no message in it')
  const type = body[0]!
  const decoded = decodeOne(body.slice(1))
  if (!(decoded instanceof Map)) throw new DabaoError('the reply was not a map')

  // An error always comes back in a 0x02 envelope, whatever was asked.
  const status = decoded.get(1)
  if (type === TYPE_CUSTOM && typeof status === 'number' && status !== 0) {
    const detail = decoded.get(6)
    throw new DabaoError(
      `${ERRORS[status] ?? `error ${status}`}${typeof detail === 'string' && detail ? `: ${detail}` : ''}`,
    )
  }
  if (type !== expectedType) throw new DabaoError(`the device replied with message type ${type}`)
  return decoded
}

export type DabaoAddress = {
  address: `0x${string}`
  publicKey: `0x${string}`
  chainCode: `0x${string}`
}

export async function getAddressFrom(
  transport: Transport,
  path = DEFAULT_PATH,
): Promise<DabaoAddress> {
  const reply = await custom(transport, new Map<CborValue, CborValue>([[1, 1], [2, keypath(path)]]))
  const address = field(reply, 3)
  const publicKey = field(reply, 2)
  const chainCode = field(reply, 4)
  if (typeof address !== 'string' || !(publicKey instanceof Uint8Array)) {
    throw new DabaoError('the device did not return an address')
  }
  return {
    address: getAddress(address),
    publicKey: bytesToHex(publicKey),
    chainCode: chainCode instanceof Uint8Array ? bytesToHex(chainCode) : '0x',
  }
}

export async function getVersion(transport: Transport): Promise<string> {
  const reply = await custom(transport, new Map<CborValue, CborValue>([[1, 2]]))
  const version = field(reply, 5)
  if (typeof version !== 'string') throw new DabaoError('the device did not return a version')
  return version
}

/** ERC-4527 data types. EIP-712 JSON is 2. */
export const DATA_TYPE_TYPED_DATA = 2

/**
 * Build the sign request for one EIP-712 payload.
 *
 * `address` (key 6) is included when known: the burner refuses a request whose address
 * is not the key at that path, which is the only check standing between "signed" and
 * "signed by the device you meant".
 */
export function typedDataRequest(args: {
  typedData: TypedDataDefinition
  requestId: Uint8Array
  path?: string
  address?: `0x${string}`
}): Uint8Array {
  const json = JSON.stringify(args.typedData, (_k, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  )
  const message = new Map<CborValue, CborValue>([
    [1, new Tag(37, args.requestId)],
    [2, new TextEncoder().encode(json)],
    [3, DATA_TYPE_TYPED_DATA],
    [5, keypath(args.path ?? DEFAULT_PATH)],
    [7, 'cellier'],
  ])
  if (args.address) message.set(6, hexToBytes(args.address))
  return frame(TYPE_ERC4527, encode(message))
}

/** Pull the 65-byte signature out of an `eth-signature`, checking the request id. */
export function readSignature(body: Uint8Array, requestId: Uint8Array): `0x${string}` {
  const reply = readBody(body, TYPE_ERC4527)
  const echoed = reply.get(1)
  if (!(echoed instanceof Tag) || !(echoed.value instanceof Uint8Array)) {
    throw new DabaoError('the reply did not echo the request id')
  }
  // A reply to someone else's request is a reply to a message we never saw.
  if (
    echoed.value.length !== requestId.length ||
    echoed.value.some((b, i) => b !== requestId[i])
  ) {
    throw new DabaoError('the device answered a different request')
  }
  const signature = reply.get(2)
  if (!(signature instanceof Uint8Array) || signature.length !== 65) {
    throw new DabaoError(`expected a 65-byte signature, got ${
      signature instanceof Uint8Array ? signature.length : typeof signature
    }`)
  }
  return bytesToHex(signature)
}

export async function signTypedData(
  transport: Transport,
  typedData: TypedDataDefinition,
  opts: { path?: string; address?: `0x${string}` } = {},
): Promise<`0x${string}`> {
  const requestId = crypto.getRandomValues(new Uint8Array(16))
  const body = await transport.exchange(typedDataRequest({ typedData, requestId, ...opts }))
  return readSignature(body, requestId)
}

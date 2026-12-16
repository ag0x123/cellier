import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hexToBytes, bytesToHex, recoverTypedDataAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  frame,
  toReports,
  fromReports,
  reportsNeeded,
  keypath,
  typedDataRequest,
  readSignature,
  DabaoError,
  TYPE_CUSTOM,
  TYPE_ERC4527,
  REPORT_SIZE,
} from '../src/dabao.js'
import { encode, decodeOne, Tag } from '../src/cbor.js'
import type { CborValue } from '../src/cbor.js'
import { SoftwareDabao } from '../src/signer.js'
import { setPolicyRootMessage } from '@cellier/shared'

const hex = (b: Uint8Array) => bytesToHex(b)

// --- framing ---------------------------------------------------------------------
// These byte vectors are the protocol. `tools/eth_client.py` in the firmware repo
// produces the same bytes; if these change, the device stops answering.

test('a frame is a big-endian length counting the type byte', () => {
  assert.equal(hex(frame(TYPE_CUSTOM, Uint8Array.of(0xa1, 0x01, 0x01))), '0x0000000402a10101')
  assert.equal(hex(frame(TYPE_ERC4527, new Uint8Array())), '0x0000000101')
})

test('get-version is the five bytes the reference client sends', () => {
  // {1: 2} → a1 01 02
  const framed = frame(TYPE_CUSTOM, encode(new Map<CborValue, CborValue>([[1, 2]])))
  assert.equal(hex(framed), '0x0000000402a10102')
})

test('get-address encodes the keypath under tag 304', () => {
  // m/44'/60'/0'/0/0 → [44, true, 60, true, 0, true, 0, false, 0, false]
  const message = encode(new Map<CborValue, CborValue>([[1, 1], [2, keypath("m/44'/60'/0'/0/0")]]))
  // Checked against `tools/eth_client.py`'s own encoder, byte for byte — the framed
  // request below is exactly what that client puts on the wire.
  assert.equal(hex(message), '0xa2010102d90130a1018a182cf5183cf500f500f400f4')
  assert.equal(
    hex(frame(TYPE_CUSTOM, message)),
    '0x0000001702a2010102d90130a1018a182cf5183cf500f500f400f4',
  )
})

test('a request is cut into 64-byte reports, the last one padded', () => {
  const framed = frame(TYPE_CUSTOM, new Uint8Array(100).fill(0xab))
  const reports = toReports(framed)
  assert.equal(reports.length, 2)
  for (const r of reports) assert.equal(r.length, REPORT_SIZE)
  // 4 length + 1 type + 100 payload = 105 bytes, so 23 bytes of padding.
  assert.deepEqual([...reports[1]!.slice(41)], new Array(23).fill(0))
})

test('an exact multiple of the report size is not given an empty extra report', () => {
  const framed = frame(TYPE_CUSTOM, new Uint8Array(REPORT_SIZE * 2 - 5))
  assert.equal(framed.length, REPORT_SIZE * 2)
  assert.equal(toReports(framed).length, 2)
})

test('the padding on a reply is cut off, not parsed', () => {
  // Trailing zeros read as more CBOR map entries, so this is the bug that would turn a
  // valid reply into "unsupported simple value".
  const body = Uint8Array.of(TYPE_CUSTOM, 0xa1, 0x01, 0x00)
  const report = new Uint8Array(REPORT_SIZE)
  new DataView(report.buffer).setUint32(0, body.length, false)
  report.set(body, 4)

  const got = fromReports([report])
  assert.equal(got.length, body.length)
  assert.deepEqual([...got], [...body])
  assert.deepEqual(decodeOne(got.slice(1)), new Map([[1, 0]]))
})

test('a reply spanning several reports is put back together', () => {
  const body = new Uint8Array(150)
  body[0] = TYPE_ERC4527
  for (let i = 1; i < body.length; i++) body[i] = i & 0xff

  const framed = new Uint8Array(4 + body.length)
  new DataView(framed.buffer).setUint32(0, body.length, false)
  framed.set(body, 4)

  const reports = toReports(framed)
  assert.equal(reports.length, 3)
  assert.equal(reportsNeeded(body.length), 3)
  assert.deepEqual([...fromReports(reports)], [...body])
})

test('a reply that claims more than it delivers is an error, not a truncated message', () => {
  const report = new Uint8Array(REPORT_SIZE)
  new DataView(report.buffer).setUint32(0, 500, false)
  assert.throws(() => fromReports([report]), DabaoError)
  assert.throws(() => fromReports([new Uint8Array(2)]), DabaoError)
  const silly = new Uint8Array(REPORT_SIZE)
  new DataView(silly.buffer).setUint32(0, 70000, false)
  assert.throws(() => fromReports([silly]), DabaoError)
})

test('a bad derivation path is refused before anything is sent', () => {
  for (const path of ['44/60', "m/44'/x", 'm/-1']) {
    assert.throws(() => keypath(path), DabaoError)
  }
})

// --- the sign request ----------------------------------------------------------------

const typed = setPolicyRootMessage({
  root: `0x${'ab'.repeat(32)}`,
  deadline: 1_800_000_000n,
})

test('a typed-data request carries the json, the type and the path', () => {
  const requestId = hexToBytes(`0x${'11'.repeat(16)}`)
  const framed = typedDataRequest({ typedData: typed, requestId, address: '0x2222222222222222222222222222222222222222' })

  assert.equal(framed[4], TYPE_ERC4527)
  const message = decodeOne(framed.slice(5))
  assert.ok(message instanceof Map)
  assert.equal((message.get(3) as number), 2) // eth-typed-data
  assert.ok(message.get(1) instanceof Tag)
  assert.equal((message.get(1) as Tag).tag, 37)
  assert.equal((message.get(5) as Tag).tag, 304)
  assert.equal(message.get(7), 'cellier')

  // The JSON the device hashes is the EIP-712 payload, with bigints as decimal strings
  // because JSON has no other way to carry them.
  const json = JSON.parse(new TextDecoder().decode(message.get(2) as Uint8Array)) as {
    primaryType: string
    message: Record<string, string>
    domain: Record<string, string>
  }
  assert.equal(json.primaryType, 'SetPolicyRoot')
  assert.equal(json.message.deadline, '1800000000')
  // No chain and no verifying contract in the domain: that is what lets one press cover
  // three chains.
  assert.deepEqual(json.domain, { name: 'Cellier', version: '1' })
})

test('a signature for someone else’s request is refused', () => {
  // The device answers one request at a time, but a reply that arrived late from a
  // previous exchange would otherwise be read as the answer to this one.
  const mine = hexToBytes(`0x${'11'.repeat(16)}`)
  const theirs = hexToBytes(`0x${'22'.repeat(16)}`)
  const reply = Uint8Array.from([
    TYPE_ERC4527,
    ...encode(
      new Map<CborValue, CborValue>([
        [1, new Tag(37, theirs)],
        [2, new Uint8Array(65).fill(7)],
      ]),
    ),
  ])
  assert.throws(() => readSignature(reply, mine), /different request/)
})

test('a signature of the wrong length is refused', () => {
  const id = hexToBytes(`0x${'11'.repeat(16)}`)
  const reply = Uint8Array.from([
    TYPE_ERC4527,
    ...encode(new Map<CborValue, CborValue>([[1, new Tag(37, id)], [2, new Uint8Array(64)]])),
  ])
  assert.throws(() => readSignature(reply, id), /65-byte signature/)
})

test('an error reply is turned into a sentence', () => {
  const id = hexToBytes(`0x${'11'.repeat(16)}`)
  const reply = Uint8Array.from([
    TYPE_CUSTOM,
    ...encode(new Map<CborValue, CborValue>([[1, 3], [6, 'no such command']])),
  ])
  assert.throws(() => readSignature(reply, id), /does not support that: no such command/)
})

test('a good signature is read out as hex', () => {
  const id = hexToBytes(`0x${'11'.repeat(16)}`)
  const sig = new Uint8Array(65).fill(0xcd)
  sig[64] = 27
  const reply = Uint8Array.from([
    TYPE_ERC4527,
    ...encode(new Map<CborValue, CborValue>([[1, new Tag(37, id)], [2, sig]])),
  ])
  assert.equal(readSignature(reply, id), bytesToHex(sig))
})

// --- the software stand-in ---------------------------------------------------------------

test('the software Dabao signs something the chain would accept', async () => {
  const pk = `0x${'42'.repeat(32)}` as const
  const dabao = new SoftwareDabao(pk)
  assert.equal(await dabao.address(), privateKeyToAccount(pk).address)
  assert.ok(dabao.isDev)

  const signature = await dabao.signTypedData(typed)
  const recovered = await recoverTypedDataAddress({ ...typed, signature })
  assert.equal(recovered, await dabao.address())
})

test('a dev key that is not a key is refused', () => {
  assert.throws(() => new SoftwareDabao('hunter2'), DabaoError)
})

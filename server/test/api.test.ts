import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { startApi } from '../src/api.js'

async function withApi(body: (base: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'cellier-api-'))
  process.env.CELLIER_HOME = dir
  const port = 24000 + Math.floor(Math.random() * 1000)
  const server = startApi(port)
  await new Promise((r) => server.once('listening', r))
  try {
    await body(`http://127.0.0.1:${port}`)
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the api listens on loopback only', async () => {
  await withApi(async (base) => {
    const addr = new URL(base)
    assert.equal(addr.hostname, '127.0.0.1')
    const res = await fetch(`${base}/nope`)
    assert.equal(res.status, 404)
  })
})

test('asking for status before connecting says what to run', async () => {
  await withApi(async (base) => {
    const res = await fetch(`${base}/status`)
    assert.equal(res.status, 400)
    const body = (await res.json()) as { error: string }
    assert.match(body.error, /cellier connect/)
  })
})

test('a malformed exec is refused before any key is touched', async () => {
  await withApi(async (base) => {
    for (const payload of [{}, { chainId: 1, to: 'nope' }, { chainId: 1, to: `0x${'11'.repeat(20)}`, data: 'xyz' }]) {
      const res = await fetch(`${base}/exec`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      assert.equal(res.status, 400)
    }
  })
})

test('an oversized body is rejected rather than buffered', async () => {
  await withApi(async (base) => {
    const res = await fetch(`${base}/exec`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(100 * 1024),
    })
    assert.equal(res.status, 400)
    const body = (await res.json()) as { error: string }
    assert.match(body.error, /too large/)
  })
})

test('no response leaks a filesystem path', async () => {
  // Error messages from this API go into other people's logs.
  await withApi(async (base) => {
    const res = await fetch(`${base}/status`)
    const text = await res.text()
    assert.ok(!text.includes('/Users/'), text)
    assert.ok(!text.includes('node_modules'), text)
  })
})

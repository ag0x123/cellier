import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync, unlinkSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import type { PrivateKeyAccount } from 'viem'
import { ensureHome, keyPath, nextKeyPath } from './home.js'

export class KeyError extends Error {}

/**
 * Creates the hot key and never prints it.
 *
 * The file is written 0600 before anything is put in it, not after, so there is no
 * instant where the key exists at the default mode.
 */
export function createKey(path = keyPath()): `0x${string}` {
  ensureHome()
  if (existsSync(path)) {
    throw new KeyError(`${path} already exists — move it aside if you really mean to replace it`)
  }
  const pk = generatePrivateKey()
  writeFileSync(path, `${pk}\n`, { mode: 0o600, flag: 'wx' })
  chmodSync(path, 0o600)
  return privateKeyToAccount(pk).address
}

export function hasKey(path = keyPath()): boolean {
  return existsSync(path)
}

/** Loads the key, refusing if the file is readable by anyone else. */
export function loadAccount(path = keyPath()): PrivateKeyAccount {
  if (!existsSync(path)) {
    throw new KeyError(`no key at ${path} — run \`cellier init\` first`)
  }
  const mode = statSync(path).mode & 0o777
  if (mode & 0o077) {
    throw new KeyError(
      `${path} is mode ${mode.toString(8)}; it must be 0600. Fix it with: chmod 600 ${path}`,
    )
  }
  const raw = readFileSync(path, 'utf8').trim()
  if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new KeyError(`${path} does not hold a private key`)
  return privateKeyToAccount(raw as `0x${string}`)
}

/** The address only — for printing, and for the UI to put in a policy. */
export function addressOf(path = keyPath()): `0x${string}` {
  return loadAccount(path).address
}

/** Stage a replacement key. The old one keeps working until the rotation is confirmed. */
export function stageNextKey(): `0x${string}` {
  if (existsSync(nextKeyPath())) unlinkSync(nextKeyPath())
  return createKey(nextKeyPath())
}

/** Promote the staged key, once the vault has been told about it. */
export function promoteNextKey(): `0x${string}` {
  if (!existsSync(nextKeyPath())) {
    throw new KeyError('no staged key — run `cellier rotate` first')
  }
  const next = loadAccount(nextKeyPath())
  renameSync(nextKeyPath(), keyPath())
  chmodSync(keyPath(), 0o600)
  return next.address
}

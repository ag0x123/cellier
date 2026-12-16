import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { SetupCode } from '@cellier/shared'
import { decodeSetupCode } from '@cellier/shared'
import { ensureHome, setupPath } from './home.js'

export class StateError extends Error {}

export function saveSetup(code: SetupCode): void {
  ensureHome()
  writeFileSync(setupPath(), `${JSON.stringify(code, null, 2)}\n`, { mode: 0o600 })
}

export function loadSetup(): SetupCode {
  if (!existsSync(setupPath())) {
    throw new StateError('not connected — run `cellier connect <code>` with the code from the UI')
  }
  const raw = JSON.parse(readFileSync(setupPath(), 'utf8')) as SetupCode
  // Re-validated on every read rather than trusted because it is ours: the file is the
  // one thing on the box an attacker could edit to point the server at their own RPC.
  return decodeSetupCode(Buffer.from(JSON.stringify(raw), 'utf8').toString('base64url'))
}

export function chainEntry(code: SetupCode, chainId: number) {
  const entry = code.chains.find((c) => c.chainId === chainId)
  if (!entry) {
    throw new StateError(
      `this setup says nothing about chain ${chainId}; it covers ${code.chains.map((c) => c.chainId).join(', ')}`,
    )
  }
  return entry
}

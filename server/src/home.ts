import { homedir } from 'node:os'
import { join } from 'node:path'
import { chmodSync, mkdirSync, statSync } from 'node:fs'

/**
 * Where the server keeps its key and its setup.
 *
 * `CELLIER_HOME` exists so the tests and the end-to-end script never touch the real
 * one — a test that wrote over an operator's key would be a bug nobody forgives.
 */
export function cellierHome(): string {
  return process.env.CELLIER_HOME ?? join(homedir(), '.cellier')
}

export function ensureHome(): string {
  const dir = cellierHome()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // mkdir's mode is masked by umask, and the directory may already exist from an older
  // install, so the mode is set explicitly rather than assumed.
  try {
    if ((statSync(dir).mode & 0o777) !== 0o700) chmodSync(dir, 0o700)
  } catch {
    /* a stat failure is not worth refusing to run over */
  }
  return dir
}

export const keyPath = () => join(cellierHome(), 'key')
export const setupPath = () => join(cellierHome(), 'setup.json')
export const nextKeyPath = () => join(cellierHome(), 'key.next')

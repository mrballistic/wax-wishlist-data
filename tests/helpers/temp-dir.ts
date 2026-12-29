import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Vitest global setup: every folder a test makes under `tmpdir()` lands in one
 * folder for the run, which goes when the run ends, pass or fail.
 */
export default function setup(): () => void {
  const before = process.env['TMPDIR']
  const dir = mkdtempSync(join(tmpdir(), 'wwd-tests-'))
  process.env['TMPDIR'] = dir
  return () => {
    if (before === undefined) delete process.env['TMPDIR']
    else process.env['TMPDIR'] = before
    rmSync(dir, { recursive: true, force: true })
  }
}

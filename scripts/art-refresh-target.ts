import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { CurrentSeasonSchema } from './types.js'

/**
 * How long to keep refreshing after the event. recordstoreday.com leaves the
 * UPC cell empty until the day has passed, so stopping on the day misses every
 * barcode (2026-november shipped with none).
 */
const DAYS_AFTER_EVENT = 30

/** The season id to refresh, or null once its date is more than 30 days past. */
export function refreshTarget(current: { id: string; date: string }, today: string): string | null {
  const last = new Date(`${current.date}T00:00:00Z`)
  last.setUTCDate(last.getUTCDate() + DAYS_AFTER_EVENT)
  return last.toISOString().slice(0, 10) >= today ? current.id : null
}

async function main(): Promise<void> {
  const raw = await readFile(resolve(process.cwd(), 'current.json'), 'utf8')
  const current = CurrentSeasonSchema.parse(JSON.parse(raw))
  const today = process.env.OVERRIDE_TODAY ?? new Date().toISOString().slice(0, 10)
  const id = refreshTarget(current, today)
  if (id) console.log(id)
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('art-refresh-target.ts') || entry.endsWith('art-refresh-target.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}

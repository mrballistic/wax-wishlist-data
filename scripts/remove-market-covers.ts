import { readdir, readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'

import { loadCoverLog, sha256, without, writeCoverLog } from './markets/cover-log.js'

export interface RemovedCovers {
  /** `<season>/art/<id>.jpg` */
  removed: string[]
  /** Replaced by another picture since: not the organizer's any more. */
  kept: string[]
}

/**
 * Delete every cover downloaded from a market's list, in all seasons, for when
 * its organizer withdraws permission. Goes by cover-log.json, so covers from
 * other sources stay. Deletes files only: they remain in the git history.
 */
export async function removeMarketCovers(
  repoRoot: string,
  market: string,
  opts: { dryRun?: boolean } = {},
): Promise<RemovedCovers> {
  const result: RemovedCovers = { removed: [], kept: [] }
  const seasons = await readdir(resolve(repoRoot, 'releases'), { withFileTypes: true })
  for (const { name: seasonId } of seasons.filter((s) => s.isDirectory())) {
    const log = await loadCoverLog(repoRoot, seasonId)
    const mine = Object.entries(log.saved).filter(([, c]) => c.market === market)
    if (mine.length === 0) continue
    for (const [id, cover] of mine) {
      const path = resolve(repoRoot, 'releases', seasonId, 'art', `${id}.jpg`)
      const file = await readFile(path).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null
        throw err
      })
      log.saved = without(log.saved, id)
      if (!file) continue
      const name = `${seasonId}/art/${id}.jpg`
      if (sha256(file) !== cover.sha256) result.kept.push(name)
      else {
        result.removed.push(name)
        if (!opts.dryRun) await unlink(path)
      }
    }
    if (!opts.dryRun) await writeCoverLog(repoRoot, seasonId, log)
  }
  return result
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const [market] = argv.filter((a) => !a.startsWith('--'))
  if (!market || !/^[a-z]{2,3}$/.test(market)) {
    console.error('Usage: pnpm tsx scripts/remove-market-covers.ts <market-code> [--dry-run]')
    process.exit(1)
    return
  }
  const dryRun = argv.includes('--dry-run')
  const { removed, kept } = await removeMarketCovers(process.cwd(), market, { dryRun })
  for (const name of removed) console.log(`${dryRun ? 'would remove' : 'removed'} ${name}`)
  for (const name of kept) console.log(`kept ${name}: replaced by another picture since`)
  console.log(
    `${removed.length} ${market} covers ${dryRun ? 'to remove' : 'removed'}, ${kept.length} kept`,
  )
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('remove-market-covers.ts') || entry.endsWith('remove-market-covers.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}

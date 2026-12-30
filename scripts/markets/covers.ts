import { access, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { normalizeArtImage } from '../art/normalize.js'

import { isDue, loadCoverLog, sha256, without, writeCoverLog } from './cover-log.js'
import { fetchList } from './fetch.js'
import type { MarketMergeResult } from './merge.js'

/** Pause between downloads, to stay a polite visitor. */
const DELAY_MS = 250

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false,
  )

/**
 * Fill extras' empty art slots from the covers their lists link, before the
 * usual cascade gets a turn: the organizer's own picture beats a search. Never
 * replaces a file. A cover that can't be fetched or decoded is left for the
 * cascade and noted in cover-log.json, which spaces out the few further tries.
 * Returns the ids filled.
 */
export async function fillMarketCovers(
  results: MarketMergeResult[],
  opts: {
    repoRoot: string
    seasonId: string
    fetchImpl?: typeof fetch
    log?: (line: string) => void
    delayMs?: number
    now?: () => string
    /** Checked before each download: true stops there. */
    timeUp?: () => boolean
  },
): Promise<string[]> {
  const log = opts.log ?? ((line: string) => console.log(line))
  const artDir = resolve(opts.repoRoot, 'releases', opts.seasonId, 'art')
  const now = opts.now ?? (() => new Date().toISOString())
  const covers = new Map<string, { url: string; market: string }>()
  for (const { market, extras } of results) {
    for (const { id, row } of extras) {
      if (row.coverUrl && !covers.has(id)) covers.set(id, { url: row.coverUrl, market })
    }
  }
  const coverLog = await loadCoverLog(opts.repoRoot, opts.seasonId)

  const filled: string[] = []
  let tried = 0
  for (const [id, { url, market }] of covers) {
    const dest = resolve(artDir, `${id}.jpg`)
    if ((await exists(dest)) || !isDue(coverLog.failed[url], now())) continue
    if (opts.timeUp?.()) break
    if (tried++ > 0) await new Promise((r) => setTimeout(r, opts.delayMs ?? DELAY_MS))
    try {
      const image = await fetchList(url, opts.fetchImpl)
      if (!image) throw new Error('HTTP 404')
      const jpeg = await normalizeArtImage(image.body)
      await mkdir(artDir, { recursive: true })
      await writeFile(dest, jpeg)
      filled.push(id)
      coverLog.saved[id] = { market, url, sha256: sha256(jpeg) }
      coverLog.failed = without(coverLog.failed, url)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      const attempts = (coverLog.failed[url]?.attempts ?? 0) + 1
      coverLog.failed[url] = { attempts, last: now(), error: error.slice(0, 200) }
      log(`cover for ${id} failed: ${error}`)
    }
    // As it goes: a run can be cut off.
    await writeCoverLog(opts.repoRoot, opts.seasonId, coverLog)
  }
  if (tried > 0) log(`market covers: ${filled.length} of ${tried} filled`)
  return filled
}

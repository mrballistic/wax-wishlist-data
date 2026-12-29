import { access, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { normalizeArtImage } from '../art/normalize.js'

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
 * replaces a file. A cover that can't be fetched or decoded is logged and left
 * for the cascade. Returns the ids filled.
 */
export async function fillMarketCovers(
  results: MarketMergeResult[],
  opts: {
    repoRoot: string
    seasonId: string
    fetchImpl?: typeof fetch
    log?: (line: string) => void
    delayMs?: number
    /** Checked before each download: true stops there. */
    timeUp?: () => boolean
  },
): Promise<string[]> {
  const log = opts.log ?? ((line: string) => console.log(line))
  const artDir = resolve(opts.repoRoot, 'releases', opts.seasonId, 'art')
  const urls = new Map<string, string>()
  for (const { id, row } of results.flatMap((r) => r.extras)) {
    if (row.coverUrl && !urls.has(id)) urls.set(id, row.coverUrl)
  }

  const filled: string[] = []
  let tried = 0
  for (const [id, url] of urls) {
    const dest = resolve(artDir, `${id}.jpg`)
    if (await exists(dest)) continue
    if (opts.timeUp?.()) break
    if (tried++ > 0) await new Promise((r) => setTimeout(r, opts.delayMs ?? DELAY_MS))
    try {
      const image = await fetchList(url, opts.fetchImpl)
      if (!image) throw new Error('HTTP 404')
      const jpeg = await normalizeArtImage(image.body)
      await mkdir(artDir, { recursive: true })
      await writeFile(dest, jpeg)
      filled.push(id)
    } catch (err) {
      log(`cover for ${id} failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (tried > 0) log(`market covers: ${filled.length} of ${tried} filled`)
  return filled
}

import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { z } from 'zod'

import { MarketCodeSchema } from '../types.js'

import { MARKETS_DIR, readText } from './files.js'

/**
 * `releases/<season>/markets/cover-log.json`: which covers came from which
 * market's list, so they can be taken out again, and which downloads failed,
 * so they aren't tried every day. Pipeline state, not read by the apps.
 */
export const CoverLogSchema = z
  .object({
    /** Release id → where its `art/<id>.jpg` came from. */
    saved: z.record(
      z
        .object({
          market: MarketCodeSchema,
          url: z.string().url(),
          /** Of the file as written: a file with another hash has been replaced since. */
          sha256: z.string().regex(/^[0-9a-f]{64}$/),
        })
        .strict(),
    ),
    /** Cover URL → how often it has failed, and when last. Delete an entry to try it again. */
    failed: z.record(
      z
        .object({
          attempts: z.number().int().positive(),
          last: z.string().datetime(),
          error: z.string(),
        })
        .strict(),
    ),
  })
  .strict()
export type CoverLog = z.infer<typeof CoverLogSchema>

/** Days to wait after the first and the second failure. After the third, no more tries. */
const RETRY_AFTER_DAYS = [3, 10]

export const coverLogPath = (repoRoot: string, seasonId: string): string =>
  resolve(repoRoot, 'releases', seasonId, MARKETS_DIR, 'cover-log.json')

export async function loadCoverLog(repoRoot: string, seasonId: string): Promise<CoverLog> {
  const raw = await readText(coverLogPath(repoRoot, seasonId))
  return raw === null ? { saved: {}, failed: {} } : CoverLogSchema.parse(JSON.parse(raw))
}

export async function writeCoverLog(
  repoRoot: string,
  seasonId: string,
  log: CoverLog,
): Promise<void> {
  const path = coverLogPath(repoRoot, seasonId)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(CoverLogSchema.parse(log), null, 2)}\n`, 'utf8')
}

const day = (iso: string): number => Math.floor(Date.parse(iso) / 86_400_000)

/** Whether a cover may be tried now. Counted in whole days: the daily run's hour varies. */
export function isDue(failure: CoverLog['failed'][string] | undefined, now: string): boolean {
  if (!failure) return true
  const wait = RETRY_AFTER_DAYS[failure.attempts - 1]
  return wait !== undefined && day(now) - day(failure.last) >= wait
}

/** A copy of the record without one key. */
export const without = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

export const sha256 = (file: Buffer): string => createHash('sha256').update(file).digest('hex')

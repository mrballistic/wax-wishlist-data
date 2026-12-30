import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { z } from 'zod'

import type { Release } from '../types.js'

import { barcodeDigits, hasValidCheckDigit } from './gtin.js'

const UpcSchema = z
  .string()
  .refine(
    (s) => hasValidCheckDigit(s) && barcodeDigits(s) === s,
    'not a valid 12 or 13 digit barcode',
  )

/**
 * `releases/<season>/reviewed-barcodes.json` (optional): barcodes a person has
 * approved for releases whose official page has none, keyed by release id.
 * People hold these up to be scanned, so a wrong one is worse than none.
 *
 * - `barcodes`: used only while there is no official one.
 * - `withdrawn`: barcodes once approved here that proved wrong. They are taken
 *   out again wherever they were filled in. Move an entry here; deleting it
 *   leaves the barcode published.
 */
export const ReviewedBarcodesSchema = z
  .object({
    barcodes: z
      .record(
        z
          .object({
            upc: UpcSchema,
            /** The pressing it was read from: discogs.com/release/<this>. */
            discogsRelease: z.number().int().positive(),
            approvedBy: z.string().trim().min(1, 'needs the name of whoever approved it'),
            approvedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            note: z.string().optional(),
          })
          .strict(),
      )
      .default({}),
    withdrawn: z.record(z.array(UpcSchema).min(1)).default({}),
  })
  .strict()
  .superRefine(({ barcodes, withdrawn }, ctx) => {
    const owner = new Map<string, string>()
    for (const [id, { upc }] of Object.entries(barcodes)) {
      const other = owner.get(upc)
      if (other) ctx.addIssue({ code: 'custom', message: `${upc} is on both ${other} and ${id}` })
      owner.set(upc, id)
      if (withdrawn[id]?.includes(upc)) {
        ctx.addIssue({ code: 'custom', message: `${id}: ${upc} is both approved and withdrawn` })
      }
    }
  })
export type ReviewedBarcodes = z.infer<typeof ReviewedBarcodesSchema>

export const REVIEWED_BARCODES_FILE = 'reviewed-barcodes.json'

/** The season's reviewed barcodes; none when the file is absent. */
export async function loadReviewedBarcodes(
  repoRoot: string,
  seasonId: string,
): Promise<ReviewedBarcodes> {
  let raw: string
  try {
    raw = await readFile(resolve(repoRoot, 'releases', seasonId, REVIEWED_BARCODES_FILE), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { barcodes: {}, withdrawn: {} }
    throw err
  }
  return ReviewedBarcodesSchema.parse(JSON.parse(raw))
}

/**
 * Take reviewed (and withdrawn) barcodes off again. Run it before the official
 * pages are read: they fill only what is empty, so a barcode of ours left in
 * place would keep the official one out for good.
 */
export function clearReviewedBarcodes<T extends Pick<Release, 'id' | 'upc'>>(
  releases: T[],
  { barcodes, withdrawn }: ReviewedBarcodes,
): T[] {
  return releases.map((r) => {
    if (!r.upc) return r
    const ours = barcodes[r.id]?.upc === r.upc || withdrawn[r.id]?.includes(r.upc)
    // Null, not deleted: the field keeps its place, so putting it back is no change.
    return ours ? { ...r, upc: null } : r
  })
}

/** Fill in reviewed barcodes where there is no other. The same objects when nothing changes. */
export function applyReviewedBarcodes<T extends Pick<Release, 'id' | 'upc'>>(
  releases: T[],
  { barcodes }: ReviewedBarcodes,
): T[] {
  return releases.map((r) => {
    const reviewed = barcodes[r.id]
    return reviewed && !r.upc ? { ...r, upc: reviewed.upc } : r
  })
}

/** What is wrong with a season's reviewed barcodes, given everything published. */
export function checkReviewedBarcodes(
  { barcodes }: ReviewedBarcodes,
  season: Pick<Release, 'id'>[],
  everyRelease: { seasonId: string; id: string; upc?: string | null | undefined }[],
  seasonId: string,
): string[] {
  const ids = new Set(season.map((r) => r.id))
  return Object.entries(barcodes).flatMap(([id, { upc }]) => {
    if (!ids.has(id)) return [`${id} isn’t in releases.json`]
    const other = everyRelease.find(
      (r) => r.upc && barcodeDigits(r.upc) === upc && !(r.id === id && r.seasonId === seasonId),
    )
    return other ? [`${id}: ${upc} is already the barcode of ${other.id} (${other.seasonId})`] : []
  })
}

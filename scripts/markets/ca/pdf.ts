import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { TextItem } from 'pdfjs-dist/types/src/display/api.js'

import { CanadianListParseError } from './page.js'

export interface PdfRow {
  artist: string
  title: string
  label: string
  format: string
}
export interface PdfItem {
  s: string
  x: number
  y: number
}

const HEADERS = ['ARTIST', 'TITLE', 'LABEL', 'FORMAT'] as const
const COLUMN_SLOP = 3
/** Text this close in height is on one line: accents and other fonts sit a point or two off. */
const LINE_SLOP = 3
/** Lines inside a cell are 10pt apart in April's PDF. A section heading is further from the row above. */
const LINE_GAP = 12

type Columns = readonly [number, number, number, number]

/**
 * One page's rows. The two events' PDFs come from different programs, but both
 * are a table with these four headings, on the first page at least (`columns`
 * brings them to the later ones). A row starts where the title and the format
 * columns have text at the same height; lines just below it are wrapped cells.
 * Exported for tests.
 */
export function parsePdfPage(
  items: PdfItem[],
  columns: Columns | null,
): { rows: PdfRow[]; columns: Columns } {
  const heading = items.find((i) => i.s === HEADERS[0])
  const heads = HEADERS.map((name) =>
    items.find((i) => i.s === name && Math.abs(i.y - (heading?.y ?? NaN)) <= LINE_SLOP),
  )
  let body = items
  let at = columns
  if (heads.every((h) => h !== undefined)) {
    at = heads.map((h) => h.x) as unknown as Columns
    // PDF heights grow upwards.
    body = items.filter((i) => i.y < Math.min(...heads.map((h) => h.y)) - LINE_SLOP)
  }
  if (!at) throw new CanadianListParseError(`the PDF has no ${HEADERS.join('/')} heading`)
  const edges = at
  const column = (x: number): number => edges.filter((e) => x >= e - COLUMN_SLOP).length - 1

  const lines: { y: number; cells: [string[], string[], string[], string[]] }[] = []
  for (const i of [...body].sort((a, b) => b.y - a.y)) {
    const c = column(i.x)
    if (c < 0) continue
    let line = lines.at(-1)
    if (!line || line.y - i.y > LINE_SLOP) lines.push((line = { y: i.y, cells: [[], [], [], []] }))
    line.cells[c as 0 | 1 | 2 | 3].push(i.s)
  }

  const rows: string[][] = []
  let last = Infinity
  for (const { y, cells } of lines) {
    const text = cells.map((c) => c.join(' '))
    if (text[1] && text[3]) rows.push(text)
    else {
      const row = last - y <= LINE_GAP ? rows.at(-1) : undefined
      if (!row) continue
      for (const [c, s] of text.entries()) if (s) row[c] = `${row[c] ?? ''} ${s}`.trim()
    }
    last = y
  }
  return {
    rows: rows.map(([artist = '', title = '', label = '', format = '']) => ({
      artist,
      title,
      label,
      format,
    })),
    columns: at,
  }
}

/** The list as its PDF prints it: the only place that names the labels. */
export async function parsePdf(pdf: Buffer): Promise<PdfRow[]> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise
  const rows: PdfRow[] = []
  let columns: Columns | null = null
  for (let p = 1; p <= doc.numPages; p++) {
    const content = await (await doc.getPage(p)).getTextContent()
    const items = content.items
      .filter((it): it is TextItem => 'str' in it && it.str.trim() !== '')
      .map((it) => ({
        s: it.str.trim(),
        x: it.transform[4] as number,
        y: it.transform[5] as number,
      }))
      .sort((a, b) => a.x - b.x)
    const page = parsePdfPage(items, columns)
    columns = page.columns
    rows.push(...page.rows)
  }
  if (rows.length === 0) throw new CanadianListParseError('the PDF has no rows')
  return rows
}

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import {
  createDiscogsClient,
  DiscogsAuthError,
  type DiscogsClient,
  type DiscogsRelease,
} from './barcodes/client.js'
import { barcodeDigits } from './barcodes/gtin.js'
import { type Candidate, isPlausible, judge, type JudgedCandidate } from './barcodes/judge.js'
import { stripEditionSuffix } from './title-variants.js'
import { type Release, ReleaseListSchema } from './types.js'

/** Full looks per release. With more to look at, nothing is accepted. */
const MAX_LOOKS = 20
/** Candidates kept in the report. */
const MAX_SHOWN = 5

export interface Finding {
  seasonId: string
  id: string
  artist: string
  title: string
  format: string
  label: string
  lists: string[]
  candidates: JudgedCandidate[]
  /** A lookup that failed, or results left unseen. */
  incomplete: string | null
}

const message = (err: unknown): string => (err instanceof Error ? err.message : JSON.stringify(err))

/** A release's labels with their parents and grandparents, asked for once each. */
function labelNames(client: DiscogsClient): (r: DiscogsRelease) => Promise<string[]> {
  const parents = new Map<number, Promise<{ id: number; name: string } | undefined>>()
  const parentOf = (id: number): Promise<{ id: number; name: string } | undefined> => {
    const known = parents.get(id) ?? client.label(id).then((l) => l.parent_label)
    parents.set(id, known)
    return known
  }
  return async (r) => {
    const names: string[] = []
    for (const label of r.labels ?? []) {
      names.push(label.name)
      let at = label.id
      for (let up = 0; at !== undefined && up < 2; up++) {
        const parent = await parentOf(at)
        if (parent) names.push(parent.name)
        at = parent?.id
      }
    }
    return [...new Set(names)]
  }
}

async function findOne(
  ours: Release,
  seasonId: string,
  season: Release[],
  taken: ReadonlyMap<string, string>,
  client: DiscogsClient,
  labels: (r: DiscogsRelease) => Promise<string[]>,
): Promise<Pick<Finding, 'candidates' | 'incomplete'>> {
  const year = seasonId.slice(0, 4)
  const short = stripEditionSuffix(ours.title) ?? ours.title
  const problems: string[] = []
  const candidates: Candidate[] = []
  try {
    // By fields, which is exact, and as words, which finds what is spelled another way.
    const pages = [
      await client.search({ artist: ours.artist, release_title: short, year }),
      await client.search({ q: `${ours.artist} ${short}`, year }),
    ]
    if (pages.some((p) => p.total > p.results.length)) {
      problems.push('there were more search results than one page')
    }
    const hits = new Map(pages.flatMap((p) => p.results).map((h) => [h.id, h]))
    const worth = [...hits.values()].filter((h) => isPlausible(ours, h.title))
    if (worth.length > MAX_LOOKS)
      problems.push(`only ${MAX_LOOKS} of ${worth.length} results were read`)
    for (const { id } of worth.slice(0, MAX_LOOKS)) {
      const release = await client.release(id)
      candidates.push({ release, labels: await labels(release) })
    }
  } catch (err) {
    if (err instanceof DiscogsAuthError) throw err
    problems.push(`a request failed: ${message(err)}`)
  }

  const surroundings = { seasonId, season, taken }
  const incomplete = problems.length > 0 ? problems.join('; ') : null
  const judged = judge(ours, candidates, { ...surroundings, incomplete })
  const best = judged.find((c) => c.accepted)
  if (!best?.barcode) return { candidates: judged, incomplete }

  // Last, the other way round: what else does Discogs have under this barcode?
  try {
    const { results, total } = await client.search({ barcode: best.barcode })
    const others = results.filter((h) => !isPlausible(ours, h.title))
    const odd = total > results.length || others.length > 0
    best.checks.push({
      name: 'barcode used once',
      verdict: odd ? 'no' : 'yes',
      why: odd
        ? `also on: ${others.map((h) => h.title).join('; ') || 'too many to read'}`
        : 'on this title only',
    })
    best.accepted = !odd
  } catch (err) {
    if (err instanceof DiscogsAuthError) throw err
    best.checks.push({ name: 'barcode used once', verdict: 'unknown', why: message(err) })
    best.accepted = false
  }
  return { candidates: judged, incomplete }
}

/** Look for a barcode for every release of these seasons that has none. Changes nothing. */
export async function findBarcodes(
  opts: { repoRoot: string; seasons?: string[] | undefined },
  client: DiscogsClient,
  log: (line: string) => void = console.log,
): Promise<Finding[]> {
  const root = resolve(opts.repoRoot, 'releases')
  const all = new Map<string, Release[]>()
  for (const { name } of (await readdir(root, { withFileTypes: true })).filter((e) =>
    e.isDirectory(),
  )) {
    const raw = await readFile(join(root, name, 'releases.json'), 'utf8')
    all.set(name, ReleaseListSchema.parse(JSON.parse(raw)))
  }
  const seasons = opts.seasons ?? [...all.keys()].sort()
  const taken = new Map<string, string>()
  for (const r of [...all.values()].flat()) if (r.upc) taken.set(barcodeDigits(r.upc), r.id)

  const labels = labelNames(client)
  const findings: Finding[] = []
  for (const seasonId of seasons) {
    const season = all.get(seasonId)
    if (!season) throw new Error(`No season "${seasonId}"`)
    const missing = season.filter((r) => !r.upc)
    log(`${seasonId}: ${missing.length} releases have no barcode`)
    for (const ours of missing) {
      const found = await findOne(ours, seasonId, season, taken, client, labels)
      const { id, artist, title, format, label } = ours
      findings.push({
        seasonId,
        id,
        artist,
        title,
        format,
        label,
        lists: ours.regions ?? ['us'],
        ...found,
      })
    }
  }

  // One barcode for two of our releases is wrong for one of them at least.
  const claims = new Map<string, JudgedCandidate[]>()
  for (const c of findings.flatMap((f) => f.candidates).filter((x) => x.accepted)) {
    claims.set(c.barcode ?? '', [...(claims.get(c.barcode ?? '') ?? []), c])
  }
  for (const claim of claims.values()) {
    if (claim.length < 2) continue
    for (const c of claim) {
      c.accepted = false
      c.checks.push({
        name: 'ours alone',
        verdict: 'no',
        why: 'it was found for another release here too',
      })
    }
  }
  return findings
}

const cell = (s: string | number | null): string =>
  String(s ?? '—')
    .replace(/\s+/g, ' ')
    .replace(/[\\|`*_[\]<>@]/g, (c) => `\\${c}`)

export function formatReport(findings: Finding[]): string {
  const accepted = findings.filter((f) => f.candidates.some((c) => c.accepted))
  const suggested = findings.filter((f) => !accepted.includes(f) && f.candidates.length > 0)
  const none = findings.filter((f) => f.candidates.length === 0)
  const mark = { yes: 'for', no: 'against', unknown: 'not shown' }
  const block = (f: Finding): string[] => [
    `### ${cell(f.artist)}: ${cell(f.title)}`,
    '',
    `\`${f.id}\`, ${f.seasonId}. ${cell(f.format)}, ${cell(f.label)}, ${f.lists.join(' and ').toUpperCase()} list.`,
    ...(f.incomplete ? ['', `Not everything was seen: ${cell(f.incomplete)}.`] : []),
    '',
    ...f.candidates.slice(0, MAX_SHOWN).flatMap((c) => [
      `- **${c.accepted ? 'Accepted' : 'Suggested only'}: ${cell(c.barcode ?? 'no single barcode')}** ` +
        `${c.url}  `,
      `  ${cell(c.artist)}: ${cell(c.title)}. ${cell(c.year)}, ${cell(c.country)}, ${cell(c.format)}, ` +
        `${cell(c.label)}, ${cell(c.catalogNumber)}`,
      ...(['no', 'unknown', 'yes'] as const).flatMap((v) => {
        const checks = c.checks.filter((k) => k.verdict === v)
        return checks.length === 0
          ? []
          : [`  - ${mark[v]}: ${checks.map((k) => `${k.name} (${cell(k.why)})`).join('; ')}`]
      }),
    ]),
    ...(f.candidates.length > MAX_SHOWN
      ? [`- and ${f.candidates.length - MAX_SHOWN} more in report.json`]
      : []),
    '',
  ]
  return [
    '# Barcodes found',
    '',
    `${findings.length} releases without a barcode: ${accepted.length} with one that fits in every way, ` +
      `${suggested.length} with suggestions only, ${none.length} with nothing.`,
    '',
    'Nothing is published from this. A person checks each one, opens its page, and adds it to `reviewed-barcodes.json`.',
    '',
    ...(accepted.length > 0 ? ['## Fits in every way', '', ...accepted.flatMap(block)] : []),
    ...(suggested.length > 0 ? ['## Suggestions only', '', ...suggested.flatMap(block)] : []),
    ...(none.length > 0
      ? [
          '## Nothing found',
          '',
          ...none.map(
            (f) =>
              `- ${cell(f.artist)}: ${cell(f.title)} (${f.seasonId})${f.incomplete ? `: ${cell(f.incomplete)}` : ''}`,
          ),
          '',
        ]
      : []),
  ].join('\n')
}

/**
 * The accepted ones in the shape of a season's reviewed-barcodes.json. Who
 * approved it is left empty, which the schema refuses until somebody has.
 */
export function draftFor(findings: Finding[], seasonId: string): unknown {
  const barcodes = findings.flatMap((f) => {
    const c = f.seasonId === seasonId ? f.candidates.find((x) => x.accepted) : undefined
    return c
      ? [[f.id, { upc: c.barcode, discogsRelease: c.id, approvedBy: '', approvedOn: '' }]]
      : []
  })
  return { barcodes: Object.fromEntries(barcodes) }
}

const USAGE = 'Usage: pnpm tsx scripts/find-barcodes.ts --out=<folder> [<season-id> …]'

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const out = argv.find((a) => a.startsWith('--out='))?.slice('--out='.length)
  const seasons = argv.filter((a) => !a.startsWith('--'))
  const [key, secret] = [
    process.env['DISCOGS_CONSUMER_KEY'],
    process.env['DISCOGS_CONSUMER_SECRET'],
  ]
  if (!out || !key || !secret) {
    console.error(`${USAGE}\nNeeds DISCOGS_CONSUMER_KEY and DISCOGS_CONSUMER_SECRET.`)
    process.exit(1)
    return
  }
  const findings = await findBarcodes(
    { repoRoot: process.cwd(), seasons: seasons.length > 0 ? seasons : undefined },
    createDiscogsClient({ key, secret }),
  )
  const dir = resolve(out)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'report.md'), formatReport(findings), 'utf8')
  await writeFile(join(dir, 'report.json'), `${JSON.stringify(findings, null, 2)}\n`, 'utf8')
  for (const seasonId of new Set(findings.map((f) => f.seasonId))) {
    const draft = `${JSON.stringify(draftFor(findings, seasonId), null, 2)}\n`
    await writeFile(join(dir, `${seasonId}-draft.json`), draft, 'utf8')
  }
  const accepted = findings.filter((f) => f.candidates.some((c) => c.accepted)).length
  const incomplete = findings.filter((f) => f.incomplete).length
  console.log(
    `${findings.length} looked up, ${accepted} fit in every way, ${incomplete} not seen in full`,
  )
}

function isInvokedAsCli(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  if (entry.includes('vitest') || entry.includes('node_modules')) return false
  return entry.endsWith('find-barcodes.ts') || entry.endsWith('find-barcodes.js')
}

if (isInvokedAsCli()) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exit(1)
  })
}

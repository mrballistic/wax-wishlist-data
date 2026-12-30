import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { REPO_ROOT } from './helpers/releases.js'

const DIR = join(REPO_ROOT, '.github/workflows')
const workflows = readdirSync(DIR).map((name) => ({
  name,
  text: readFileSync(join(DIR, name), 'utf8'),
}))
const jobs = (text: string): string[] => (text.split(/^jobs:\n/m)[1] ?? '').split(/^ {2}(?=\w)/m)

describe('workflows that commit data', () => {
  // A group holds one running and one waiting run, and a third cancels the
  // waiting one. With two schedules, a third can only be tomorrow's.
  it('has at most two scheduled workflows in a concurrency group', () => {
    const scheduled = new Map<string, string[]>()
    for (const { name, text } of workflows) {
      const group = /^ {2}group: (\S+)$/m.exec(text)?.[1]
      if (!group || !/^ {2}schedule:$/m.test(text)) continue
      scheduled.set(group, [...(scheduled.get(group) ?? []), name])
    }
    expect(scheduled.get('refresh-art')).toEqual(['refresh-art.yml', 'watch-uk.yml'])
    for (const names of scheduled.values()) expect(names.length).toBeLessThanOrEqual(2)
  })

  it('starts every job that can push from the tip of its branch', () => {
    const pushing = workflows.flatMap(({ name, text }) =>
      jobs(text)
        .filter((job) => job.includes('contents: write'))
        .map((job) => ({ name, job })),
    )
    expect(pushing.length).toBeGreaterThanOrEqual(9)
    for (const { name, job } of pushing) {
      expect(job, name).toMatch(
        /actions\/checkout@v\d+\n(?: +#.*\n)* +with:\n(?: +#.*\n)* +ref: \$\{\{ github\.ref \}\}\n/,
      )
    }
  })

  it('runs the markets job after the UK job, whatever became of it, and can’t fail the run', () => {
    const text = workflows.find((w) => w.name === 'watch-uk.yml')?.text ?? ''
    const markets = jobs(text).find((job) => job.startsWith('markets:')) ?? ''
    expect(markets).toMatch(/^ {4}needs: watch$/m)
    expect(markets).toMatch(/^ {4}if: \$\{\{ !cancelled\(\) && vars\.WATCH_MARKETS != 'off' \}\}$/m)
    expect(markets).toMatch(/^ {4}continue-on-error: true$/m)
    // Canada's own switch reaches both scripts, which leave its site alone without it.
    for (const script of ['watch-markets', 'fill-markets']) {
      expect(markets).toMatch(
        new RegExp(
          `^ {10}WATCH_CANADA: \\$\\{\\{ vars\\.WATCH_CANADA \\}\\}\\n {8}run: pnpm tsx scripts/${script}\\.ts`,
          'm',
        ),
      )
    }
    const byHand = workflows.find((w) => w.name === 'ingest-market.yml')?.text ?? ''
    expect(byHand).toMatch(/^ {6}WATCH_CANADA: \$\{\{ vars\.WATCH_CANADA \}\}$/m)
  })
})

describe('find-barcodes', () => {
  const text = workflows.find((w) => w.name === 'find-barcodes.yml')?.text ?? ''

  it('is started by hand, can write nothing, and gives the key to one step', () => {
    expect(/^on:\n((?: .*\n|\n)+)/m.exec(text)?.[1]).toMatch(/^ {2}workflow_dispatch:/)
    expect(text).not.toMatch(/schedule:|push:|pull_request|: write/)
    expect(text).toMatch(/^permissions:\n {2}contents: read\n\n/m)
    expect(text).toMatch(/persist-credentials: false/)
    expect(text).not.toMatch(/git (?:commit|push)|gh /)
    const steps = text.split(/^ {6}- /m)
    const withKey = steps.filter((s) => s.includes('secrets.'))
    expect(withKey).toHaveLength(1)
    expect(withKey[0]).toMatch(/^name: Look for barcodes\n/)
  })
})

import { cp, mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A temp repo holding one season's JSON (no art) and the season registers,
 * copied byte for byte from `root` (the repo itself or tests/fixtures/data).
 */
export async function copySeason(root: string, seasonId: string): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), 'wwd-markets-'))
  const from = join(root, 'releases', seasonId)
  const to = join(repo, 'releases', seasonId)
  await mkdir(to, { recursive: true })
  await cp(from, to, {
    recursive: true,
    filter: (src) => !src.startsWith(join(from, 'art')) || src.endsWith('.json'),
  })
  for (const f of ['current.json', 'seasons.json']) await cp(join(root, f), join(repo, f))
  return repo
}

/** Every file under `dir`, as relative path → contents. */
export async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue
    const path = join(e.parentPath, e.name)
    out[path.slice(dir.length + 1)] = await readFile(path, 'utf8')
  }
  return out
}

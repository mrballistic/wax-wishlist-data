const API = 'https://api.github.com'
const MAX_BODY = 60_000

export const BUCKET_ISSUE_TITLE = 'watch-rsd: bucket unreachable'

export function etagShort(etag: string): string {
  return etag.replace(/"/g, '').slice(0, 8)
}

export function seasonIssuePrefix(seasonId: string): string {
  return `watch-rsd: could not publish ${seasonId} (`
}

export function failureIssueTitle(seasonId: string, etag: string): string {
  return `${seasonIssuePrefix(seasonId)}${etagShort(etag)})`
}

/** Deliberately outside `seasonIssuePrefix`, so a successful publish never closes it. */
export function incompleteIssueTitle(seasonId: string, etag: string): string {
  return `watch-rsd: ${seasonId} published without incomplete rows (${etagShort(etag)})`
}

/**
 * Text for a public issue with nothing live in it. Bodies quote what other
 * people's lists and pages say, and an unescaped `@name`, link or `#12` there
 * would notify a stranger, promote a site or touch another issue. A zero-width
 * space breaks each of them, in a code block or out of one, and reads the same.
 * Breaking `@` and `://` covers bare emails, `mailto:`, `owner/repo@sha` and every
 * URL scheme. A bare commit hash is left: it can only link to this repo's own.
 */
export function inert(body: string): string {
  return body
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/@/g, '@\u200b')
    // `&#64;name` is a mention too.
    .replace(/&(?=#|\w+;)/g, '&\u200b')
    .replace(/:(?=\/\/)/g, ':\u200b')
    .replace(/(www)\./gi, '$1\u200b.')
    .replace(/\](?=[([:])/g, ']\u200b')
    .replace(/#(?=\d)/g, '#\u200b')
    // `GH\\-12` prints as GH-12.
    .replace(/(GH)(?=\\?-\d)/gi, '$1\u200b')
    // The gate's report folds its diff away with these.
    .replace(/<(?!\/?(?:details|summary)>)/g, '<\u200b')
}

export interface IssueClient {
  /** Open an issue unless an open one already has this exact title. */
  ensure(title: string, body: string): Promise<void>
  /** Comment on and close open issues with this exact title. */
  close(title: string, comment: string): Promise<void>
  /** Comment on and close open issues whose title starts with `prefix`. */
  closeByPrefix(prefix: string, comment: string): Promise<void>
}

/** For dry runs: no issue side effects. */
export const noopIssueClient: IssueClient = {
  async ensure() {},
  async close() {},
  async closeByPrefix() {},
}

interface OpenIssue {
  number: number
  title: string
  pull_request?: unknown
}

export interface GitHubIssueOptions {
  token: string
  /** owner/name, e.g. GITHUB_REPOSITORY. */
  repo: string
  fetchImpl?: typeof fetch
}

export function createGitHubIssueClient(opts: GitHubIssueOptions): IssueClient {
  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    // Resolved per call, not at creation: msw patches global fetch after module load.
    const fetchImpl = opts.fetchImpl ?? fetch
    const res = await fetchImpl(`${API}/repos/${opts.repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${opts.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'wax-wishlist-data/watch-rsd',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (!res.ok) {
      throw new Error(`GitHub ${method} ${path} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
    }
    return res.json()
  }

  async function openIssues(): Promise<OpenIssue[]> {
    const all: OpenIssue[] = []
    for (let page = 1; page <= 20; page++) {
      const batch = (await call('GET', `/issues?state=open&per_page=100&page=${page}`)) as OpenIssue[]
      all.push(...batch.filter((i) => !i.pull_request))
      if (batch.length < 100) break
    }
    return all
  }

  async function closeWhere(match: (title: string) => boolean, comment: string): Promise<void> {
    for (const issue of (await openIssues()).filter((i) => match(i.title))) {
      await call('POST', `/issues/${issue.number}/comments`, { body: inert(comment) })
      await call('PATCH', `/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' })
    }
  }

  return {
    async ensure(title, body) {
      if ((await openIssues()).some((i) => i.title === title)) return
      const safe = inert(body)
      const trimmed = safe.length > MAX_BODY ? `${safe.slice(0, MAX_BODY)}\n\n…(truncated)` : safe
      await call('POST', '/issues', { title, body: trimmed })
    },
    close: (title, comment) => closeWhere((t) => t === title, comment),
    closeByPrefix: (prefix, comment) => closeWhere((t) => t.startsWith(prefix), comment),
  }
}

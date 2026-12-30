/**
 * Sites only to be asked for anything while a repository variable is `on`.
 * `fetchList` checks here, so it holds for lists, PDFs and covers alike, from
 * whichever script.
 */
const SITE_SWITCHES: Record<string, string> = { 'recordstoredaycanada.ca': 'WATCH_CANADA' }

export type Env = Record<string, string | undefined>

export const isOn = (name: string, env: Env = process.env): boolean => env[name] === 'on'

/** Throws when the site's switch isn't on. */
export function assertMayFetch(url: string, env: Env = process.env): void {
  const host = new URL(url).hostname.replace(/\.$/, '')
  for (const [site, name] of Object.entries(SITE_SWITCHES)) {
    if ((host === site || host.endsWith(`.${site}`)) && !isOn(name, env)) {
      throw new Error(`not fetching ${url}: ${name} isn’t "on"`)
    }
  }
}

import type { MarketAdapter } from './adapter.js'
import { canada } from './ca/index.js'
import { germany } from './de/index.js'

/** Every extra market the pipeline can fetch, by code. A new market is one line here plus markets.json. */
export const ADAPTERS: readonly MarketAdapter[] = [canada, germany]

export function adapterFor(code: string): MarketAdapter {
  const adapter = ADAPTERS.find((a) => a.code === code)
  if (!adapter) {
    throw new Error(
      `No adapter for market "${code}" (have: ${ADAPTERS.map((a) => a.code).join(', ')})`,
    )
  }
  return adapter
}

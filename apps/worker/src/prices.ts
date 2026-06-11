import { WORKER } from '@autopilot/core'

// CoinGecko free API with a 60s cache and exponential backoff on 429.
const cache = new Map<string, { price: number; at: number }>()
let backoffUntil = 0
let backoffMs = 60_000

export async function getPrices(coingeckoIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const now = Date.now()
  const stale: string[] = []
  for (const id of coingeckoIds) {
    const hit = cache.get(id)
    if (hit && now - hit.at < WORKER.priceCacheMs) out.set(id, hit.price)
    else stale.push(id)
  }
  if (stale.length === 0 || now < backoffUntil) {
    // serve whatever cached values exist (possibly stale during backoff)
    for (const id of stale) {
      const hit = cache.get(id)
      if (hit) out.set(id, hit.price)
    }
    return out
  }

  try {
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${stale.join(',')}&vs_currencies=usd`
    const res = await fetch(url, { headers: { accept: 'application/json' } })
    if (res.status === 429) {
      backoffUntil = now + backoffMs
      backoffMs = Math.min(backoffMs * 2, 15 * 60_000)
      console.warn(`[prices] CoinGecko 429 — backing off until ${new Date(backoffUntil).toISOString()}`)
    } else if (res.ok) {
      backoffMs = 60_000
      const json: any = await res.json()
      for (const id of stale) {
        const price = json[id]?.usd
        if (typeof price === 'number') {
          cache.set(id, { price, at: now })
          out.set(id, price)
        }
      }
    } else {
      console.warn(`[prices] CoinGecko HTTP ${res.status}`)
    }
  } catch (e) {
    console.warn('[prices] fetch failed:', e)
  }
  // fill gaps from stale cache
  for (const id of coingeckoIds) {
    if (!out.has(id)) {
      const hit = cache.get(id)
      if (hit) out.set(id, hit.price)
    }
  }
  return out
}

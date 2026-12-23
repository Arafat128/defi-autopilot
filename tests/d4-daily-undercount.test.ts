// W1 regression: D-4 daily cap undercount when executed rows without a
// reservation (pre-upgrade rows or executed policy_set rows) coexist with
// in-flight reservations. Fails on 227d758, passes with the usedSlots fix.
import { afterEach, describe, expect, it } from 'vitest'
import { prisma, reserveDailyTxSlot, dailyTxCount, DailyLimitExceededError } from '@autopilot/core'

async function executedRows(n: number, type = 'send') {
  for (let i = 0; i < n; i++) {
    await prisma.action.create({ data: { type, status: 'executed', chainId: 1, summary: 'legacy', usdValue: 1 } })
  }
}

describe('W1 D-4: daily cap with unreserved executed rows', () => {
  afterEach(async () => {
    await prisma.dailyTxReservation.deleteMany()
    await prisma.action.deleteMany()
  })

  it('legacy executed rows + concurrent reservations never exceed the cap', async () => {
    const max = 5
    await executedRows(4) // 4 used, 1 slot left
    const res = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => reserveDailyTxSlot(`w1-${i}`, max)))
    const granted = res.filter((r) => r.status === 'fulfilled').length
    expect(granted).toBe(1)
    expect(await dailyTxCount()).toBe(5)
  })

  it('executed policy_set rows + concurrent reservations never exceed the cap', async () => {
    const max = 3
    await executedRows(2, 'policy_set')
    const res = await Promise.allSettled(Array.from({ length: 3 }, (_, i) => reserveDailyTxSlot(`w1p-${i}`, max)))
    expect(res.filter((r) => r.status === 'fulfilled').length).toBe(1)
  })

  it('control: successful reserved sends are not double counted', async () => {
    const max = 3
    for (let i = 0; i < 2; i++) {
      const a = await prisma.action.create({ data: { type: 'send', status: 'executed', chainId: 1, summary: 'new', usdValue: 1 } })
      await reserveDailyTxSlot(a.id, 10)
    }
    expect(await dailyTxCount()).toBe(2)
    await expect(reserveDailyTxSlot('w1-c', max)).resolves.toBeUndefined()
    await expect(reserveDailyTxSlot('w1-d', max)).rejects.toBeInstanceOf(DailyLimitExceededError)
  })

  it('control: legacy rows at the cap still block', async () => {
    await executedRows(2)
    await expect(reserveDailyTxSlot('w1-e', 2)).rejects.toBeInstanceOf(DailyLimitExceededError)
  })
})

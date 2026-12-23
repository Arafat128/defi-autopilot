import { afterEach, describe, expect, it } from 'vitest'
import { prisma, reserveDailyTxSlot, releaseDailyTxSlot, DailyLimitExceededError } from '@autopilot/core'

describe('D-4 atomic daily tx counter', () => {
  afterEach(async () => {
    await prisma.dailyTxReservation.deleteMany()
    await prisma.action.deleteMany()
  })

  it('lets only `max` concurrent reservers succeed', async () => {
    const max = 5
    const attempts = 20
    const results = await Promise.allSettled(
      Array.from({ length: attempts }, (_, i) => reserveDailyTxSlot(`concurrent-${i}`, max))
    )
    const ok = results.filter((r) => r.status === 'fulfilled').length
    const denied = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof DailyLimitExceededError
    ).length
    expect(ok).toBe(max)
    expect(denied).toBe(attempts - max)
    expect(await prisma.dailyTxReservation.count()).toBe(max)
  })

  it('releases a slot so a later reservation can proceed', async () => {
    await reserveDailyTxSlot('keep-1', 1)
    await expect(reserveDailyTxSlot('keep-2', 1)).rejects.toBeInstanceOf(DailyLimitExceededError)
    await releaseDailyTxSlot('keep-1')
    await expect(reserveDailyTxSlot('keep-2', 1)).resolves.toBeUndefined()
  })

  it('counts legacy executed actions toward the cap', async () => {
    await prisma.action.create({
      data: {
        type: 'send',
        status: 'executed',
        chainId: 11155111,
        summary: 'legacy executed',
        usdValue: 1,
      },
    })
    await expect(reserveDailyTxSlot('after-legacy', 1)).rejects.toBeInstanceOf(DailyLimitExceededError)
  })
})

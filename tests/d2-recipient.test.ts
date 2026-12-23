import { afterEach, describe, expect, it } from 'vitest'
import { APP_LIMITS, allowAnyRecipient, isRecipientAllowed, recipientWhitelist } from '@autopilot/core'

const RECIPIENT = '0x2222222222222222222222222222222222222222'
const OTHER = '0x3333333333333333333333333333333333333333'

describe('D-2 recipient whitelist fail-closed', () => {
  afterEach(() => {
    delete process.env.ALLOW_ANY_RECIPIENT
    delete process.env.RECIPIENT_WHITELIST
    APP_LIMITS.recipientWhitelist = []
  })

  it('defaults to an empty whitelist', () => {
    expect(APP_LIMITS.recipientWhitelist).toEqual([])
    expect(recipientWhitelist()).toEqual([])
  })

  it('rejects every recipient when the whitelist is empty and ALLOW_ANY_RECIPIENT is unset', () => {
    expect(allowAnyRecipient()).toBe(false)
    expect(isRecipientAllowed(RECIPIENT)).toBe(false)
    expect(isRecipientAllowed(OTHER)).toBe(false)
  })

  it('does not treat ALLOW_ANY_RECIPIENT=1 or TRUE-ish typos as opt-in', () => {
    process.env.ALLOW_ANY_RECIPIENT = '1'
    expect(isRecipientAllowed(RECIPIENT)).toBe(false)
    process.env.ALLOW_ANY_RECIPIENT = 'yes'
    expect(isRecipientAllowed(RECIPIENT)).toBe(false)
  })

  it('allows any recipient only with explicit ALLOW_ANY_RECIPIENT=true', () => {
    process.env.ALLOW_ANY_RECIPIENT = 'true'
    expect(allowAnyRecipient()).toBe(true)
    expect(isRecipientAllowed(RECIPIENT)).toBe(true)
  })

  it('enforces a non-empty whitelist even if ALLOW_ANY_RECIPIENT=true', () => {
    process.env.ALLOW_ANY_RECIPIENT = 'true'
    process.env.RECIPIENT_WHITELIST = RECIPIENT
    expect(isRecipientAllowed(RECIPIENT)).toBe(true)
    expect(isRecipientAllowed(RECIPIENT.toUpperCase().replace('0X', '0x'))).toBe(true)
    expect(isRecipientAllowed(OTHER)).toBe(false)
  })

  it('reads RECIPIENT_WHITELIST from the environment', () => {
    process.env.RECIPIENT_WHITELIST = `${RECIPIENT}, ${OTHER}`
    expect(isRecipientAllowed(RECIPIENT)).toBe(true)
    expect(isRecipientAllowed(OTHER)).toBe(true)
    expect(isRecipientAllowed('0x4444444444444444444444444444444444444444')).toBe(false)
  })
})

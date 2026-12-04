import { describe, expect, it } from 'vitest'
import {
  detectExtraIntent,
  extractLocation,
  fallbackReply,
  greetingReply,
  isEmergency,
  isHinglishProblem,
  pickVariant,
  replyForExtraIntent,
} from '../../src/server/services/whatsapp/bot-intents'

describe('extractLocation', () => {
  it('splits issue and location from one message', () => {
    expect(extractLocation('AC not working in Block A Room 102')).toEqual({
      issue: 'AC not working',
      location: 'Block A Room 102',
    })
    expect(extractLocation('Water leakage near hostel gate')?.location).toBe('Hostel gate')
    expect(extractLocation('lift stuck at Tower B, Floor 3')?.location).toMatch(/^Tower B/i)
  })

  it('returns null when no place is given', () => {
    expect(extractLocation('The water supply is not working')).toBeNull()
    expect(extractLocation('wifi is very slow')).toBeNull()
  })
})

describe('Hinglish / Hindi complaints', () => {
  it.each(['pani nahi aa raha hai', 'bijli nahi hai block b me', 'fan kharab hai', 'लाइट खराब है', 'mujhe shikayat karni hai'])(
    'detects %s',
    (t) => expect(isHinglishProblem(t)).toBe(true),
  )
  it('does not flag ordinary text', () => {
    expect(isHinglishProblem('thank you so much')).toBe(false)
    expect(isHinglishProblem('what is the water timing')).toBe(false)
  })
})

describe('emergency detection', () => {
  it('flags danger words', () => {
    expect(isEmergency('there is smoke from the switch board')).toBe(true)
    expect(isEmergency('someone got an electric shock')).toBe(true)
  })
  it('ignores normal complaints', () => {
    expect(isEmergency('fan is not working')).toBe(false)
  })
})

describe('extra intents answer the actual question', () => {
  it('maps messages to different intents', () => {
    expect(detectExtraIntent('are you a bot?')).toBe('IDENTITY')
    expect(detectExtraIntent('I want to talk to a human')).toBe('HUMAN')
    expect(detectExtraIntent('what are your working hours')).toBe('HOURS')
    expect(detectExtraIntent('nobody responded to me, this is unacceptable')).toBe('ANGRY')
    expect(detectExtraIntent('where is my complaint')).toBe('WHERE_IS_MY_COMPLAINT')
    expect(detectExtraIntent('thanks a lot for the help')).toBe('THANKS_FOR_HELP')
  })
  it('does not hijack real complaints', () => {
    expect(detectExtraIntent('still no water in block a')).toBeNull()
    expect(detectExtraIntent('AC not working in room 5')).toBeNull()
  })
  it('different intents never produce the same reply', () => {
    const replies = new Set(
      (['IDENTITY', 'HUMAN', 'HOURS', 'CONTACT', 'ANGRY', 'WHERE_IS_MY_COMPLAINT'] as const).map((i) =>
        replyForExtraIntent(i, 'x'),
      ),
    )
    expect(replies.size).toBe(6)
  })
})

describe('reply variety', () => {
  it('is deterministic for the same seed (safe for webhook retries)', () => {
    expect(pickVariant(['a', 'b', 'c'], 'seed-1')).toBe(pickVariant(['a', 'b', 'c'], 'seed-1'))
  })
  it('fallback quotes what the customer said', () => {
    expect(fallbackReply('purple monkey', 's')).toContain('purple monkey')
    expect(fallbackReply('banana', 's')).not.toBe(fallbackReply('apple', 's'))
  })
  it('every greeting variant starts with Hello (integration contract)', () => {
    for (let i = 0; i < 40; i++) expect(greetingReply('', `seed-${i}`)).toMatch(/^Hello/)
  })
  it('greeting uses the name', () => {
    expect(greetingReply('Rahul', 's')).toContain('Rahul')
  })
})

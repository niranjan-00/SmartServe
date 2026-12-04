import { describe, expect, it } from 'vitest'
import { dayKey, normalizeTzOffset, startOfLocalDay } from '@/server/services/dates'

describe('dashboard day buckets', () => {
  // 2026-12-04 20:00 UTC is already 2026-12-05 01:30 in India (JS offset -330)
  const now = new Date('2026-12-04T20:00:00Z')

  it('buckets a timestamp into the viewer\'s calendar day', () => {
    expect(dayKey(now, -330)).toBe('2026-12-05')
    expect(dayKey(now, 0)).toBe('2026-12-04')
    expect(dayKey(now, 480)).toBe('2026-12-04')
  })

  it('starts "today" at the viewer\'s local midnight', () => {
    expect(startOfLocalDay(now, -330).toISOString()).toBe('2026-12-04T18:30:00.000Z')
    expect(startOfLocalDay(now, 0).toISOString()).toBe('2026-12-04T00:00:00.000Z')
    expect(startOfLocalDay(now, 480).toISOString()).toBe('2026-12-04T08:00:00.000Z')
  })

  it('ignores invalid timezone offsets', () => {
    expect(normalizeTzOffset('abc')).toBe(0)
    expect(normalizeTzOffset('99999')).toBe(0)
    expect(normalizeTzOffset('-330')).toBe(-330)
    expect(normalizeTzOffset(null)).toBe(0)
  })
})

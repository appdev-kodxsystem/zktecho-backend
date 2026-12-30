import { describe, expect, it } from 'vitest'
import { derivePunches } from '../src/services/punchBuilder.js'

const never = () => null
const overnight = () => 1500 // shift ends 1:00 AM the next day

describe('derivePunches', () => {
  it('uses the first scan as check-in and the last as check-out', () => {
    const out = derivePunches(
      [{ date: '2026-05-04', minutes: 540 }, { date: '2026-05-04', minutes: 780 }, { date: '2026-05-04', minutes: 1022 }],
      never,
    )
    expect(out).toEqual([{ date: '2026-05-04', in: 540, out: 1022 }])
  })
  it('treats a double tap as a single visit with no check-out yet', () => {
    expect(derivePunches([{ date: '2026-05-04', minutes: 540 }, { date: '2026-05-04', minutes: 542 }], never))
      .toEqual([{ date: '2026-05-04', in: 540, out: null }])
  })
  it('keeps an after-midnight check-out with the day the evening shift began', () => {
    const out = derivePunches([{ date: '2026-05-04', minutes: 1020 }, { date: '2026-05-05', minutes: 65 }], overnight)
    expect(out).toEqual([{ date: '2026-05-04', in: 1020, out: 1505 }])
  })
  it('does not steal a morning arrival after an evening shift', () => {
    const out = derivePunches([{ date: '2026-05-05', minutes: 17 * 60 }], overnight)
    expect(out).toEqual([{ date: '2026-05-05', in: 1020, out: null }])
  })
  it('splits consecutive days and sorts them', () => {
    const out = derivePunches(
      [{ date: '2026-05-05', minutes: 541 }, { date: '2026-05-04', minutes: 540 }, { date: '2026-05-05', minutes: 1030 }],
      never,
    )
    expect(out.map((d) => d.date)).toEqual(['2026-05-04', '2026-05-05'])
    expect(out[1]).toEqual({ date: '2026-05-05', in: 541, out: 1030 })
  })
})

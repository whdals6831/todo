import { describe, expect, it } from 'vitest'
import { askState, askTimes } from './asks.ts'
import { setTimeZone } from './date.ts'

describe('Claude 에 맡긴 일', () => {
  it('제목 앞 표시로 상태를 읽는다', () => {
    expect(askState({ title: '[맡김] 서울의료원 1st contact mail 초안 — 브레즈트리' })).toBe('doing')
    expect(askState({ title: '[끝남] SIVR 초안' })).toBe('done')
    expect(askState({ title: '브레즈트리 OMF 업데이트' })).toBeNull()
  })

  it('요청 → 확인 필요 → 완료 시각 (같은 날이면 시:분만)', () => {
    setTimeZone('Asia/Seoul')
    expect(askTimes({ title: '[맡김] A', created: '2026-12-21T05:02:00.000Z' })).toBe('요청 12/21(월) 14:02')
    expect(askTimes({ title: '[끝남] A', created: '2026-12-21T05:02:00.000Z', updatedAt: '2026-12-21T06:10:00.000Z' })).toBe('요청 12/21(월) 14:02 → 확인 필요 15:10')
    expect(askTimes({ title: '[끝남] A', created: '2026-12-21T05:02:00.000Z', updatedAt: '2026-12-22T00:30:00.000Z', done: true, doneAt: '2026-12-22T01:00:00.000Z' }))
      .toBe('요청 12/21(월) 14:02 → 확인 필요 12/22(화) 09:30 → 완료 10:00')
  })
})

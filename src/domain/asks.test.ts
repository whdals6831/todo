import { describe, expect, it } from 'vitest'
import { askState } from './asks.ts'

describe('Claude 에 맡긴 일', () => {
  it('제목 앞 표시로 상태를 읽는다', () => {
    expect(askState({ title: '[맡김] 서울의료원 1st contact mail 초안 — 브레즈트리' })).toBe('doing')
    expect(askState({ title: '[끝남] SIVR 초안' })).toBe('done')
    expect(askState({ title: '브레즈트리 OMF 업데이트' })).toBeNull()
  })
})

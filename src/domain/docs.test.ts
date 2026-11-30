import { describe, expect, it } from 'vitest'
import type { CalEvent } from '../types/domain.ts'
import { allConfirmed, buildState, docDue, isBuilding, sameDocSite, siteFolderName, siteNo, upcomingSivs, watcherAlive, type DocBuild, type DocStatus } from './docs.ts'

describe('Document 탭 도우미', () => {
  it('기관 이름을 폴더 이름으로', () => {
    expect(siteFolderName('039. 가나다의원(PI 홍길동)')).toBe('039. 가나다의원(PI 홍길동)')
    expect(siteFolderName('A/B: C?.')).toBe('A_B_ C_')
  })

  it('기관 번호와 같은 기관', () => {
    expect(siteNo('039. 가나다의원(PI 홍길동)')).toBe('039')
    expect(siteNo('사아자의원')).toBe('')
    expect(sameDocSite('039. 가나다의원(PI 홍길동)', '039.가나다의원')).toBe(true)
    expect(sameDocSite('039. 가나다', '037. 라마바')).toBe(false)
    expect(sameDocSite('사아자의원', '사아자의원(PI 김철수)')).toBe(true)
  })

  it('확인 기한은 SIV 3영업일 전 (주말·공휴일 제외)', () => {
    /* 2026-12-01(화) → 11/26(목) */
    expect(docDue('2026-12-01', {})).toBe('2026-11-26')
    /* 공휴일이 끼면 하루 더 앞 */
    expect(docDue('2026-12-01', { '2026-11-27': '테스트' })).toBe('2026-11-25')
    expect(docDue('', {})).toBe('')
  })

  it('다가오는 엔플론시아 SIV 만', () => {
    const ev = (id: string, date: string, extra: Partial<CalEvent> = {}): CalEvent => ({ id, date, kind: 'visit', type: 'SIV', project: 'MSD - 엔플론시아', site: id, ...extra })
    const list = upcomingSivs([ev('a', '2026-12-02'), ev('b', '2026-11-01'), ev('c', '2026-12-01'), ev('d', '2026-12-03', { type: 'MV' }), ev('e', '2026-12-03', { project: 'AZ - Breztri' })], '2026-11-29')
    expect(list.map((e) => e.id)).toEqual(['c', 'a'])
  })

  it('지금 만들기: 새 요청이 지난 결과보다 먼저', () => {
    const done: DocBuild = { state: 'done', requestedAt: 't1' }
    expect(buildState(null, done)).toBe(done)
    expect(buildState({ requestedAt: 't2' }, done)).toEqual({ state: 'queued', requestedAt: 't2' })
    expect(buildState(null, null)).toBe(null)
    expect(isBuilding({ state: 'running', requestedAt: 't' })).toBe(true)
    expect(isBuilding(done)).toBe(false)
    expect(isBuilding(null)).toBe(false)
  })

  it('PC 프로그램은 1분 안에 표시가 있어야 켜진 것', () => {
    const now = Date.parse('2026-11-30T00:01:00Z')
    expect(watcherAlive('2026-11-30T00:00:30Z', now)).toBe(true)
    expect(watcherAlive('2026-11-30T00:00:00Z', now)).toBe(false)
    expect(watcherAlive(undefined, now)).toBe(false)
  })

  it('다시 만들면 확인을 새로 받는다', () => {
    const st = { builtAt: 't2', items: [{ key: 'material' }, { key: 'cl' }] } as DocStatus
    expect(allConfirmed(st, { builtAt: 't2', items: { material: 'x', cl: 'y' } })).toBe(true)
    expect(allConfirmed(st, { builtAt: 't1', items: { material: 'x', cl: 'y' } })).toBe(false)
    expect(allConfirmed(st, { builtAt: 't2', items: { material: 'x' } })).toBe(false)
  })
})

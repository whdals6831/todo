import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalEvent, Todo } from '../types/domain.ts'
import { atVisitOn, briefData, dayComplete, daySet, eventsOn, todayBuckets, todaySet, visitFirst } from './daySets.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-28T18:00:00+09:00'))
})
afterEach(() => vi.useRealTimers())

const map = (xs: Todo[]) => new Map(xs.map((x) => [x.id, x]))

describe('끝낸 일은 실제로 끝낸 날에', () => {
  const todos = map([
    { id: 'early', title: '오늘 마감, 어제 끝냄', due: '2026-10-28', done: true, doneAt: '2026-10-27T08:00:00.000Z' },
    { id: 'late', title: '어제 마감, 오늘 끝냄', due: '2026-10-27', done: true, doneAt: '2026-10-28T02:00:00.000Z' },
    { id: 'now', title: '오늘 마감, 오늘 끝냄', due: '2026-10-28', done: true, doneAt: '2026-10-28T03:00:00.000Z' },
    { id: 'old', title: '완료 시각 없는 옛 기록', due: '2026-10-27', done: true },
  ])

  it('오늘 완료는 오늘 끝낸 일만', () => {
    expect(todaySet('2026-10-28', todos).doneT.map((x) => x.id)).toEqual(['late', 'now'])
  })

  it('지난 날은 그날 끝낸 일, 그날 마감인데 나중에 끝낸 일은 못 끝낸 일', () => {
    expect(daySet('2026-10-27', todos).done.map((x) => x.id)).toEqual(['early', 'old'])
    const b = briefData('2026-10-27', new Date(), { todos, holidays: {} })!
    expect(b.done.map((x) => x.id)).toEqual(['old', 'early'])
    expect(b.left.map((x) => x.id)).toEqual(['late'])
    expect(dayComplete('2026-10-27', todos)).toBe(false)
  })
})

describe('브리핑의 하위 항목', () => {
  it('그날 체크한 하위 항목만, 그날 끝낸 할 일의 것과 체크를 푼 것은 빼고', () => {
    const todos = map([
      {
        id: 'a', title: '인하대병원 SIVR FUL', due: '2026-11-09', subs: ['SIVR 수정', 'T-Sign', 'WID'], checks: ['SIVR 수정', 'T-Sign'],
        checkAt: { 'SIVR 수정': '2026-10-28', 'T-Sign': '2026-10-28T07:00:00.000Z', WID: '2026-10-28T08:00:00.000Z', 'eTMF:Log': '2026-10-27T08:00:00.000Z' },
      },
      { id: 'b', title: '오늘 끝낸 일', due: '2026-10-28', done: true, doneAt: '2026-10-28T03:00:00.000Z', checks: ['x'], checkAt: { x: '2026-10-28T03:00:00.000Z' } },
    ])
    const b = briefData('2026-10-28', new Date(), { todos, holidays: {} })!
    expect(b.subs.map((x) => [x.name, x.at])).toEqual([['SIVR 수정', '2026-10-28'], ['T-Sign', '2026-10-28T07:00:00.000Z']])
  })
})

describe('오늘 브리핑은 하루 종일', () => {
  const todos = map([
    { id: 'a', title: '끝낸 일', due: '2026-10-28', done: true, doneAt: '2026-10-28T01:00:00.000Z' },
    { id: 'b', title: '남은 일', due: '2026-10-28' },
  ])

  it('오전에도 보이고, 퇴근 무렵(17:50 이후)에만 내일로 넘길지 묻는다', () => {
    vi.setSystemTime(new Date('2026-10-28T10:00:00+09:00'))
    expect(briefData('2026-10-28', new Date(), { todos, holidays: {} })).toMatchObject({ rate: 50, evening: false })
    vi.setSystemTime(new Date('2026-10-28T17:55:00+09:00'))
    expect(briefData('2026-10-28', new Date(), { todos, holidays: {} })).toMatchObject({ evening: true })
  })
})

describe('7일 안에 착수할 일', () => {
  it('아직 안 다녀온 외근의 방문 후 일은 빼고, 다녀온 외근·방문 전 일은 그대로', () => {
    const ev = (id: string, date: string): CalEvent => ({ id, kind: 'visit', date, type: 'SIV', project: 'P', site: '가' })
    const events = new Map([['next', ev('next', '2026-10-30')], ['done', ev('done', '2026-10-27')]])
    const todos = map([
      { id: 'post', title: '가 SIV 방문 후 정리', due: '2026-11-13', start: '2026-11-02', eventId: 'next', ruleId: 'g-post' },
      { id: 'prep', title: '가 SIV PPT 인쇄', due: '2026-10-29', start: '2026-10-29', eventId: 'next' },
      { id: 'past', title: '가 SIV 방문 후 정리', due: '2026-11-10', start: '2026-10-29', eventId: 'done', ruleId: 'g-post' },
      { id: 'own', title: '그냥 할 일', due: '2026-11-04', start: '2026-11-02' },
    ])
    expect(todayBuckets('2026-10-28', { todos, events }).soon.map((x) => x.key)).toEqual(['prep', 'past', 'own'])
  })
})

describe('외근 날에는 그 외근 업무를 맨 위로', () => {
  const ev: CalEvent = { id: 'v', kind: 'visit', date: '2026-10-28', type: 'SIV', project: 'P', site: '021. 천안충무병원(PI 홍길동)' }
  const events = new Map([['v', ev], ['m', { id: 'm', kind: 'meeting', date: '2026-10-28', title: '회의' } as CalEvent]])
  const todos = map([
    { id: 'own', title: '그냥 할 일', due: '2026-10-28' },
    { id: 'late', title: '지난 일', due: '2026-10-27' },
    { id: 'prep', title: '천안충무병원 SIV Preparation', due: '2026-10-27', eventId: 'v', ruleId: 'g-prep' },
    { id: 'name', title: 'Breztri 천안충무병원 SIV PPT 재인쇄 (15분)', due: '2026-10-28', project: 'P' },
    { id: 'other', title: '천안충무병원 MV FUL', due: '2026-10-28', eventId: 'old' },
    { id: 'proj', title: '천안충무 다른 과제 일', due: '2026-10-28', project: 'Q' },
    { id: 'later', title: '천안충무병원 SIV FUL', due: '2026-11-04', start: '2026-10-29', eventId: 'v' },
  ])

  it('그 외근의 할 일과 제목에 기관 이름이 든 할 일 (다른 외근·다른 과제는 빼고)', () => {
    const at = atVisitOn('2026-10-28', events)
    expect([...todos.values()].filter(at).map((x) => x.id)).toEqual(['prep', 'name', 'later'])
    expect(atVisitOn('2026-10-29', events)(todos.get('prep')!)).toBe(false)
  })

  it('오늘 할 일: 오늘 보일 외근 업무만 맨 위 묶음으로, 지연·할 일 묶음에서는 뺀다', () => {
    const b = todayBuckets('2026-10-28', { todos, events })
    expect(b.visit.map((x) => x.key)).toEqual(['prep', 'name'])
    expect(b.late.map((x) => x.key)).toEqual(['late'])
    expect(b.open.map((x) => x.key)).toEqual(['own', 'proj', 'other'])
  })

  it('다른 목록은 외근 업무를 앞으로, 나머지 순서는 그대로', () => {
    const list = ['own', 'late', 'name', 'prep'].map((id) => todos.get(id)!)
    expect(visitFirst(list, '2026-10-28', events).map((x) => x.id)).toEqual(['name', 'prep', 'own', 'late'])
  })
})

describe('그날 일정 순서', () => {
  it('외근·회의·교육이 섞여도 시간 순, 시간 없는 일정(종일)이 먼저, 같은 시간이면 종류 순', () => {
    const ev = (id: string, kind: CalEvent['kind'], time: string): CalEvent => ({ id, kind, date: '2026-11-17', time })
    const events = new Map(
      [ev('visit', 'visit', '12:30'), ev('pickup', 'meeting', '11:30'), ev('leave', 'leave', ''), ev('late', 'visit', '14:00'), ev('early', 'training', '9:00'), ev('same', 'meeting', '14:00')].map((e) => [e.id, e]),
    )
    expect(eventsOn('2026-11-17', events).map((e) => e.id)).toEqual(['leave', 'early', 'pickup', 'visit', 'late', 'same'])
  })
})

describe('그날만 지운 지난 일', () => {
  it('그날 목록과 후보에서만 빠지고 다음 날에는 다시 보인다', () => {
    const todos = map([{ id: 'ae', title: 'AE 회신 확인', due: '2026-10-26', done: false, off: ['2026-10-28'] }])
    const b = todayBuckets('2026-10-28', { todos, events: new Map() })
    expect([...b.late, ...b.open, ...b.cands].map((x) => x.key)).toEqual([])
    expect(todaySet('2026-10-28', todos).late).toEqual([])
    expect(todayBuckets('2026-10-29', { todos, events: new Map() }).late.map((x) => x.key)).toEqual(['ae'])
    /* 마감일에 뺐으면 그 지난 날 목록에도 없다 */
    expect(daySet('2026-10-26', map([{ id: 'x', title: 'x', due: '2026-10-26', done: false, off: ['2026-10-26'] }])).open).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import type { CalEvent, Ful, Todo } from '../../types/domain.ts'
import { eventToRow, fulToRow, rowToEvent, rowToFul, rowToTodo, todoToRow } from './rows.ts'

describe('행 변환', () => {
  it('할 일: 이름을 바꾸고, 빈 날짜는 null, 없는 필드도 null 로 보낸다', () => {
    const t: Todo = { id: 'a_ev1_r-ful', title: '가나대 MV FUL', due: '', start: '2026-10-20', time: '', done: false, rank: 1.5, ruleId: null, eventId: 'ev1', autoDue: false }
    const row = todoToRow(t)
    expect(row).toMatchObject({ id: 'a_ev1_r-ful', due: null, start: '2026-10-20', time: '', rank: 1.5, rule_id: null, event_id: 'ev1', auto_due: false })
    expect(row).toHaveProperty('note', null)
    expect(row).toHaveProperty('done_at', null)
  })

  it('할 일: DB 에서 읽으면 마감·착수는 "" 로, 나머지 null 은 없는 필드로', () => {
    const t = rowToTodo({ id: 'x', title: 't', due: null, start: null, time: '', done: true, done_at: '2026-10-16T01:00:00+00:00', rank: null, note: null, updated_at: '…' })
    expect(t).toEqual({ id: 'x', title: 't', due: '', start: '', time: '', done: true, doneAt: '2026-10-16T01:00:00.000Z' })
  })

  it('할 일: 하위 항목 마감일은 check_at 에 같이 두고, 읽을 때 다시 나눈다', () => {
    const t: Todo = { id: 'x', title: 't', due: '', start: '', done: false, checks: ['A'], checkAt: { A: '2026-11-04T01:00:00.000Z' }, subDue: { B: '2026-11-10' } }
    const row = todoToRow(t)
    expect(row.check_at).toEqual({ A: '2026-11-04T01:00:00.000Z', '#due:B': '2026-11-10' })
    expect(row).not.toHaveProperty('sub_due')
    expect(rowToTodo(JSON.parse(JSON.stringify(row)))).toMatchObject({ checkAt: { A: '2026-11-04T01:00:00.000Z' }, subDue: { B: '2026-11-10' } })
    expect(todoToRow({ ...t, subDue: undefined }).check_at).toEqual({ A: '2026-11-04T01:00:00.000Z' })
  })

  it('할 일: 마감 줄로 끌어다 올린 표시도 check_at 에 두고, 빼면(false) 표시를 지운 check_at 을 보낸다', () => {
    const t: Todo = { id: 'x', title: 't', due: '2026-11-20', start: '', done: false, checkAt: { A: '2026-11-04T01:00:00.000Z' }, deadline: true }
    const row = todoToRow(t)
    expect(row.check_at).toEqual({ A: '2026-11-04T01:00:00.000Z', '#deadline': '1' })
    expect(row).not.toHaveProperty('deadline')
    expect(rowToTodo(JSON.parse(JSON.stringify(row)))).toMatchObject({ checkAt: { A: '2026-11-04T01:00:00.000Z' }, deadline: true })
    expect(rowToTodo(JSON.parse(JSON.stringify(row)))).not.toHaveProperty('subDue')
    expect(todoToRow({ ...t, checkAt: undefined, deadline: false }).check_at).toEqual({})
    expect(todoToRow({ ...t, checkAt: undefined, deadline: undefined })).not.toHaveProperty('check_at')
  })

  it('할 일: 오늘 할 일로 고른 날도 check_at 에 두고, 빼면("") 표시를 지운 check_at 을 보낸다', () => {
    const t: Todo = { id: 'x', title: 't', due: '2026-11-30', start: '', done: false, today: '2026-11-19', subToday: { B: '2026-11-20' } }
    const row = todoToRow(t)
    expect(row.check_at).toEqual({ '#today': '2026-11-19', '#today:B': '2026-11-20' })
    expect(row).not.toHaveProperty('today')
    expect(rowToTodo(JSON.parse(JSON.stringify(row)))).toMatchObject({ checkAt: {}, today: '2026-11-19', subToday: { B: '2026-11-20' } })
    expect(todoToRow({ ...t, today: '', subToday: {} }).check_at).toEqual({})
  })

  it('할 일: 그날만 지운 날도 check_at 에 두고 다시 읽는다', () => {
    const t: Todo = { id: 'x', title: 't', due: '2026-12-10', start: '', done: false, off: ['2026-12-14', '2026-12-15'] }
    const row = todoToRow(t)
    expect(row.check_at).toEqual({ '#off': '2026-12-14,2026-12-15' })
    expect(rowToTodo(JSON.parse(JSON.stringify(row)))).toMatchObject({ checkAt: {}, off: ['2026-12-14', '2026-12-15'] })
  })

  it('일정: 배열·빈 종료일 왕복', () => {
    const e: CalEvent = { id: 'ev1', kind: 'visit', date: '2026-10-21', endDate: '', time: '14:00', type: 'MV', skip: ['r-cl'], genKey: 'v3|…' }
    const back = rowToEvent(JSON.parse(JSON.stringify(eventToRow(e))))
    expect(back).toEqual(e)
  })

  it('FUL 메모: 첨부파일 왕복, 첨부가 없으면 files 칸을 보내지 않는다', () => {
    const f: Ful = { id: 'f1', project: 'P', site: '01. 가', type: '*', text: '서명 받기', created: '2026-12-15T00:00:00.000Z', files: [{ name: '동의서.pdf', path: 'u/ful/a.pdf', size: 1200 }] }
    expect(rowToFul(JSON.parse(JSON.stringify(fulToRow(f))))).toMatchObject({ files: f.files })
    expect(fulToRow({ ...f, files: undefined })).not.toHaveProperty('files')
  })
})

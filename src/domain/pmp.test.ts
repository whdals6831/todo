import { describe, expect, it, vi } from 'vitest'
import type { CalEvent, Todo } from '../types/domain.ts'
import { DEFAULT_HOLIDAYS as holidays } from './constants.ts'
import { pmpFor, pmpOn } from './pmp.ts'

/** 2026-10-08 목요일 외근 (다음 날 한글날) */
const visit = (o: Partial<CalEvent> = {}): CalEvent => ({ id: 'ev1', kind: 'visit', date: '2026-10-08', type: 'MV', project: 'AZ - Breztri', site: '가나대병원', ...o })
const todo = (id: string, title: string, o: Partial<Todo> = {}): Todo => ({ id, title, eventId: 'ev1', done: false, ...o })
const projects = [{ name: 'AZ - Breztri', short: 'Breztri', sites: [], aliases: ['브레즈트리'] }]
const data = (ev: CalEvent, list: Todo[] = []) => ({ events: new Map([[ev.id, ev]]), todos: new Map(list.map((t) => [t.id, t])), holidays, projects })
const dates = (ev: CalEvent, list: Todo[] = []) => Object.fromEntries(pmpFor(ev, data(ev, list)).map((x) => [x.item, x.date]))

describe('PMP 마감', () => {
  it('외근 날짜에서 PMP 표대로 센다 (WD 는 공휴일 제외, CD 가 휴일이면 직전 영업일)', () => {
    expect(dates(visit())).toEqual({
      'Confirmation Letter': '2026-10-07',
      'Follow-up Letter': '2026-10-16',
      'Visit Report 작성': '2026-10-16',
      'PM 승인': '2026-10-23',
      'Sponsor 송부': '2026-10-30',
      'eTMF 문서 보관': '2026-10-30', // CL 을 아직 안 보냄 → 방문 5영업일 전(10/9 한글날 빼고 9/30)부터 30일
    })
  })

  it('eTMF 문서 보관 30일은 CL 을 보낸 날부터 (아직이면 방문 5영업일 전, CL 할 일 마감이 더 이르면 그날)', () => {
    const ev = visit({ date: '2026-11-20' }) // 금
    const etmf = (list: Todo[] = []) => dates(ev, list)['eTMF 문서 보관']
    /* 안 보냄: 11/13(금) + 30일 = 12/13(일) → 12/11(금) */
    expect(etmf()).toBe('2026-12-11')
    /* 실제로 보낸 날부터: 11/16(월) + 30일 = 12/16(수) */
    expect(etmf([todo('cl', '가나대병원 MV Confirmation Letter 발송', { done: true, doneAt: '2026-11-16T01:00:00.000Z', due: '2026-11-17' })])).toBe('2026-12-16')
    /* 아직 안 보냈고 CL 마감을 더 앞(11/10)으로 잡았으면 그날부터 */
    expect(etmf([todo('cl', '가나대병원 MV Confirmation Letter 발송', { due: '2026-11-10' })])).toBe('2026-12-10')
    /* 묶음 하위 항목으로 체크해도 그날부터 */
    expect(etmf([todo('prep', '가나대병원 MV Preparation', { ruleId: 'g-prep', subs: ['Confirmation Letter 발송'], checks: ['Confirmation Letter 발송'], checkAt: { 'Confirmation Letter 발송': '2026-11-12T01:00:00.000Z' } })])).toBe('2026-12-11')
    /* 방문 뒤에 보내는 Site Selection CL 은 기준이 아니다 */
    expect(dates(visit({ date: '2026-11-20', type: 'PSV' }), [todo('ssl', '가나대병원 PSV Site Selection Confirmation Letter 발송', { done: true, doneAt: '2026-11-27T01:00:00.000Z' })])['eTMF 문서 보관']).toBe('2026-12-11')
    /* 마감 줄 이름에 기준을 적는다 */
    expect(pmpFor(ev, data(ev)).find((x) => x.item === 'eTMF 문서 보관')!.label).toContain('CL 발송일부터 30일')
  })

  it('Tarlatamab 도 CL 발송일부터, 엔플론시아는 종이 TMF 라 eTMF 기한이 없다', () => {
    expect(dates(visit({ date: '2026-11-20', project: 'Amgen - Tarlatamab' }))['eTMF 문서 보관 (넘기면 SDM에 지연 사유 통보)']).toBe('2026-12-11')
    expect(Object.keys(dates(visit({ project: 'MSD - 엔플론시아', type: 'SIV' }))).some((k) => k.includes('eTMF'))).toBe(false)
  })

  it('엔플론시아 CL 은 SIV 하루 전, MV·COV 는 방문일까지', () => {
    expect(dates(visit({ project: 'MSD - 엔플론시아', type: 'SIV' }))['Confirmation Letter']).toBe('2026-10-07')
    expect(dates(visit({ project: 'MSD - 엔플론시아', type: 'MV' }))['Confirmation Letter']).toBe('2026-10-08')
  })

  it('Tarlatamab Visit Report eTMF 승인은 PM 승인을 끝낸 날(아직이면 PM 승인 마감)부터 5일', () => {
    const ev = visit({ project: 'Amgen - Tarlatamab' })
    const key = 'Visit Report eTMF 업로드·2-step 승인 (PM 승인 후 5일)'
    expect(dates(ev)[key]).toBe('2026-10-28')
    expect(dates(ev, [todo('pm', 'PM - Tarlatamab 가나대병원 MV (WD10)', { done: true, doneAt: '2026-10-20T01:00:00.000Z' })])[key]).toBe('2026-10-23')
  })

  it('이어진 할 일을 모두 끝냈으면 끝낸 날, 그날 마감인 것만 고른다', () => {
    const ev = visit()
    const list = [
      todo('ful', '가나대병원 MV Follow-up Letter 발송', { done: true, doneAt: '2026-10-14T01:00:00.000Z' }),
      todo('scan', '가나대병원 MV 서명문서 스캔·eTMF 업로드', { done: true, doneAt: '2026-10-12T01:00:00.000Z' }),
      todo('etmf', '가나대병원 MV 서명문서 eTMF 업로드'),
    ]
    const on = pmpOn('2026-10-16', data(ev, list))
    expect(on.map((x) => [x.item, x.doneDay, x.linked])).toEqual([
      ['Follow-up Letter', '2026-10-14', true],
      ['Visit Report 작성', '', false],
    ])
    expect(pmpOn('2026-10-30', data(ev, list)).find((x) => x.item === 'eTMF 문서 보관')).toMatchObject({ doneDay: '', linked: true })
  })

  it('Sponsor 송부는 PM 업무라 마감일이 지나면 저절로 끝낸 것으로 (그 전에는 아직)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const ev = visit()
    vi.setSystemTime(new Date('2026-10-30T09:00:00+09:00'))
    expect(pmpOn('2026-10-30', data(ev))[0]).toMatchObject({ item: 'Sponsor 송부', doneDay: '' })
    vi.setSystemTime(new Date('2026-10-31T09:00:00+09:00'))
    expect(pmpOn('2026-10-30', data(ev))[0]).toMatchObject({ item: 'Sponsor 송부', doneDay: '2026-10-30' })
    const enf = visit({ project: 'MSD - 엔플론시아' })
    expect(pmpFor(enf, data(enf)).find((x) => x.item === 'Sponsor 송부')!.doneDay).toBe('2026-10-30')
    vi.useRealTimers()
  })

  it('캘린더 칸 이름은 기관을 줄이고 긴 항목은 약어로', () => {
    const chips = (ev: CalEvent) => pmpFor(ev, data(ev)).map((x) => x.chip)
    expect(chips(visit({ site: '09. 가나대병원(PI 홍길동)' }))).toEqual([
      '가나대 MV CL', '가나대 MV FUL', '가나대 MV Report', '가나대 MV PM 승인', '가나대 MV Sponsor 송부', '가나대 MV eTMF 보관',
    ])
    expect(chips(visit({ project: 'Amgen - Tarlatamab' })).slice(-3)).toEqual(['가나대 MV Amgen 승인', '가나대 MV eTMF 보관', '가나대 MV Report eTMF 승인'])
  })
})

describe('마감 줄로 보는 할 일', () => {
  it('제목에 OMF 가 든 할 일은 그 마감일에 마감 줄로도 보인다 (과제 이름은 빼고, 시간은 붙인다)', () => {
    const list = [
      todo('omf', '브레즈트리 OMF 입력 완료', { eventId: undefined, project: 'AZ - Breztri', due: '2026-10-23', time: '11:30' }),
      todo('etc', '브레즈트리 보고서 정리', { eventId: undefined, project: 'AZ - Breztri', due: '2026-10-23' }),
    ]
    expect(pmpOn('2026-10-23', data(visit({ date: '2026-12-01' }), list)).map((x) => [x.project, x.label, x.chip, x.time, x.linked])).toEqual([
      ['AZ - Breztri', 'OMF 입력 완료 · 11:30까지', 'OMF 입력 완료', '11:30', true],
    ])
  })

  it('비용청구, Monthly 업무 계획 보고, QC 도 마감 줄로 보인다', () => {
    const list = [
      todo('cost', '브레즈트리 10월 비용 청구', { eventId: undefined, project: 'AZ - Breztri', due: '2026-10-28' }),
      todo('plan', 'Monthly 업무 계획 보고', { eventId: undefined, due: '2026-10-28' }),
      todo('qc', '암젠 eTMF QC', { eventId: undefined, due: '2026-10-28' }),
      todo('qcx', 'QCR 정리', { eventId: undefined, due: '2026-10-28' }),
    ]
    expect(pmpOn('2026-10-28', data(visit({ date: '2026-12-01' }), list)).map((x) => x.chip)).toEqual(['10월 비용 청구', 'Monthly 업무 계획 보고', '암젠 eTMF QC'])
  })

  it('외근과 이어지지 않은 eTMF 업로드 할 일은 만든 날부터 30일(휴일이면 직전 영업일)에 마감 줄로', () => {
    const list = [
      /* 한국 시간 10/13 만듦 → 11/12(목) */
      todo('up', '브레즈트리 아주대병원 CRC 수령 서명문서 eTMF 업로드', { eventId: undefined, project: 'AZ - Breztri', due: '2026-11-11', created: '2026-10-13T08:13:50.126Z' }),
      /* 10/29 만듦 → 11/28(토) → 11/27(금) */
      todo('ap', '브레즈트리 eTMF 문서 다 approve', { eventId: undefined, project: 'AZ - Breztri', due: '2026-10-29', created: '2026-10-29T00:09:27.717Z', done: true, doneAt: '2026-11-02T01:00:00.000Z' }),
      /* 외근 할 일·Milestone 작성·QC 는 아님 */
      todo('ev', '가나대병원 MV 서명문서 eTMF 업로드', { created: '2026-10-13T00:00:00.000Z' }),
      todo('ms', '이뮤도 eTMF 내 Milestone 작성', { eventId: undefined, created: '2026-10-13T00:00:00.000Z' }),
      todo('ask', '원주세브 동의서 eTMF에 어떻게 업로드 할지 PM님 확인', { eventId: undefined, created: '2026-10-13T00:00:00.000Z' }),
    ]
    const d = data(visit({ date: '2026-12-01' }), list)
    expect(pmpOn('2026-11-12', d).map((x) => [x.label, x.doneDay, x.linked])).toEqual([['아주대병원 CRC 수령 서명문서 eTMF 업로드 · 30일', '', true]])
    expect(pmpOn('2026-11-27', d).map((x) => [x.chip, x.doneDay])).toEqual([['eTMF 문서 다 approve', '2026-11-02']])
    expect(pmpOn('2026-11-12', d).concat(pmpOn('2026-11-27', d)).some((x) => /Milestone|가나대|PM님/.test(x.label))).toBe(false)
  })
})

describe('PMP 마감과 할 일 묶음', () => {
  it('Preparation·방문 후 정리의 하위 항목을 체크했으면 그 체크한 날을 끝낸 날로 본다', () => {
    const ev = visit()
    const prep = todo('p', '가나대병원 MV Preparation', { ruleId: 'g-prep', subs: ['Confirmation Letter 발송', 'WID 외근 일정 등록'], checks: ['Confirmation Letter 발송'], checkAt: { 'Confirmation Letter 발송': '2026-10-05T01:00:00.000Z' } })
    const post = todo('q', '가나대병원 MV 방문 후 정리', { ruleId: 'g-post', subs: ['Follow-up Letter 발송', 'PM - MV (WD10)'] })
    const got = Object.fromEntries(pmpFor(ev, data(ev, [prep, post])).map((x) => [x.item, [x.doneDay, x.linked]]))
    expect(got['Confirmation Letter']).toEqual(['2026-10-05', true])
    expect(got['Follow-up Letter']).toEqual(['', true])
    expect(got['PM 승인']).toEqual(['', true])
  })
})

describe('Training File 업데이트', () => {
  it('제목에 Training File 이 든 할 일은 마감일에 마감 줄로 보인다', () => {
    const list = [todo('tf', 'Training File 업데이트', { eventId: undefined, due: '2026-11-23' })]
    expect(pmpOn('2026-11-23', data(visit({ date: '2026-12-01' }), list)).map((x) => [x.label, x.linked, x.pinned])).toEqual([['Training File 업데이트', true, false]])
  })

  it('끌어다 올린 eTMF 업로드 할 일은 마감일 줄 하나만 (만든 날부터 30일 줄은 안 만든다)', () => {
    const list = [todo('up', '서명문서 eTMF 업로드', { eventId: undefined, due: '2026-11-11', created: '2026-10-13T08:13:50.126Z', deadline: true })]
    const all = [...pmpOn('2026-11-11', data(visit({ date: '2026-12-01' }), list)), ...pmpOn('2026-11-12', data(visit({ date: '2026-12-01' }), list))]
    expect(all.map((x) => [x.date, x.pinned])).toEqual([['2026-11-11', true]])
  })
})

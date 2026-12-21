import { useMemo } from 'react'
import { create } from 'zustand'
import { useStore } from 'zustand'
import { todayStr } from '../domain/date.ts'
import { askState } from '../domain/asks.ts'
import { BRIEF_FROM_MIN } from '../domain/daySets.ts'
import { pmpDues, type PlanCtx } from '../domain/plan.ts'
import type { CalEvent, DateStr, EventKind } from '../types/domain.ts'
import { appStore, type AppState } from './store.ts'

export type View = 'cal' | 'today' | 'docs' | 'all' | 'ful' | 'notes' | 'claude' | 'rules'

export type Modal =
  | { kind: 'todoAdd'; due?: DateStr }
  | { kind: 'todoEdit'; id: string }
  | { kind: 'subEdit'; id: string; sub: string }
  | { kind: 'event'; event: Partial<CalEvent>; as?: EventKind }

export type Popover =
  | { kind: 'due' | 'done'; id: string; anchor: DOMRect }
  | { kind: 'cell'; date: DateStr; anchor: DOMRect }

interface UiState {
  view: View
  searchQ: string
  /** 캘린더에 보이는 달 [연, 월] */
  month: [number, number]
  /** 캘린더에서 고른 날 */
  sel: DateStr
  /** 오늘 할 일 화면에서 보고 있는 다른 날 (null = 오늘) */
  dayView: DateStr | null
  /** 전체 할 일 과제 필터 */
  filter: string
  calVisitOnly: boolean
  modal: Modal | null
  popover: Popover | null
  /** 다시 그려도 열려 있어야 하는 접힘 섹션 */
  foldOpen: Set<string>
  /** 시계: 날짜가 바뀌거나 17:50 이 지나면 갱신 */
  today: DateStr
  briefTime: boolean
  /** 마지막으로 시계를 본 시각 (ms) — 브리핑의 "HH:MM 기준" */
  now: number
  /** 오늘 할 일을 다 끝낸 순간의 축하 표시 */
  celebrate: number
}

const now = () => {
  const n = new Date()
  return { today: todayStr(), briefTime: n.getHours() * 60 + n.getMinutes() >= BRIEF_FROM_MIN, now: n.getTime() }
}

const t0 = todayStr()

export const useUi = create<UiState>()(() => ({
  view: 'cal',
  searchQ: '',
  month: [+t0.slice(0, 4), +t0.slice(5, 7)],
  sel: t0,
  dayView: null,
  filter: '전체',
  calVisitOnly: false,
  modal: null,
  popover: null,
  foldOpen: new Set(),
  ...now(),
  celebrate: 0,
}))

export const ui = useUi.getState
export const setUi = useUi.setState

export function setView(v: View) {
  const s = ui()
  const patch: Partial<UiState> = { popover: null }
  if (v !== 'all' && s.view === 'all') patch.searchQ = ''
  if (v === 'today') patch.dayView = null
  if (s.view !== v) {
    patch.view = v
    window.scrollTo(0, 0)
  }
  setUi(patch)
}

export const openModal = (modal: Modal) => setUi({ modal, popover: null })
export const closeModal = () => setUi({ modal: null })
export const openPopover = (popover: Popover) => setUi({ popover })
export const closePopover = () => setUi({ popover: null })

export function toggleFold(key: string, open: boolean) {
  const s = new Set(ui().foldOpen)
  if (open) s.add(key)
  else s.delete(key)
  setUi({ foldOpen: s })
}

/**
 * 할 일로 가기: 창을 닫고 전체 할 일 화면에서 그 줄을 가운데로 보여 잠깐 강조한다.
 * 과제 필터가 다르면 전체로, 끝낸 일이면 완료 묶음을 펼친다. 줄을 못 찾으면 편집 창을 연다
 */
export function goTodo(t: { id: string; project?: string; done?: boolean }) {
  const f = ui().filter
  setUi({ modal: null, popover: null, filter: f === '전체' || f === t.project ? f : '전체' })
  if (t.done) toggleFold('all-done', true)
  setView('all')
  let tries = 0
  const find = () => {
    /* 화면이 바뀌기 전 캘린더 쪽 줄을 잡지 않게 전체 할 일 화면 안에서만 찾는다 */
    const row = document.querySelector<HTMLElement>('[data-view="all"] [data-todo-id="' + CSS.escape(t.id) + '"]')
    if (row) {
      row.scrollIntoView({ block: 'center', behavior: 'smooth' })
      row.setAttribute('data-flash', '')
      setTimeout(() => row.removeAttribute('data-flash'), 2400)
    } else if (++tries < 30) requestAnimationFrame(find)
    else openModal({ kind: 'todoEdit', id: t.id })
  }
  requestAnimationFrame(find)
}

export function goToday() {
  const t = todayStr()
  setUi({ sel: t, month: [+t.slice(0, 4), +t.slice(5, 7)] })
}

/** 30초마다 날짜·브리핑 시각이 바뀌었는지 본다. 모달이 열려 있으면 기다린다 */
export function startClock() {
  const id = setInterval(() => {
    const n = now()
    const s = ui()
    if ((n.today !== s.today || n.briefTime !== s.briefTime) && !s.modal) setUi(n)
    else setUi({ now: n.now })
  }, 30000)
  return () => clearInterval(id)
}

/** 앱 데이터 구독 훅 */
export const useApp = <T,>(selector: (s: AppState) => T) => useStore(appStore, selector)

/** 오늘 할 일을 줄 단위(묶음은 하위 항목 하나하나)로 볼 때 필요한 규칙·일정 */
export function usePlanCtx(): PlanCtx {
  const rules = useApp((st) => st.rules)
  const holidays = useApp((st) => st.holidays)
  const events = useApp((st) => st.events)
  const projects = useApp((st) => st.projects)
  return useMemo(() => ({ rules, holidays, events, projects }), [rules, holidays, events, projects])
}

/** 본인 기준 마감과 따로 있는 PMP 기한 (줄의 key → 날짜) */
export function usePmpDues() {
  const events = useApp((st) => st.events)
  const todos = useApp((st) => st.todos)
  const holidays = useApp((st) => st.holidays)
  const projects = useApp((st) => st.projects)
  return useMemo(() => pmpDues({ events, todos, holidays, projects }), [events, todos, holidays, projects])
}

/*
 * Claude 에게 맡긴 일([맡김]·[끝남] 할 일)은 Claude 브리핑에만 보인다.
 * 할 일·오늘·캘린더·검색 목록은 이걸 뺀 할 일을 쓴다 (편집 창·브리핑은 전체 할 일)
 */
let lastAll: AppState['todos'] | null = null
let lastMine: AppState['todos'] = new Map()
const withoutAsks = (all: AppState['todos']) => {
  if (all !== lastAll) {
    lastAll = all
    lastMine = new Map([...all].filter(([, t]) => !askState(t)))
  }
  return lastMine
}
/** 맡긴 일을 뺀 할 일 */
export const useTodos = () => useApp((st) => withoutAsks(st.todos))

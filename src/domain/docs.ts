import type { CalEvent, DateStr, Holidays } from '../types/domain.ts'
import { addWorkdays } from './date.ts'
import type { DocFileKind } from './docFiles.ts'
import { siteCore } from './project.ts'

/*
 * Document 탭: SIV 자료 자동 작성의 작업 폴더(PC)와 주고받는 기록.
 * 폴더 구조 (tools/siv 의 자동 작업과 같은 약속)
 *   master/master.json, master/<마스터 zip>     지금 쓰는 마스터
 *   master/이전/                                 바뀌기 전 마스터
 *   master/새 파일/                              새로 올린 마스터 파일 (자동 작업이 마스터에 합친다)
 *   기관/<기관>/request.json                     Document 탭에서 추가한 기록·첨부 목록·채운 값
 *   기관/<기관>/첨부/                            참고 파일
 *   기관/<기관>/뺀 파일/                         화면에서 뺀 참고 파일 (자동 작업은 읽지 않는다)
 *   기관/<기관>/status.json                      자동 작업 결과 (자료 목록·바꾼 값·못 채운 값·검사)
 *   기관/<기관>/confirm.json                     확인 누른 기록
 *   _job/요청/<기관>.json                        "지금 만들기" 요청 (PC 프로그램 watch.mjs 가 가져가며 지운다)
 *   _job/진행/<기관>.json                        그 요청의 진행·결과
 *   _job/watcher.json                            PC 프로그램이 켜져 있다는 표시 (15초마다)
 */

/** 자동 작성을 하는 과제 */
export const DOC_PROJECT = 'MSD - 엔플론시아'

export interface DocRequest {
  project: string
  site: string
  visitId?: string
  /** 참고 파일 (kind 가 없으면 파일 이름으로 짐작한다) */
  files: { name: string; addedAt: string; kind?: DocFileKind }[]
  /** 채우지 못한 값에 적은 답 (값 이름 → 답) */
  answers: Record<string, string>
  /** 추가할 때 적은 메모 */
  notes: string[]
  updatedAt: string
}

export interface DocItem {
  key: string
  type: string
  path: string
}

export interface DocStatus {
  project: string
  site: string
  visitId?: string
  visitDate: DateStr
  visitTime?: string
  builtAt: string
  master: string
  /** ready 확인만 남음 · needs-info 채우지 못한 값 있음 · blocked 검사에 걸려 전달 보류 */
  state: 'ready' | 'needs-info' | 'blocked'
  outDir: string
  items: DocItem[]
  values: Record<string, string>
  sources?: Record<string, string>
  missing: string[]
  assumed?: string[]
  questions?: string[]
  warnings: string[]
  checks: {
    render: { file: string; ok: boolean; pages: number; error: string }[]
    leftovers: { file: string; part: string; term: string; context: string }[]
  }
}

export interface DocConfirm {
  /** 확인한 결과물의 만든 시각 — 다시 만들면 확인을 새로 받는다 */
  builtAt: string
  items: Record<string, string>
}

export interface MasterInfo {
  file: string
  addedAt: string
  /** 새 파일을 받아 자동 작업이 아직 합치지 않음 */
  pending?: boolean
}

/** "지금 만들기" 진행 상태. queued 는 PC 프로그램이 아직 가져가지 않은 요청 */
export interface DocBuild {
  state: 'queued' | 'running' | 'done' | 'failed'
  requestedAt: string
  startedAt?: string
  finishedAt?: string
  message?: string
}

/** 요청 파일이 있으면 기다리는 중, 없으면 마지막 진행 상태 */
export const buildState = (request: { requestedAt: string } | null, progress: DocBuild | null): DocBuild | null =>
  request ? { state: 'queued', requestedAt: request.requestedAt } : progress

export const isBuilding = (b: DocBuild | null | undefined) => b?.state === 'queued' || b?.state === 'running'

/** PC 프로그램이 켜져 있나: 마지막 표시가 1분 안쪽 */
export const watcherAlive = (at: string | undefined, now: number) => !!at && now - Date.parse(at) < 60_000

/** 윈도우 폴더 이름으로 쓸 수 없는 글자를 바꾼다 */
export const siteFolderName = (site: string) =>
  site
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')

/** "039. ○○의원(PI 홍길동)" → "039" */
export const siteNo = (site: string) => (/^\s*(\d{2,4})\s*[.)]/.exec(site) || [])[1] || ''

/** 같은 기관인가: 번호가 둘 다 있으면 번호로, 아니면 기관 이름으로 */
export function sameDocSite(a: string, b: string) {
  const na = siteNo(a)
  const nb = siteNo(b)
  if (na && nb) return na === nb
  const ca = siteCore(a)
  const cb = siteCore(b)
  return !!ca && !!cb && (ca.includes(cb) || cb.includes(ca))
}

/** 확인 기한: SIV 3영업일 전 (Pre-checklist 결재 상신 기한 — SIV Material·PPT 포함) */
export const DOC_DUE_BASIS = 'SIV 3영업일 전 (Pre-checklist 결재 상신 기한)'
export const docDue = (visitDate: DateStr, hol: Holidays) => (visitDate ? addWorkdays(visitDate, -3, hol) : '')

/** 다가오는(오늘 포함) 자동 작성 과제의 SIV 외근 */
export function upcomingSivs(events: Iterable<CalEvent>, today: DateStr) {
  return [...events]
    .filter((e) => (e.kind ?? 'visit') === 'visit' && e.type === 'SIV' && e.project === DOC_PROJECT && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
}

/** 확인 기록이 지금 결과물의 것인가 */
export const confirmedOf = (st: DocStatus | null, c: DocConfirm | null) => (st && c && c.builtAt === st.builtAt ? c.items : {})

/** 모든 자료를 확인했나 */
export const allConfirmed = (st: DocStatus | null, c: DocConfirm | null) => {
  if (!st || !st.items.length) return false
  const done = confirmedOf(st, c)
  return st.items.every((it) => !!done[it.key])
}

import { localDay, localHM, md } from './date.ts'
import type { Todo } from '../types/domain.ts'

/*
 * Claude 에 맡긴 일. 각 채팅방의 Claude 가 To Do 커넥터로 할 일을 남긴다:
 * 맡을 때 제목 "[맡김] 내용 — 채팅방", 끝내면 "[끝남] …" 으로 바꾼다. 사용자가 결과를 확인하면 완료.
 */
export type AskState = 'done' | 'doing'

/** 맡긴 일이면 상태, 아니면 null */
export function askState(t: Pick<Todo, 'title'>): AskState | null {
  const m = /^\s*\[(맡김|끝남)\]/.exec(t.title)
  return m ? (m[1] === '끝남' ? 'done' : 'doing') : null
}

/**
 * 맡긴 시각 → 끝낸 시각 → 확인(완료)한 시각. 끝낸 시각은 [끝남] 으로 바뀐 뒤 서버에 마지막으로 바뀐 때로 본다.
 * 날짜가 앞 시각과 같으면 시:분만
 */
export function askTimes(t: Pick<Todo, 'title' | 'created' | 'updatedAt' | 'done' | 'doneAt'>) {
  const out: string[] = []
  let day = ''
  const add = (label: string, at?: string | null) => {
    const d = localDay(at)
    if (!d) return
    out.push(label + ' ' + (d === day ? '' : md(d) + ' ') + localHM(at))
    day = d
  }
  add('요청', t.created)
  if (askState(t) === 'done') add('확인 필요', t.done && t.doneAt && t.updatedAt && t.updatedAt > t.doneAt ? null : t.updatedAt)
  if (t.done) add('완료', t.doneAt)
  return out.join(' → ')
}

/** claude.ai 설정(개인 선호사항)에 붙여 넣을 안내 */
/** 화면에서 뺄 제목 앞부분 [맡김]·[끝남] */
export const ASK_PREFIX = /^s*[(맡김|끝남)]s*/

export const ASK_PROMPT = [
  '내가 채팅에서 시간이 걸리는 일을 맡기면, To Do 커넥터의 add_todo 로 기록해 줘.',
  '([맡김]·[끝남] 으로 시작하는 할 일은 To Do 앱에서 할 일 목록에는 안 보이고 Claude 브리핑에만 보여. 그러니 맡긴 일은 꼭 이 제목으로 add_todo 해 줘.)',
  '제목은 "[맡김] 맡긴 일 한 줄 — 이 채팅방 주제", due 는 오늘 날짜, note 에는 지금 진행 상황이나 내가 할 일을 한 줄로.',
  '그 일을 끝내면 update_todo 로 제목 앞의 [맡김] 을 [끝남] 으로 바꿔 줘 (완료 처리는 내가 결과를 확인하고 직접 할게).',
  '내가 "맡긴 일 브리핑"이라고 하면 get_overview 에서 제목이 [맡김]·[끝남] 으로 시작하는 열린 할 일을 끝남 먼저, 한 줄씩 짧게 정리해 줘.',
].join('\n')

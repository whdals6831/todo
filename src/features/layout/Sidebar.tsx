import { useEffect } from 'react'
import { askState } from '@/domain/asks.ts'
import { todayCount } from '@/domain/daySets.ts'
import { setView, useApp, useTodos, usePlanCtx, useUi, type View } from '@/store/ui.ts'
import { docsPending, initDocs, useDocs } from '../docs/docsStore.ts'
import { useSearchShortcut } from '../search/SearchBox.tsx'
import { Commute } from './Commute.tsx'
import s from './Sidebar.module.css'

const MENU: [View, string, 'all' | 'today' | 'docs' | 'ful' | 'claude' | null][] = [
  ['cal', '캘린더', null],
  ['all', '전체 할 일', 'all'],
  ['today', '오늘 할 일', 'today'],
  ['docs', 'Document', 'docs'],
  ['ful', 'FUL 메모', 'ful'],
  ['notes', '업무 노트', null],
  ['claude', 'Claude 브리핑', 'claude'],
]

export function Sidebar() {
  const view = useUi((u) => u.view)
  useSearchShortcut()
  const today = useUi((u) => u.today)
  const todos = useApp((st) => st.todos)
  const mine = useTodos()
  const fuls = useApp((st) => st.fuls)
  const docSites = useDocs((d) => d.sites)
  const ctx = usePlanCtx()
  const counts = {
    all: [...mine.values()].filter((x) => !x.done).length,
    today: todayCount(today, mine, ctx),
    docs: docsPending(docSites),
    ful: [...fuls.values()].filter((f) => !f.todoId).length,
    claude: [...todos.values()].filter((x) => !x.done && askState(x) === 'done').length,
  }
  /* 작업 폴더가 이미 허용돼 있으면 조용히 읽어 확인할 자료 수를 메뉴에 (묻지는 않는다) */
  useEffect(() => {
    if (useDocs.getState().conn === 'loading') void initDocs()
  }, [])

  return (
    <nav className={s.side} aria-label="메뉴">
      <h1 className={s.brand}>
        <button type="button" title="캘린더로" onClick={() => setView('cal')}>
          To Do
        </button>
      </h1>
      <div className={s.menu}>
        {MENU.map(([v, label, c]) => (
          <button key={v} type="button" aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>
            {label} {c && <span className={s.n}>{counts[c] || ''}</span>}
          </button>
        ))}
      </div>
      <Commute />
      <button type="button" className={s.settings} aria-pressed={view === 'rules'} onClick={() => setView('rules')}>
        과제·규칙 설정
      </button>
    </nav>
  )
}

import { useEffect, useRef } from 'react'
import { setUi, setView, ui, useUi } from '@/store/ui.ts'
import s from './Search.module.css'

const focusRef: { current: HTMLInputElement | null } = { current: null }

/** "/" 또는 ⌘K: 전체 할 일로 가서 검색창에 포커스 (항상 떠 있는 사이드바에서 부른다) */
export function useSearchShortcut() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || ui().modal) return
      const tg = e.target as HTMLElement | null
      const typing = !!tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K'))) {
        e.preventDefault()
        setView('all')
        requestAnimationFrame(() => {
          focusRef.current?.focus()
          focusRef.current?.select()
        })
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** 전체 할 일의 검색창: 입력하면 목록 대신 검색 결과, 지우거나 Esc 면 다시 목록 */
export function SearchBox() {
  const q = useUi((u) => u.searchQ)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    focusRef.current = ref.current
    return () => {
      focusRef.current = null
    }
  }, [])
  const change = (v: string) => setUi({ searchQ: v })

  return (
    <label className={s.search}>
      <span className={s.searchIcon} aria-hidden="true">
        ⌕
      </span>
      <input
        ref={ref}
        type="search"
        value={q}
        placeholder="검색  /"
        aria-label="할 일·일정 검색"
        autoComplete="off"
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            change('')
            e.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

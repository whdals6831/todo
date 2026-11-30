import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { DOW, dow, localDay, localHM, md } from '@/domain/date.ts'
import { DOC_FILE_KINDS, READABLE_HINT, fillsMissing, guessFileKind, isReadableFile, type DocFileKind } from '@/domain/docFiles.ts'
import { DOC_DUE_BASIS, DOC_PROJECT, allConfirmed, confirmedOf, docDue, isBuilding, sameDocSite, siteFolderName, upcomingSivs, watcherAlive } from '@/domain/docs.ts'
import { projShort } from '@/domain/project.ts'
import { Button, IconButton } from '@/components/ui/Button.tsx'
import { Input, Select } from '@/components/ui/Field.tsx'
import { ConfirmLine, EmptyState, Fold, Help, Label, Sub, ViewHeader } from '@/components/ui/Layout.tsx'
import { Tag } from '@/components/ui/Tag.tsx'
import { useApp, useUi } from '@/store/ui.ts'
import type { CalEvent } from '@/types/domain.ts'
import { addDocRequest, allowFolder, cancelBuild, connectFolder, excludeFile, initDocs, loadBuilds, loadDocs, requestBuild, saveAnswers, setConfirmed, setFileKind, uploadMaster, useDocs, type DocSite } from './docsStore.ts'
import s from './Docs.module.css'

/** 입력 중인 기관·메모 (다른 화면에 다녀와도 남는다) */
const useDraft = create<{ project: string; site: string; note: string }>()(() => ({ project: DOC_PROJECT, site: '', note: '' }))

const STATE_LABEL = { ready: '확인 대기', 'needs-info': '채우지 못한 값 있음', blocked: '검사에 걸림 — 전달 보류' } as const
const dayLabel = (d: string) => (d ? md(d).replace(/\(.\)$/, '') + '(' + DOW[dow(d)] + ')' : '날짜 없음')

/** 기관 카드 하나에 보여 줄 것: 폴더 기록 + 그 기관의 다가오는 SIV 외근 */
interface Row {
  key: string
  site: string
  visit?: CalEvent
  doc?: DocSite
  /** To Do 에 다가오는 SIV 일정이 있어 지금 만들 수 있다 */
  buildable?: boolean
}

export function DocsView() {
  const conn = useDocs((d) => d.conn)
  const error = useDocs((d) => d.error)
  const rootName = useDocs((d) => d.rootName)
  const sites = useDocs((d) => d.sites)
  const events = useApp((st) => st.events)
  const today = useUi((u) => u.today)

  useEffect(() => {
    if (conn === 'loading') void initDocs()
    /* 다른 창(자동 작업)이 폴더를 바꿨을 수 있으니 이 화면으로 돌아오면 다시 읽는다 */
    const onFocus = () => useDocs.getState().conn === 'ready' && void loadDocs()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [conn])

  /* 만드는 중이면 3초마다, 아니면 15초마다 진행을 다시 읽는다 (끝나면 전체를 다시 읽는다) */
  const building = useDocs((d) => Object.values(d.builds).some(isBuilding))
  useEffect(() => {
    if (conn !== 'ready') return
    let busy = false
    const id = setInterval(async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        if (await loadBuilds()) await loadDocs()
      } finally {
        busy = false
      }
    }, building ? 3000 : 15000)
    return () => clearInterval(id)
  }, [conn, building])

  /* 기관 목록: 폴더에 있는 기관 + 아직 폴더가 없는 다가오는 SIV */
  const visits = upcomingSivs(events.values(), today)
  const rows: Row[] = sites.map((d) => {
    const site = d.status?.site || d.request?.site || d.folder
    const id = d.status?.visitId || d.request?.visitId
    const visit = (id && events.get(id)) || visits.find((v) => sameDocSite(v.site || '', site))
    return { key: d.folder, site, visit, doc: d }
  })
  for (const v of visits) if (!rows.some((r) => r.visit?.id === v.id || sameDocSite(r.site, v.site || ''))) rows.push({ key: 'v:' + v.id, site: v.site || '', visit: v })
  for (const r of rows) r.buildable = visits.some((v) => v.id === r.visit?.id || sameDocSite(v.site || '', r.site))
  const dateOf = (r: Row) => r.doc?.status?.visitDate || r.visit?.date || '9999'
  rows.sort((a, b) => dateOf(a).localeCompare(dateOf(b)))
  const done = rows.filter((r) => r.doc?.status && allConfirmed(r.doc.status, r.doc.confirm))
  const open = rows.filter((r) => !done.includes(r))

  return (
    <section>
      <ViewHeader title="Document" end={
          conn === 'ready' ? (
            <>
              <Sub title="작업 폴더">📁 {rootName}</Sub>{' '}
              <Button size="sm" variant="ghost" onClick={connectFolder}>
                폴더 바꾸기
              </Button>
            </>
          ) : undefined
        }>
        <Label>SIV 자료 자동 작성 · 매일 아침 새 SIV 일정을 확인해 만들어 둬요</Label>
      </ViewHeader>
      {error && (
        <div className={s.notice} role="alert">
          {error}
        </div>
      )}
      {conn === 'unsupported' && <EmptyState>이 브라우저는 PC 폴더를 열 수 없어요. Chrome 이나 Edge 에서 열어 주세요.</EmptyState>}
      {conn === 'none' && (
        <div className={s.connect}>
          <p>
            처음 한 번만 작업 폴더를 연결해 주세요. <strong>바탕 화면 → Claude → Document</strong> 폴더를 고르고 "파일 편집 허용"을 누르면 돼요.
          </p>
          <Button variant="solid" onClick={connectFolder}>
            폴더 연결
          </Button>
        </div>
      )}
      {conn === 'wrong' && (
        <div className={s.connect}>
          <p>
            <strong>{rootName}</strong> 폴더는 작업 폴더가 아니에요. <strong>바탕 화면 → Claude → Document</strong> 폴더를 골라 주세요.
          </p>
          <Button variant="solid" onClick={connectFolder}>
            폴더 다시 고르기
          </Button>
        </div>
      )}
      {conn === 'prompt' && (
        <div className={s.connect}>
          <p>
            브라우저를 다시 열어서 <strong>{rootName}</strong> 폴더 허용을 한 번 더 받아야 해요.
          </p>
          <Button variant="solid" onClick={allowFolder}>
            폴더 허용
          </Button>
          <Button onClick={connectFolder}>다른 폴더 고르기</Button>
        </div>
      )}
      {conn === 'ready' && (
        <>
          <AddForm visits={visits} />
          <MasterBar />
          {!rows.length && <EmptyState>다가오는 엔플론시아 SIV 가 없어요. 기관을 추가하면 여기에 쌓여요.</EmptyState>}
          {open.map((r) => (
            <SiteCard key={r.key} row={r} />
          ))}
          {done.length > 0 && (
            <Fold id="docs-done" label={'확인 완료 ' + done.length}>
              {done.map((r) => (
                <SiteCard key={r.key} row={r} />
              ))}
            </Fold>
          )}
          <Help className={s.foot}>
            자동 작업은 매일 아침 To Do 의 엔플론시아 SIV 일정과 여기 첨부한 파일로 자료를 만들어요. 바로 필요하면 그 기관의 <strong>지금 만들기</strong>를 누르세요.
            결재 상신·메일 발송·eTMF 업로드·중앙문화사 등록은 하지 않아요.
          </Help>
        </>
      )}
    </section>
  )
}

/** 맨 위 줄: 과제 · 기관 · 첨부 파일 · 메모 · 추가 */
function AddForm({ visits }: { visits: CalEvent[] }) {
  const projects = useApp((st) => st.projects)
  const draft = useDraft()
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const siteRef = useRef<HTMLInputElement>(null)
  const proj = projects.find((p) => p.name === DOC_PROJECT)
  const options = [...new Set([...visits.map((v) => v.site || ''), ...(proj?.sites || [])].filter(Boolean))]

  const add = async () => {
    const typed = draft.site.trim()
    if (!typed) return siteRef.current?.focus()
    if (!files.length && !draft.note.trim()) return setMsg('첨부 파일이나 메모를 넣어 주세요')
    /* 다가오는 SIV 일정과 같은 기관이면 그 일정의 이름을 쓴다 (폴더 이름을 맞추려고) */
    const visit = visits.find((v) => sameDocSite(v.site || '', typed))
    const site = visit?.site || typed
    setBusy(true)
    setMsg('')
    try {
      await addDocRequest(draft.project, site, visit?.id, files, draft.note.trim())
      setMsg(`${siteFolderName(site)} 에 ${files.length ? '파일 ' + files.length + '개' : '메모'}를 넣었어요. 다음 자동 작업 때 반영돼요.`)
      setFiles([])
      useDraft.setState({ note: '' })
      if (fileRef.current) fileRef.current.value = ''
    } catch (e) {
      setMsg('넣지 못했어요: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className={s.form}>
        <Select aria-label="과제" options={[[DOC_PROJECT, projShort(projects, DOC_PROJECT) || DOC_PROJECT] as const]} value={draft.project} onChange={(v) => useDraft.setState({ project: v })} />
        <Input ref={siteRef} list="docSites" value={draft.site} onChange={(e) => useDraft.setState({ site: e.target.value })} placeholder="기관 (예: 039. ○○의원(PI 홍길동))" aria-label="기관" />
        <datalist id="docSites">
          {options.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => setFiles([...(e.target.files || [])])} />
        <Button onClick={() => fileRef.current?.click()} title={files.map((f) => f.name).join('\n')}>
          {files.length ? `📎 파일 ${files.length}개` : '📎 첨부 파일'}
        </Button>
        <Input
          className={s.text}
          value={draft.note}
          onChange={(e) => useDraft.setState({ note: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void add()
            }
          }}
          placeholder="메모 (예: 참석자 PI·Sub-I 김철수, 진료과 소아청소년과)"
          aria-label="메모"
        />
        <Button variant="solid" onClick={add} disabled={busy}>
          {busy ? '넣는 중…' : '추가'}
        </Button>
      </div>
      {msg && <Help className={s.msg}>{msg}</Help>}
    </>
  )
}

/** 마스터: 지금 쓰는 마스터와 새 버전 올리기 */
function MasterBar() {
  const master = useDocs((d) => d.master)
  const masterNew = useDocs((d) => d.masterNew)
  const ref = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  return (
    <div className={s.master}>
      <span className={s.masterLabel}>마스터</span>
      <span className={s.masterName} title={master?.file}>
        {master ? master.file : '없음 — 마스터 zip 을 올려 주세요'}
        {master?.addedAt && <Sub> · {md(master.addedAt.slice(0, 10))} 등록</Sub>}
      </span>
      {masterNew.length > 0 && (
        <Tag tone="warn" title={masterNew.join('\n')}>
          새 파일 {masterNew.length}개 — 다음 자동 작업 때 마스터에 합쳐요
        </Tag>
      )}
      <input
        ref={ref}
        type="file"
        multiple
        hidden
        accept=".zip,.docx,.pptx,.xlsx,.msg"
        onChange={async (e) => {
          const fs = [...(e.target.files || [])]
          if (!fs.length) return
          try {
            await uploadMaster(fs)
            setMsg(`${fs.length}개를 올렸어요. zip 은 마스터 전체를, 파일 하나는 같은 문서만 바꿔요.`)
          } catch (err) {
            setMsg('올리지 못했어요: ' + (err instanceof Error ? err.message : String(err)))
          }
          e.target.value = ''
        }}
      />
      <Button size="sm" onClick={() => ref.current?.click()}>
        마스터 바꾸기
      </Button>
      {msg && <Sub className={s.masterMsg}>{msg}</Sub>}
    </div>
  )
}

/** 기관 하나: 자료 목록(자료 종류·확인 기한·확인), 채우지 못한 값, 검사 결과, 첨부 */
function SiteCard({ row }: { row: Row }) {
  const projects = useApp((st) => st.projects)
  const holidays = useApp((st) => st.holidays)
  const doc = row.doc
  const st = doc?.status ?? null
  const visitDate = st?.visitDate || row.visit?.date || ''
  const visitTime = st?.visitTime || row.visit?.time || ''
  const due = docDue(visitDate, holidays)
  const confirmed = confirmedOf(st, doc?.confirm ?? null)
  const project = st?.project || doc?.request?.project || row.visit?.project || DOC_PROJECT
  const [draft, setDraft] = useState<Record<string, string>>({})
  const stale = !!(st && doc?.request && doc.request.updatedAt > st.builtAt)
  const moved = !!(st && row.visit && row.visit.date !== st.visitDate)
  const badge = !st ? '아직 만들지 않음' : STATE_LABEL[st.state]

  return (
    <section className={s.group}>
      <div className={s.head}>
        <Tag className={s.proj}>{projShort(projects, project)}</Tag>
        <strong>{row.site}</strong>
        <Sub>
          SIV {dayLabel(visitDate)} {visitTime}
        </Sub>
        <Tag tone={!st || st.state === 'ready' ? 'default' : st.state === 'blocked' ? 'danger' : 'warn'} className={s.badge}>
          {badge}
        </Tag>
      </div>
      <BuildBar row={row} hasConfirmed={Object.keys(confirmed).length > 0} draft={draft} clearDraft={() => setDraft({})} />
      {moved && <p className={s.warn}>To Do 의 SIV 날짜가 {md(row.visit!.date)} 로 바뀌었어요. 지금 만들기를 누르거나 두면 다음 자동 작업 때 다시 만들어요.</p>}
      {stale && <p className={s.info}>새 첨부·답이 있어요. 지금 만들기를 누르거나 두면 다음 자동 작업 때 다시 만들어요.</p>}
      {st && (
        <table className={s.items}>
          <thead>
            <tr>
              <th>자료 종류</th>
              <th>방문일</th>
              <th title={DOC_DUE_BASIS}>확인 기한</th>
              <th>파일</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {st.items.map((it) => {
              const at = confirmed[it.key]
              return (
                <tr key={it.key} className={at ? s.doneRow : undefined}>
                  <td>{it.type}</td>
                  <td>{dayLabel(visitDate)}</td>
                  <td title={DOC_DUE_BASIS}>{due ? dayLabel(due) : '-'}</td>
                  <td className={s.path}>
                    <button type="button" className={s.copy} title={it.path + '\n(눌러서 경로 복사)'} onClick={() => navigator.clipboard?.writeText(it.path)}>
                      {it.path.replace(/^.*[\\/]/, '')}
                    </button>
                  </td>
                  <td>
                    {at ? (
                      <Button size="sm" variant="ghost" title="확인 취소" onClick={() => doc && setConfirmed(doc, it.key, false)}>
                        ✓ {md(localDay(at))} 확인
                      </Button>
                    ) : (
                      <Button size="sm" variant="solid" disabled={st.state === 'blocked'} title={st.state === 'blocked' ? '검사에 걸린 자료는 확인할 수 없어요' : ''} onClick={() => doc && setConfirmed(doc, it.key, true)}>
                        확인
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <RefFiles row={row} project={project} />
      {st && <Checks doc={doc!} draft={draft} setDraft={setDraft} />}
      {doc?.request?.notes?.length ? (
        <p className={s.attached}>
          <Sub>메모</Sub> {doc.request.notes.join(' · ')}
        </p>
      ) : null}
      {st && (
        <Fold id={'docs-values-' + row.key} label="바꾼 값 보기">
          <ul className={s.values}>
            {Object.entries(st.values)
              .filter(([, v]) => v !== '' && v != null)
              .map(([k, v]) => (
                <li key={k}>
                  <span>{k}</span> {String(v)}
                  {st.sources?.[k] && <Sub> · {st.sources[k]}</Sub>}
                </li>
              ))}
          </ul>
          <Sub>결과 폴더: {st.outDir}</Sub>
        </Fold>
      )}
    </section>
  )
}

/**
 * "지금 만들기" 버튼과 진행 상태. 저장하지 않은 답이 있으면 먼저 저장한다.
 * 실제로 만드는 것은 PC 프로그램(tools/siv/watch.mjs)이라, 꺼져 있으면 켜질 때까지 기다린다고 알린다
 */
function BuildBar({ row, hasConfirmed, draft, clearDraft }: { row: Row; hasConfirmed: boolean; draft: Record<string, string>; clearDraft: () => void }) {
  const folder = row.doc?.folder || siteFolderName(row.site)
  const build = useDocs((d) => d.builds[folder])
  const watcherAt = useDocs((d) => d.watcherAt)
  const [asking, setAsking] = useState(false)
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState('')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(id)
  }, [])
  const alive = watcherAlive(watcherAt, now)
  const busy = isBuilding(build)

  const start = async () => {
    setAsking(false)
    setSending(true)
    setErr('')
    try {
      if (row.doc && Object.keys(draft).length) {
        await saveAnswers(row.doc, draft)
        clearDraft()
      }
      await requestBuild(folder)
    } catch (e) {
      setErr('요청하지 못했어요: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setSending(false)
    }
  }

  const minutes = build?.startedAt ? Math.max(0, Math.floor((now - Date.parse(build.startedAt)) / 60000)) : 0
  return (
    <div className={s.build} aria-live="polite">
      {asking ? (
        <ConfirmLine message="다시 만들면 눌러 둔 확인이 풀려요. 지금 파일은 '이전 결과' 폴더에 남아요." confirmLabel="다시 만들기" onConfirm={start} onCancel={() => setAsking(false)} />
      ) : (
        <Button
          size="sm"
          variant="solid"
          disabled={busy || sending || !row.buildable}
          title={row.buildable ? '이 기관 자료만 바로 만들어요 (5~10분)' : 'To Do 에 다가오는 SIV 일정이 있어야 만들 수 있어요'}
          onClick={() => (hasConfirmed ? setAsking(true) : void start())}
        >
          {busy ? '만드는 중…' : row.doc?.status ? '지금 다시 만들기' : '지금 만들기'}
        </Button>
      )}
      {!row.buildable && !busy && <Sub>To Do 에 다가오는 SIV 일정이 있어야 만들 수 있어요</Sub>}
      {build?.state === 'queued' && (
        <>
          <Sub>{alive ? '차례를 기다리는 중이에요' : 'PC 프로그램이 꺼져 있어요. 켜지면 바로 시작해요 (PC 를 껐다 켜거나 다시 로그인해 보세요)'}</Sub>
          <Button size="sm" variant="ghost" onClick={() => cancelBuild(folder)}>
            요청 취소
          </Button>
        </>
      )}
      {build?.state === 'running' && <Sub>{alive ? `만드는 중이에요 · ${minutes ? minutes + '분째' : '방금 시작'} (보통 5~10분). 다른 화면을 봐도 계속돼요` : 'PC 프로그램이 응답하지 않아요. PC 가 켜져 있는지 확인해 주세요'}</Sub>}
      {build?.state === 'done' && build.finishedAt && (
        <Sub>
          ✓ {md(localDay(build.finishedAt))} {localHM(build.finishedAt)} · {build.message}
        </Sub>
      )}
      {build?.state === 'failed' && <span className={s.warn}>{build.message}</span>}
      {err && <span className={s.warn}>{err}</span>}
    </div>
  )
}

/**
 * 참고 파일: 종류마다 어떤 빈 값을 채울 수 있는지 보여 주고, 한 번에 여러 개를 넣는다.
 * 종류는 파일 이름으로 정해지고 바꿀 수 있다. 값은 "지금 다시 만들기" 때 읽는다
 */
function RefFiles({ row, project }: { row: Row; project: string }) {
  const doc = row.doc
  const folder = doc?.folder || siteFolderName(row.site)
  const building = useDocs((d) => isBuilding(d.builds[folder]))
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [over, setOver] = useState(false)
  const missing = doc?.status?.missing
  const files = (doc?.attached || []).map((name) => ({ name, kind: doc?.request?.files.find((f) => f.name === name)?.kind ?? guessFileKind(name) }))
  const locked = busy || building

  const run = async (what: () => Promise<void>, done: string) => {
    setBusy(true)
    setMsg('')
    try {
      await what()
      setMsg(done)
    } catch (e) {
      setMsg('하지 못했어요: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setBusy(false)
    }
  }
  const add = (list: File[]) => {
    if (!list.length || locked) return
    const bad = list.filter((f) => !isReadableFile(f.name))
    const good = list.filter((f) => isReadableFile(f.name))
    const badMsg = bad.length ? `${bad.map((f) => f.name).join(', ')} 은(는) 읽을 수 없는 형식이라 넣지 않았어요. ${READABLE_HINT}.` : ''
    if (!good.length) return setMsg(badMsg)
    void run(() => addDocRequest(project, row.site, row.visit?.id, good, ''), `${good.length}개를 넣었어요. 종류가 맞는지 보고 만들기를 누르면 값을 읽어 채워요. ${badMsg}`)
  }

  return (
    <div
      className={over ? s.refs + ' ' + s.refsOver : s.refs}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(false)
        add([...e.dataTransfer.files])
      }}
    >
      <div className={s.refsHead}>
        <span>참고 파일 {files.length || ''}</span>
        <input
          ref={ref}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            add([...(e.target.files || [])])
            e.target.value = ''
          }}
        />
        <Button size="sm" disabled={locked} onClick={() => ref.current?.click()}>
          {busy ? '처리 중…' : '+ 파일 추가'}
        </Button>
        <Sub>{building ? '만드는 중에는 바꿀 수 없어요' : '여러 개를 고르거나 여기로 끌어다 놓으세요'}</Sub>
      </div>
      <ul className={s.kinds}>
        {DOC_FILE_KINDS.filter((k) => k.fills.length).map((k) => {
          const has = files.some((f) => f.kind === k.kind)
          const can = missing ? fillsMissing(k.kind, missing) : k.fills
          return (
            <li key={k.kind} title={k.hint} className={!has && can.length ? s.kindOpen : undefined}>
              <strong>
                {has ? '✓ ' : ''}
                {k.label}
              </strong>{' '}
              <span>{can.length ? can.join(', ') : '채울 값 없음'}</span>
            </li>
          )
        })}
      </ul>
      {files.map((f) => (
        <div key={f.name} className={s.refRow}>
          <select aria-label={f.name + ' 종류'} value={f.kind} disabled={locked} onChange={(e) => doc && void run(() => setFileKind(doc, f.name, e.target.value as DocFileKind), '종류를 바꿨어요.')}>
            {DOC_FILE_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
          <span title={f.name}>
            {f.name}
            {!isReadableFile(f.name) && <em> · 읽을 수 없는 형식</em>}
          </span>
          <IconButton variant="mini" label={f.name + ' 빼기'} title="빼기 (지우지 않고 '뺀 파일' 폴더로 옮겨요)" disabled={locked} onClick={() => doc && void run(() => excludeFile(doc, f.name), "뺐어요. 파일은 '뺀 파일' 폴더에 있어요. 다시 만들면 이 파일의 값은 쓰지 않아요.")}>
            ×
          </IconButton>
        </div>
      ))}
      {msg && (
        <p className={s.info} role="status">
          {msg}
        </p>
      )}
    </div>
  )
}

interface ChecksProps {
  doc: DocSite
  /** 적었지만 아직 저장하지 않은 답 (지금 만들기를 누르면 함께 저장된다) */
  draft: Record<string, string>
  setDraft: (f: (d: Record<string, string>) => Record<string, string>) => void
}

/** 채우지 못한 값(답 적기)·여쭤볼 것·검사 결과 */
function Checks({ doc, draft, setDraft }: ChecksProps) {
  const st = doc.status!
  const answers: Record<string, string> = { ...(doc.request?.answers || {}), ...draft }
  const [saved, setSaved] = useState(false)
  const failed = st.checks.render.filter((r) => !r.ok)
  const left = st.checks.leftovers
  const ask = [...st.missing, ...(st.assumed || []).filter((k) => !st.missing.includes(k))]
  return (
    <>
      {(failed.length > 0 || left.length > 0) && (
        <div className={s.blocked}>
          <strong>전달 보류</strong>
          {failed.map((r) => (
            <div key={r.file}>열리지 않음: {r.file} ({r.error})</div>
          ))}
          {left.slice(0, 5).map((h, i) => (
            <div key={i}>
              이전 기관 정보 남음: {h.file} · "{h.term}" · …{h.context}…
            </div>
          ))}
        </div>
      )}
      {st.warnings.length > 0 && (
        <ul className={s.warnList}>
          {st.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
      {(st.questions || []).length > 0 && (
        <ul className={s.questions}>
          {st.questions!.map((q, i) => (
            <li key={i}>❓ {q}</li>
          ))}
        </ul>
      )}
      {ask.length > 0 && (
        <div className={s.missing}>
          <Sub>
            채우지 못한 값{st.assumed?.length ? ' · 임시로 넣은 값' : ''} — 적고 지금 다시 만들기를 누르면 바로 반영돼요
          </Sub>
          <div className={s.answerGrid}>
            {ask.map((k) => (
              <label key={k}>
                <span>
                  {k}
                  {!st.missing.includes(k) && <em> (임시: {st.values[k]})</em>}
                </span>
                <Input
                  size="sm"
                  value={answers[k] || ''}
                  onChange={(e) => {
                    setSaved(false)
                    setDraft((a) => ({ ...a, [k]: e.target.value }))
                  }}
                  placeholder={st.missing.includes(k) ? '값' : '맞으면 비워 두기'}
                />
              </label>
            ))}
          </div>
          <Button
            size="sm"
            onClick={async () => {
              await saveAnswers(doc, draft)
              setDraft(() => ({}))
              setSaved(true)
            }}
          >
            {saved ? '저장했어요' : '답 저장'}
          </Button>
        </div>
      )}
    </>
  )
}

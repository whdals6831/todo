import { create } from 'zustand'
import { nowIso } from '@/domain/date.ts'
import { guessFileKind, type DocFileKind } from '@/domain/docFiles.ts'
import { allConfirmed, buildState, sameDocSite, siteFolderName, type DocBuild, type DocConfirm, type DocRequest, type DocStatus, type MasterInfo } from '@/domain/docs.ts'
import { findWorkFolder, folderSupported, freeName, listDirs, listFiles, moveFile, permission, pickRoot, readJson, removeFile, savedRoot, writeFile, writeJson } from './folder.ts'

export interface DocSite {
  folder: string
  request: DocRequest | null
  status: DocStatus | null
  confirm: DocConfirm | null
  attached: string[]
}

interface DocsState {
  /** none 폴더 없음 · prompt 허용 필요 · wrong 작업 폴더가 아님 · ready 읽음 · unsupported 브라우저 미지원 */
  conn: 'none' | 'prompt' | 'wrong' | 'ready' | 'unsupported' | 'loading'
  rootName: string
  master: MasterInfo | null
  masterNew: string[]
  sites: DocSite[]
  /** "지금 만들기" 진행 (기관 폴더 이름 → 상태) */
  builds: Record<string, DocBuild>
  /** PC 프로그램이 마지막으로 켜져 있다고 표시한 시각 */
  watcherAt: string
  error: string
  loadedAt: number
}

export const useDocs = create<DocsState>()(() => ({ conn: 'loading', rootName: '', master: null, masterNew: [], sites: [], builds: {}, watcherAt: '', error: '', loadedAt: 0 }))

/** 사용자가 고른 폴더 (허용은 이 폴더에 받는다) */
let picked: FileSystemDirectoryHandle | null = null
/** 실제 작업 폴더 (고른 폴더이거나 그 안의 Document). 찾지 못하면 null 이라 아무것도 쓰지 않는다 */
let root: FileSystemDirectoryHandle | null = null

/** 고른 폴더에서 작업 폴더를 찾아 읽는다 */
async function openPicked() {
  root = picked && (await findWorkFolder(picked))
  useDocs.setState({ builds: {}, watcherAt: '', error: '' })
  if (root) await loadDocs()
  else useDocs.setState({ conn: 'wrong', rootName: picked?.name || '', master: null, masterNew: [], sites: [] })
}

const REQUESTS = ['_job', '요청']
const PROGRESS = ['_job', '진행']

/** "지금 만들기" 진행만 다시 읽는다 (자주 부르므로 작은 파일만). 방금 끝난 기관이 있으면 전체를 다시 읽는다 */
export async function loadBuilds() {
  if (!root) return
  const [reqs, progs, beat] = await Promise.all([listFiles(root, REQUESTS), listFiles(root, PROGRESS), readJson<{ at: string }>(root, ['_job', 'watcher.json'])])
  const names = new Set([...reqs, ...progs].filter((n) => n.endsWith('.json')))
  const builds: Record<string, DocBuild> = {}
  const prev = useDocs.getState().builds
  let finished = false
  for (const n of names) {
    const folder = n.slice(0, -5)
    const [req, prog] = await Promise.all([
      reqs.includes(n) ? readJson<{ requestedAt: string }>(root, [...REQUESTS, n]) : null,
      progs.includes(n) ? readJson<DocBuild>(root, [...PROGRESS, n]) : null,
    ])
    /* PC 프로그램이 파일을 바꾸는 순간이라 못 읽었으면 앞의 상태를 그대로 둔다 */
    const b = buildState(req, prog) ?? prev[folder]
    if (!b) continue
    builds[folder] = b
    if (b.finishedAt && b.finishedAt !== prev[folder]?.finishedAt) finished = true
  }
  /* 켜짐 표시도 바뀌는 순간에 못 읽으면 앞의 값을 쓴다 (1분이 지나면 꺼진 것으로 보인다) */
  useDocs.setState((d) => ({ builds, watcherAt: beat?.at || d.watcherAt }))
  return finished
}

/** 버튼: 이 기관 자료를 지금 만들어 달라고 요청을 남긴다 */
export async function requestBuild(folder: string) {
  if (!root) return
  await writeJson(root, [...REQUESTS, folder + '.json'], { requestedAt: nowIso() })
  await loadBuilds()
}

/** 버튼: 아직 시작하지 않은 요청을 취소한다 */
export async function cancelBuild(folder: string) {
  if (!root) return
  await removeFile(root, [...REQUESTS, folder + '.json'])
  await loadBuilds()
}

/** 폴더 안 기록을 모두 다시 읽는다 */
export async function loadDocs() {
  if (!root) return
  try {
    const folders = await listDirs(root, ['기관'])
    const sites = await Promise.all(
      folders.map(async (folder): Promise<DocSite> => {
        const base = ['기관', folder]
        const [request, status, confirm, attached] = await Promise.all([
          readJson<DocRequest>(root!, [...base, 'request.json']),
          readJson<DocStatus>(root!, [...base, 'status.json']),
          readJson<DocConfirm>(root!, [...base, 'confirm.json']),
          listFiles(root!, [...base, '첨부']),
        ])
        return { folder, request, status, confirm, attached }
      }),
    )
    const master = await readJson<MasterInfo>(root, ['master', 'master.json'])
    const masterNew = await listFiles(root, ['master', '새 파일'])
    await loadBuilds()
    useDocs.setState({ conn: 'ready', rootName: root.name, master, masterNew, sites, error: '', loadedAt: Date.now() })
  } catch (e) {
    useDocs.setState({ error: '폴더를 읽지 못했어요: ' + (e instanceof Error ? e.message : String(e)) })
  }
}

/** 앱을 열 때: 기억해 둔 폴더가 이미 허용돼 있으면 조용히 읽는다 (묻지 않는다) */
export async function initDocs() {
  if (!folderSupported()) return useDocs.setState({ conn: 'unsupported' })
  picked = await savedRoot()
  if (!picked) return useDocs.setState({ conn: 'none' })
  const p = await permission(picked as never, false).catch(() => 'prompt' as const)
  if (p !== 'granted') return useDocs.setState({ conn: 'prompt', rootName: picked.name })
  await openPicked()
}

/** 버튼: 폴더 고르기 */
export async function connectFolder() {
  try {
    picked = await pickRoot()
    await openPicked()
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    useDocs.setState({ error: '폴더를 연결하지 못했어요: ' + (e instanceof Error ? e.message : String(e)) })
  }
}

/** 버튼: 기억한 폴더 다시 허용 */
export async function allowFolder() {
  if (!picked) return connectFolder()
  const p = await permission(picked as never, true).catch(() => 'denied' as const)
  if (p === 'granted') await openPicked()
  else useDocs.setState({ conn: 'prompt' })
}

/**
 * 기관 추가: 첨부 파일을 그 기관 폴더의 "첨부"에 넣고 request.json 에 기록한다.
 * 같은 기관 폴더가 이미 있으면 파일만 더한다
 */
export async function addDocRequest(project: string, site: string, visitId: string | undefined, files: File[], note: string) {
  if (!root) throw new Error('작업 폴더가 연결되지 않았어요')
  /* 이름을 조금 다르게 적어도 이미 있는 그 기관 폴더에 넣는다 */
  const folder = useDocs.getState().sites.find((x) => x.folder === siteFolderName(site) || sameDocSite(x.folder, site))?.folder || siteFolderName(site)
  const base = ['기관', folder]
  const prev = await readJson<DocRequest>(root, [...base, 'request.json'])
  const taken = await listFiles(root, [...base, '첨부'])
  const at = nowIso()
  const saved: DocRequest['files'] = []
  for (const f of files) {
    const name = freeName(f.name, taken)
    taken.push(name)
    await writeFile(root, [...base, '첨부', name], f)
    saved.push({ name, addedAt: at, kind: guessFileKind(f.name) })
  }
  const req: DocRequest = {
    project,
    site: prev?.site || site,
    visitId: visitId || prev?.visitId,
    files: [...(prev?.files || []), ...saved],
    answers: prev?.answers || {},
    notes: note ? [...(prev?.notes || []), note] : prev?.notes || [],
    updatedAt: at,
  }
  await writeJson(root, [...base, 'request.json'], req)
  await loadDocs()
}

/** 기관 기록에서 바뀐 부분만 고쳐 쓴다. 화면이 아니라 지금 폴더의 기록을 읽어 고친다 */
async function patchRequest(s: DocSite, change: (r: DocRequest) => Partial<DocRequest>) {
  if (!root) return
  const path = ['기관', s.folder, 'request.json']
  const cur: DocRequest = (await readJson<DocRequest>(root, path)) ?? {
    project: s.status?.project || '', site: s.status?.site || s.folder, visitId: s.status?.visitId, files: [], answers: {}, notes: [], updatedAt: '',
  }
  await writeJson(root, path, { ...cur, ...change(cur), updatedAt: nowIso() } satisfies DocRequest)
}

/** 참고 파일의 종류를 바꾼다 */
export async function setFileKind(s: DocSite, name: string, kind: DocFileKind) {
  await patchRequest(s, (r) => ({
    files: r.files.some((f) => f.name === name) ? r.files.map((f) => (f.name === name ? { ...f, kind } : f)) : [...r.files, { name, addedAt: nowIso(), kind }],
  }))
  await loadDocs()
}

/** 참고 파일을 뺀다: 지우지 않고 "뺀 파일" 폴더로 옮긴다 (다시 만들 때 쓰지 않는다) */
export async function excludeFile(s: DocSite, name: string) {
  if (!root) return
  const taken = await listFiles(root, ['기관', s.folder, '뺀 파일'])
  await moveFile(root, ['기관', s.folder, '첨부', name], ['기관', s.folder, '뺀 파일'], freeName(name, taken))
  await patchRequest(s, (r) => ({ files: r.files.filter((f) => f.name !== name) }))
  await loadDocs()
}

/** 채우지 못한 값에 답을 적는다 (다음 자동 작업 때 다시 만든다) */
export async function saveAnswers(s: DocSite, answers: Record<string, string>) {
  if (!root) return
  const site = s.request?.site || s.status?.site || s.folder
  const req: DocRequest = {
    project: s.request?.project || s.status?.project || '',
    site,
    visitId: s.request?.visitId || s.status?.visitId,
    files: s.request?.files || [],
    notes: s.request?.notes || [],
    /* 비운 답은 지운다 */
    answers: Object.fromEntries(Object.entries({ ...(s.request?.answers || {}), ...answers }).filter(([, v]) => v.trim())),
    updatedAt: nowIso(),
  }
  await writeJson(root, ['기관', s.folder, 'request.json'], req)
  await loadDocs()
}

/** 자료 하나 확인 (또는 확인 취소) */
export async function setConfirmed(s: DocSite, key: string, on: boolean) {
  if (!root || !s.status) return
  const prev = s.confirm && s.confirm.builtAt === s.status.builtAt ? s.confirm.items : {}
  const items = { ...prev }
  if (on) items[key] = nowIso()
  else delete items[key]
  await writeJson(root, ['기관', s.folder, 'confirm.json'], { builtAt: s.status.builtAt, items } satisfies DocConfirm)
  await loadDocs()
}

/** 새 마스터 파일 올리기: master/새 파일 에 넣어 두면 다음 자동 작업이 마스터에 합친다 */
export async function uploadMaster(files: File[]) {
  if (!root) throw new Error('작업 폴더가 연결되지 않았어요')
  const taken = await listFiles(root, ['master', '새 파일'])
  for (const f of files) {
    const name = freeName(f.name, taken)
    taken.push(name)
    await writeFile(root, ['master', '새 파일', name], f)
  }
  await loadDocs()
}

/** 확인할 자료가 남은 기관 수 (메뉴 숫자) */
export const docsPending = (sites: DocSite[]) => sites.filter((s) => s.status && !allConfirmed(s.status, s.confirm)).length

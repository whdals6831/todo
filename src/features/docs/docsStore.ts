import { create } from 'zustand'
import { nowIso } from '@/domain/date.ts'
import { allConfirmed, siteFolderName, type DocConfirm, type DocRequest, type DocStatus, type MasterInfo } from '@/domain/docs.ts'
import { folderSupported, freeName, listDirs, listFiles, permission, pickRoot, readJson, savedRoot, writeFile, writeJson } from './folder.ts'

export interface DocSite {
  folder: string
  request: DocRequest | null
  status: DocStatus | null
  confirm: DocConfirm | null
  attached: string[]
}

interface DocsState {
  /** none 폴더 없음 · prompt 허용 필요 · ready 읽음 · unsupported 브라우저 미지원 */
  conn: 'none' | 'prompt' | 'ready' | 'unsupported' | 'loading'
  rootName: string
  master: MasterInfo | null
  masterNew: string[]
  sites: DocSite[]
  error: string
  loadedAt: number
}

export const useDocs = create<DocsState>()(() => ({ conn: 'loading', rootName: '', master: null, masterNew: [], sites: [], error: '', loadedAt: 0 }))

let root: FileSystemDirectoryHandle | null = null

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
    useDocs.setState({ conn: 'ready', rootName: root.name, master, masterNew, sites, error: '', loadedAt: Date.now() })
  } catch (e) {
    useDocs.setState({ error: '폴더를 읽지 못했어요: ' + (e instanceof Error ? e.message : String(e)) })
  }
}

/** 앱을 열 때: 기억해 둔 폴더가 이미 허용돼 있으면 조용히 읽는다 (묻지 않는다) */
export async function initDocs() {
  if (!folderSupported()) return useDocs.setState({ conn: 'unsupported' })
  root = await savedRoot()
  if (!root) return useDocs.setState({ conn: 'none' })
  const p = await permission(root as never, false).catch(() => 'prompt' as const)
  if (p !== 'granted') return useDocs.setState({ conn: 'prompt', rootName: root.name })
  await loadDocs()
}

/** 버튼: 폴더 고르기 */
export async function connectFolder() {
  try {
    root = await pickRoot()
    await loadDocs()
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    useDocs.setState({ error: '폴더를 연결하지 못했어요: ' + (e instanceof Error ? e.message : String(e)) })
  }
}

/** 버튼: 기억한 폴더 다시 허용 */
export async function allowFolder() {
  if (!root) return connectFolder()
  const p = await permission(root as never, true).catch(() => 'denied' as const)
  if (p === 'granted') await loadDocs()
  else useDocs.setState({ conn: 'prompt' })
}

/**
 * 기관 추가: 첨부 파일을 그 기관 폴더의 "첨부"에 넣고 request.json 에 기록한다.
 * 같은 기관 폴더가 이미 있으면 파일만 더한다
 */
export async function addDocRequest(project: string, site: string, visitId: string | undefined, files: File[], note: string) {
  if (!root) throw new Error('작업 폴더가 연결되지 않았어요')
  const folder = siteFolderName(site)
  const base = ['기관', folder]
  const prev = await readJson<DocRequest>(root, [...base, 'request.json'])
  const taken = await listFiles(root, [...base, '첨부'])
  const at = nowIso()
  const saved: { name: string; addedAt: string }[] = []
  for (const f of files) {
    const name = freeName(f.name, taken)
    taken.push(name)
    await writeFile(root, [...base, '첨부', name], f)
    saved.push({ name, addedAt: at })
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
    answers: { ...(s.request?.answers || {}), ...answers },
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

import type { Attachment } from '../types/domain.ts'
import { supabase } from './supabase/client.ts'

/*
 * 첨부파일 올리기·열기·지우기.
 *  - 로그인해서 쓰면 Supabase Storage 의 비공개 attachments 통에 "본인 id/폴더/무작위이름.확장자" 로 둔다
 *    (한글 파일 이름은 Storage 위치에 못 쓰므로 원래 이름은 name 에만 둔다)
 *  - 로그인 없이 이 브라우저에 저장하면 작은 파일만 data: 주소로 그대로 둔다
 */

const BUCKET = 'attachments'
export const MAX_FILE = 20 * 1024 * 1024
const MAX_LOCAL = 2 * 1024 * 1024

export const sizeLabel = (n: number) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + 'KB' : (n / 1024 / 1024).toFixed(1) + 'MB')

const readDataUrl = (f: File) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result))
    r.onerror = () => no(r.error)
    r.readAsDataURL(f)
  })

async function uid() {
  const { data } = await supabase!.auth.getSession()
  const id = data.session?.user.id
  if (!id) throw new Error('로그인이 필요해요')
  return id
}

/** 파일 하나를 올리고 첨부 정보를 돌려준다 */
export async function uploadFile(file: File, folder: string): Promise<Attachment> {
  if (file.size > MAX_FILE) throw new Error(`${file.name}: ${sizeLabel(MAX_FILE)}까지만 올릴 수 있어요`)
  if (!supabase) {
    if (file.size > MAX_LOCAL) throw new Error(`${file.name}: 로그인 없이 쓸 때는 ${sizeLabel(MAX_LOCAL)}까지만 돼요`)
    return { name: file.name, path: await readDataUrl(file), size: file.size }
  }
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(file.name)?.[0] ?? ''
  const path = `${await uid()}/${folder}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}${ext.toLowerCase()}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined })
  if (error) throw new Error(`${file.name}: 올리지 못했어요 (${error.message})`)
  return { name: file.name, path, size: file.size }
}

/** 브라우저에서 바로 보이는 파일 (그 밖의 파일은 원래 이름으로 내려받는다) */
const VIEW = /\.(pdf|png|jpe?g|gif|webp|bmp|txt)$/i

/** 연다: PDF·사진은 새 창에서, 나머지(엑셀·워드·메일 등)는 원래 이름으로 내려받기 */
export async function openFile(a: Attachment) {
  if (a.path.startsWith('data:')) {
    const link = document.createElement('a')
    link.href = a.path
    link.download = a.name
    link.click()
    return
  }
  const view = VIEW.test(a.name)
  /* 기다린 뒤에 새 창을 열면 팝업 차단에 걸리므로 빈 창을 먼저 연다 */
  const w = view ? window.open('', '_blank') : null
  const { data, error } = await supabase!.storage.from(BUCKET).createSignedUrl(a.path, 60 * 5, view ? undefined : { download: a.name })
  if (error || !data) {
    w?.close()
    throw new Error(`${a.name}: 열지 못했어요${error ? ' (' + error.message + ')' : ''}`)
  }
  if (w) w.location.href = data.signedUrl
  else {
    const link = document.createElement('a')
    link.href = data.signedUrl
    link.click()
  }
}

/** Storage 에서 지운다 (data: 주소는 지울 것이 없다). 실패해도 메모 쪽은 그대로 진행한다 */
export async function removeFiles(list: Attachment[] | undefined) {
  const paths = (list || []).map((a) => a.path).filter((p) => !p.startsWith('data:'))
  if (!paths.length || !supabase) return
  await supabase.storage.from(BUCKET).remove(paths).catch(() => {})
}

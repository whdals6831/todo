/*
 * PC 작업 폴더(Document)를 브라우저에서 읽고 쓴다 (File System Access API — Chrome·Edge).
 * 처음 한 번 폴더를 고르면 그 연결(handle)을 IndexedDB 에 기억하고, 다음부터는 허용만 다시 받는다.
 * 폴더 안 내용은 이 PC 에만 있고 서버(Supabase)에는 올라가지 않는다.
 */

type Perm = 'granted' | 'prompt' | 'denied'
interface PermHandle {
  queryPermission(o: { mode: 'readwrite' }): Promise<Perm>
  requestPermission(o: { mode: 'readwrite' }): Promise<Perm>
}
type Dir = FileSystemDirectoryHandle & PermHandle
declare global {
  interface Window {
    showDirectoryPicker?: (o?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<FileSystemDirectoryHandle>
  }
}

const DB = 'todo-docs'
const STORE = 'handles'
const KEY = 'root'

function idb<T>(fn: (s: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode = 'readonly'): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
      tx.oncomplete = () => open.result.close()
    }
  })
}

/** 이 브라우저가 폴더 연결을 지원하나 (Chrome·Edge) */
export const folderSupported = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'

/** 기억해 둔 작업 폴더 (없으면 null) */
export async function savedRoot(): Promise<Dir | null> {
  try {
    return ((await idb((s) => s.get(KEY))) as Dir | undefined) ?? null
  } catch {
    return null
  }
}

/** 폴더를 골라 기억한다 */
export async function pickRoot(): Promise<Dir> {
  const h = (await window.showDirectoryPicker!({ id: 'todo-docs', mode: 'readwrite', startIn: 'desktop' })) as Dir
  await idb((s) => s.put(h, KEY), 'readwrite')
  return h
}

/** 권한 상태. ask=true 면 (버튼을 누른 때) 허용을 묻는다 */
export async function permission(h: Dir, ask: boolean): Promise<Perm> {
  const q = await h.queryPermission({ mode: 'readwrite' })
  if (q === 'granted' || !ask) return q
  return h.requestPermission({ mode: 'readwrite' })
}

async function dirAt(root: FileSystemDirectoryHandle, path: string[], create: boolean) {
  let d = root
  for (const p of path) d = await d.getDirectoryHandle(p, { create })
  return d
}

const isWorkFolder = async (d: FileSystemDirectoryHandle) => (await listFiles(d, ['master'])).includes('master.json')

/**
 * 고른 폴더에서 실제 작업 폴더를 찾는다: 고른 폴더가 작업 폴더면 그대로, 한 단계 바깥(Claude)이면 그 안의 Document.
 * 둘 다 아니면 null — 엉뚱한 폴더에 요청·첨부를 쓰면 PC 프로그램이 보지 못한다
 */
export async function findWorkFolder(picked: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle | null> {
  if (await isWorkFolder(picked)) return picked
  try {
    const inner = await picked.getDirectoryHandle('Document')
    return (await isWorkFolder(inner)) ? inner : null
  } catch {
    return null
  }
}

/** 폴더 안 하위 폴더 이름들 (없으면 빈 목록) */
export async function listDirs(root: FileSystemDirectoryHandle, path: string[]): Promise<string[]> {
  try {
    const d = await dirAt(root, path, false)
    const out: string[] = []
    for await (const [name, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) if (h.kind === 'directory') out.push(name)
    return out
  } catch {
    return []
  }
}

/** 폴더 안 파일 이름들 (없으면 빈 목록) */
export async function listFiles(root: FileSystemDirectoryHandle, path: string[]): Promise<string[]> {
  try {
    const d = await dirAt(root, path, false)
    const out: string[] = []
    for await (const [name, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) if (h.kind === 'file') out.push(name)
    return out.sort()
  } catch {
    return []
  }
}

export async function readText(root: FileSystemDirectoryHandle, path: string[]): Promise<string | null> {
  try {
    const d = await dirAt(root, path.slice(0, -1), false)
    const f = await (await d.getFileHandle(path[path.length - 1])).getFile()
    return await f.text()
  } catch {
    return null
  }
}

export async function readJson<T>(root: FileSystemDirectoryHandle, path: string[]): Promise<T | null> {
  const t = await readText(root, path)
  if (t == null) return null
  try {
    return JSON.parse(t.replace(/^﻿/, '')) as T
  } catch {
    return null
  }
}

/** 파일 쓰기 (폴더가 없으면 만든다) */
export async function writeFile(root: FileSystemDirectoryHandle, path: string[], data: Blob | string) {
  const d = await dirAt(root, path.slice(0, -1), true)
  const fh = await d.getFileHandle(path[path.length - 1], { create: true })
  const w = await fh.createWritable()
  await w.write(data)
  await w.close()
}

export const writeJson = (root: FileSystemDirectoryHandle, path: string[], o: unknown) => writeFile(root, path, JSON.stringify(o, null, 2))

/** 파일을 지운다 (없으면 그대로) */
export async function removeFile(root: FileSystemDirectoryHandle, path: string[]) {
  try {
    await (await dirAt(root, path.slice(0, -1), false)).removeEntry(path[path.length - 1])
  } catch {
    /* 이미 없음 */
  }
}

/** 파일을 다른 폴더로 옮긴다 (복사 후 지움) */
export async function moveFile(root: FileSystemDirectoryHandle, from: string[], toDir: string[], newName?: string) {
  const src = await dirAt(root, from.slice(0, -1), false)
  const name = from[from.length - 1]
  const f = await (await src.getFileHandle(name)).getFile()
  await writeFile(root, [...toDir, newName || name], f)
  await src.removeEntry(name)
}

/** 같은 이름이 있으면 "이름 (2).확장자" 처럼 비어 있는 이름 */
export function freeName(name: string, taken: string[]) {
  if (!taken.includes(name)) return name
  const m = /^(.*?)(\.[^.]*)?$/.exec(name)!
  for (let i = 2; ; i++) {
    const n = `${m[1]} (${i})${m[2] || ''}`
    if (!taken.includes(n)) return n
  }
}

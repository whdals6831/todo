// Outlook 메일 파일(.msg)에서 제목·받는 사람·참조·본문만 읽는다 (Outlook 을 열지 않고, 파일도 바꾸지 않는다).
// .msg 는 폴더처럼 생긴 파일(Compound File Binary)이고, 값마다 정해진 이름의 조각(__substg1.0_…)으로 들어 있다.
import { readFileSync } from 'node:fs'

const FREE = 0xfffffffa // 이 값 이상은 끝·빈칸 표시

/** Compound File 을 { 이름: Buffer } 가 들어 있는 폴더 나무로 읽는다 */
function readCfb(buf) {
  if (buf.length < 512 || buf.readUInt32BE(0) !== 0xd0cf11e0) throw new Error('Outlook 메일 파일(.msg)이 아닙니다')
  const size = 1 << buf.readUInt16LE(30)
  const miniSize = 1 << buf.readUInt16LE(32)
  const cutoff = buf.readUInt32LE(56)
  const sector = (n) => buf.subarray((n + 1) * size, (n + 2) * size)
  const perSector = size / 4

  const fatSectors = []
  for (let i = 0; i < 109; i++) {
    const n = buf.readUInt32LE(76 + i * 4)
    if (n < FREE) fatSectors.push(n)
  }
  let next = buf.readUInt32LE(68)
  for (let guard = buf.readUInt32LE(72); guard > 0 && next < FREE; guard--) {
    const s = sector(next)
    for (let i = 0; i < perSector - 1; i++) {
      const n = s.readUInt32LE(i * 4)
      if (n < FREE) fatSectors.push(n)
    }
    next = s.readUInt32LE((perSector - 1) * 4)
  }
  const fat = fatSectors.flatMap((n) => {
    const s = sector(n)
    return Array.from({ length: Math.floor(s.length / 4) }, (_, i) => s.readUInt32LE(i * 4))
  })
  /** 이어진 조각 번호들 (깨진 파일에서 끝없이 돌지 않게 막는다) */
  const chain = (start, table) => {
    const out = []
    for (let n = start; n < FREE && out.length <= table.length; n = table[n] ?? FREE) out.push(n)
    return out
  }
  const stream = (start) => Buffer.concat(chain(start, fat).map(sector))

  const dir = stream(buf.readUInt32LE(48))
  const entries = []
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const len = dir.readUInt16LE(o + 64)
    entries.push({
      name: len > 2 ? dir.toString('utf16le', o, o + len - 2) : '',
      type: dir[o + 66], left: dir.readUInt32LE(o + 68), right: dir.readUInt32LE(o + 72), child: dir.readUInt32LE(o + 76),
      start: dir.readUInt32LE(o + 116), size: dir.readUInt32LE(o + 120),
    })
  }
  const mini = stream(entries[0].start)
  const mf = buf.readUInt32LE(60) < FREE ? stream(buf.readUInt32LE(60)) : Buffer.alloc(0)
  const miniFat = Array.from({ length: Math.floor(mf.length / 4) }, (_, i) => mf.readUInt32LE(i * 4))
  const data = (e) =>
    e.size < cutoff
      ? Buffer.concat(chain(e.start, miniFat).map((n) => mini.subarray(n * miniSize, (n + 1) * miniSize))).subarray(0, e.size)
      : stream(e.start).subarray(0, e.size)

  const seen = new Set()
  const folder = (first) => {
    const out = { streams: new Map(), folders: new Map() }
    const todo = [first]
    while (todo.length) {
      const id = todo.pop()
      const e = entries[id]
      if (!e || seen.has(id)) continue
      seen.add(id)
      todo.push(e.left, e.right)
      if (e.type === 1) out.folders.set(e.name, folder(e.child))
      else if (e.type === 2) out.streams.set(e.name, data(e))
    }
    return out
  }
  return folder(entries[0].child)
}

/** 글자 값: 유니코드(001F)가 있으면 그것, 없으면 옛 한글 코드(001E) */
function text(f, id) {
  const u = f.streams.get(`__substg1.0_${id}001F`)
  if (u) return u.toString('utf16le').replace(/\0+$/, '')
  const a = f.streams.get(`__substg1.0_${id}001E`)
  return a ? new TextDecoder('euc-kr').decode(a).replace(/\0+$/, '') : ''
}

/** 숫자 값 (받는 사람 종류 등) */
function number(f, id, header) {
  const p = f.streams.get('__properties_version1.0')
  for (let o = header; p && o + 16 <= p.length; o += 16) if (p.readUInt16LE(o + 2) === id && p.readUInt16LE(o) === 3) return p.readInt32LE(o + 8)
  return null
}

/** { subject, to: [{ name, email }], cc: [...], body } — 받는 사람의 주소를 알 수 없으면 email 은 "" */
export function readMsg(src) {
  const root = readCfb(Buffer.isBuffer(src) ? src : readFileSync(src))
  const people = [...root.folders]
    .filter(([n]) => n.startsWith('__recip_version1.0_'))
    .map(([, f]) => {
      const name = text(f, '3001')
      /* 회사 안 주소(/O=…)는 메일 주소가 아니므로 @ 가 있는 것만 */
      const email = [text(f, '39FE'), text(f, '3003'), name].map((x) => x.trim().replace(/^['"<]+|['">]+$/g, '')).find((x) => /^[^\s@]+@[^\s@]+$/.test(x)) || ''
      return { name, email, type: number(f, 0x0c15, 8) }
    })
  /* 잘리거나 깨진 파일을 "받는 사람 없음"으로 잘못 읽지 않게: 메일이면 반드시 있는 속성·제목을 확인한다 */
  const subject = text(root, '0037')
  if (!root.streams.get('__properties_version1.0')?.length || !subject || people.some((p) => p.type === null)) throw new Error('메일 파일이 깨졌거나 읽을 수 없는 형식입니다')
  const pick = (t) => people.filter((p) => p.type === t).map(({ name, email }) => ({ name, email }))
  return { subject, to: pick(1), cc: pick(2), body: text(root, '1000') }
}

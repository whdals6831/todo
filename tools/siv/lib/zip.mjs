// zip 읽기·쓰기 (Node 기본 기능만). 압축 방식은 0(저장)·8(deflate)만 다룬다.
import { readFileSync, writeFileSync } from 'node:fs'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

/** zip 파일(경로 또는 Buffer)을 읽어 { names, get(name) → Buffer, text(name) → string } */
export function readZip(src) {
  const buf = Buffer.isBuffer(src) ? src : readFileSync(src)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('zip 파일이 아니거나 깨졌습니다')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const entries = new Map()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 목록이 깨졌습니다')
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const time = buf.readUInt16LE(p + 12)
    const date = buf.readUInt16LE(p + 14)
    const csize = buf.readUInt32LE(p + 20)
    const nlen = buf.readUInt16LE(p + 28)
    const elen = buf.readUInt16LE(p + 30)
    const clen = buf.readUInt16LE(p + 32)
    const off = buf.readUInt32LE(p + 42)
    const raw = buf.subarray(p + 46, p + 46 + nlen)
    /* 한글 이름: UTF-8 표시가 있으면 UTF-8, 없으면 CP949(윈도우 기본 압축) */
    const name = flags & 0x800 ? raw.toString('utf8') : decodeLegacy(raw)
    entries.set(name, { method, csize, off, time, date })
    p += 46 + nlen + elen + clen
  }
  return {
    names: [...entries.keys()],
    get(name) {
      const e = entries.get(name)
      if (!e) return null
      const lnl = buf.readUInt16LE(e.off + 26)
      const lel = buf.readUInt16LE(e.off + 28)
      const start = e.off + 30 + lnl + lel
      const data = buf.subarray(start, start + e.csize)
      return e.method === 0 ? Buffer.from(data) : inflateRawSync(data)
    },
    text(name) {
      const b = this.get(name)
      return b ? b.toString('utf8') : null
    },
    /** 원래 순서대로 [이름, Buffer] */
    *all() {
      for (const name of entries.keys()) yield [name, this.get(name)]
    },
  }
}

function decodeLegacy(raw) {
  if (raw.every((b) => b < 0x80)) return raw.toString('latin1')
  try {
    return new TextDecoder('euc-kr', { fatal: true }).decode(raw)
  } catch {
    return raw.toString('utf8')
  }
}

/** DOS 날짜·시간 (zip 안 파일의 수정 시각) */
function dosTime(d = new Date()) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/**
 * [이름, Buffer] 목록으로 zip 을 만든다. 이름은 UTF-8 표시를 달아 한글이 깨지지 않게 한다.
 * [Content_Types].xml 처럼 Office 가 맨 앞을 기대하는 파일은 넣은 순서를 지키면 된다.
 */
export function writeZip(files, outPath) {
  const { time, date } = dosTime()
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data0] of files) {
    const data = Buffer.isBuffer(data0) ? data0 : Buffer.from(data0, 'utf8')
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data) >>> 0
    const comp = data.length > 64 ? deflateRawSync(data, { level: 6 }) : null
    const useDeflate = comp && comp.length < data.length
    const body = useDeflate ? comp : data
    const method = useDeflate ? 8 : 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x800, 6)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt16LE(time, 10)
    lh.writeUInt16LE(date, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(body.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x800, 8)
    ch.writeUInt16LE(method, 10)
    ch.writeUInt16LE(time, 12)
    ch.writeUInt16LE(date, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(body.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt32LE(offset, 42)
    locals.push(lh, nameBuf, body)
    centrals.push(ch, nameBuf)
    offset += 30 + nameBuf.length + body.length
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cdSize, 12)
  end.writeUInt32LE(offset, 16)
  const out = Buffer.concat([...locals, ...centrals, end])
  if (outPath) writeFileSync(outPath, out)
  return out
}

export const unxml = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

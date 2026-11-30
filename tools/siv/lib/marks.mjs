// 최종본에는 작성용 표시(하이라이트·빨간 글씨·노란 칸)가 하나도 없어야 한다: 지우기와 남았는지 검사
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { xStyles } from './ooxml.mjs'
import { readZip, writeZip } from './zip.mjs'

const W_HI = /<w:highlight\b[^>]*\/>/g
const A_HI = /<a:highlight\b[^>]*\/>|<a:highlight\b[^>]*>[\s\S]*?<\/a:highlight>/g

/**
 * 워드·PPT 의 모든 하이라이트를 색에 상관없이 지운다 (본문·머리글·스타일·글머리표·슬라이드·레이아웃 모두).
 * 글자와 다른 서식은 그대로 두고, 지울 것이 없으면 원래 파일을 그대로 돌려준다
 */
export function stripHighlights(buf) {
  const files = new Map(readZip(buf).all())
  let changed = false
  for (const [name, data] of files) {
    if (!/^(word|ppt)\/.*\.xml$/.test(name)) continue
    const x = data.toString('utf8')
    const y = x.replace(W_HI, '').replace(A_HI, '')
    if (x === y) continue
    files.set(name, Buffer.from(y, 'utf8'))
    changed = true
  }
  return changed ? writeZip([...files]) : buf
}

/** 워드·PPT·엑셀 파일 하나에 남은 표시 (없으면 빈 목록) */
export function marksIn(buf) {
  const z = readZip(buf)
  const out = []
  for (const name of z.names.filter((n) => /^(word|ppt)\/.*\.xml$/.test(n))) {
    const x = z.text(name)
    const hi = (x.match(/<w:highlight\b(?![^>]*w:val="none")[^>]*\/>/g) || []).length + (x.match(A_HI) || []).length
    if (hi) out.push(`${name} 하이라이트 ${hi}곳`)
    const shd = (x.match(/<w:shd\b[^>]*w:fill="FFFF00"/gi) || []).length
    if (shd) out.push(`${name} 노란 배경 ${shd}곳`)
  }
  if (z.names.includes('xl/styles.xml')) {
    /* 쓰지 않는 서식 정의는 보이지 않으므로, 실제 칸이 쓰는 서식과 글자만 본다 */
    const st = xStyles(z.text('xl/styles.xml'))
    for (const name of z.names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)))
      for (const m of z.text(name).matchAll(/<c r="([A-Z]+\d+)"(?:"[^"]*"|[^">])*? s="(\d+)"/g)) {
        if (st.red[+m[2]]) out.push(`${m[1]} 칸 빨간 글씨`)
        if (st.yellow[+m[2]]) out.push(`${m[1]} 칸 노란색`)
      }
    const red = ((z.text('xl/sharedStrings.xml') || '').match(/<color rgb="FFFF0000"/gi) || []).length
    if (red) out.push(`빨간 글자 ${red}곳`)
  }
  return out
}

/** 최종본 파일들(zip 은 안의 파일까지)에 남은 표시: [{ file, mark }] */
export function findMarks(paths) {
  const out = []
  const scan = (file, buf) => {
    for (const mark of marksIn(buf)) out.push({ file, mark })
  }
  for (const p of paths) {
    const buf = readFileSync(p)
    if (/\.zip$/i.test(p)) {
      for (const [n, data] of readZip(buf).all()) if (/\.(docx|pptx|xlsx)$/i.test(n)) scan(n, data)
    } else scan(basename(p), buf)
  }
  return out
}

/** 메일 본문(html)에 노란 표시가 남았나 */
export const htmlHasMarks = (html) => /mso-highlight\s*:\s*(?!none|transparent)|background(?:-color)?\s*:\s*(?:yellow|#ffff00)/i.test(html || '')

// 워드·PPT 의 노란 하이라이트 구간, 엑셀의 빨간 글씨를 찾아 글자만 바꾼다.
// 서식(rPr)은 그대로 두고 글자만 바꾸며, 한 구간이 여러 run 이면 첫 run 에 새 글자를 넣고 나머지 run 은 지운다.
import { esc, unxml } from './zip.mjs'

/* ---------- 공통: 태그 깊이를 세어 자식 요소 나누기 ---------- */

/** xml 의 바로 아래 자식들을 [태그, 시작, 끝] 으로 */
export function childSpans(xml, from = 0, to = xml.length) {
  const out = []
  const re = /<(\/?)([\w:.-]+)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/g
  re.lastIndex = from
  let depth = 0
  let start = -1
  let tag = ''
  let m
  while ((m = re.exec(xml)) && m.index < to) {
    if (m[0].startsWith('<?') || m[0].startsWith('<!')) continue
    const [, close, name, self] = m
    if (close) {
      depth--
      if (depth === 0) out.push([tag, start, re.lastIndex])
      if (depth < 0) break
    } else if (self) {
      if (depth === 0) out.push([name, m.index, re.lastIndex])
    } else {
      if (depth === 0) {
        start = m.index
        tag = name
      }
      depth++
    }
  }
  return out
}

/** 태그 안쪽 내용의 [시작, 끝] */
export function innerRange(xml, start, end) {
  return [xml.indexOf('>', start) + 1, xml.lastIndexOf('</', end)]
}

/* ---------- 워드 ---------- */

const W_HI = /<w:highlight w:val="yellow"\/>/
const W_RUN = /<w:r(?=[\s>])(?:"[^"]*"|[^">])*>[\s\S]*?<\/w:r>/g

/** run 의 글자 (w:t, w:tab, w:br) */
function wRunText(r) {
  let t = ''
  for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:t\s*\/>|<w:tab\/>|<w:br\/>/g)) {
    if (m[0].startsWith('<w:tab')) t += '\t'
    else if (m[0].startsWith('<w:br')) t += '\n'
    else t += unxml(m[1] || '')
  }
  return t
}

const wRunHi = (r) => W_HI.test((r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0])

/**
 * 문단 xml 에서 하이라이트 구간: [{ text, runs: [{ start, end }] }].
 * 글자 없는 run 은 건너뛰고, 하이라이트 없는 글자가 끼면 구간을 끊는다.
 */
export function wSegments(p) {
  const segs = []
  let cur = null
  for (const m of p.matchAll(W_RUN)) {
    const r = m[0]
    const text = wRunText(r)
    if (!text) continue
    if (wRunHi(r)) {
      if (!cur) segs.push((cur = { text: '', runs: [] }))
      cur.text += text
      cur.runs.push({ start: m.index, end: m.index + r.length })
    } else cur = null
  }
  return segs
}

/** run 의 글자를 text 로 (rPr 는 그대로, 첫 w:t 자리에 넣고 나머지 글자 요소는 지움) */
function wSetRunText(r, text) {
  const head = r.match(/^<w:r(?:"[^"]*"|[^">])*>/)[0]
  const rpr = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0]
  const t = text ? `<w:t xml:space="preserve">${esc(text)}</w:t>` : ''
  return head + rpr + t + '</w:r>'
}

/**
 * 문단의 하이라이트 구간 i 번째를 newText 로. 줄바꿈(\n)은 w:br 로.
 * keepHi=false 면 그 구간의 하이라이트도 지운다.
 */
export function wReplaceSegments(p, values, keepHi) {
  const segs = wSegments(p)
  if (!segs.length) return p
  let out = ''
  let pos = 0
  segs.forEach((s, i) => {
    const v = values[i]
    if (v === undefined) return
    const first = s.runs[0]
    out += p.slice(pos, first.start)
    let r = p.slice(first.start, first.end)
    r = wSetRunText(r, '')
    const lines = String(v).split('\n')
    const head = r.slice(0, r.length - '</w:r>'.length)
    r = head + lines.map((ln, k) => (k ? '<w:br/>' : '') + (ln ? `<w:t xml:space="preserve">${esc(ln)}</w:t>` : '')).join('') + '</w:r>'
    if (!keepHi) r = r.replace(W_HI, '')
    out += r
    pos = s.runs[s.runs.length - 1].end
    /* 사이의 글자 없는 요소(책갈피 등)는 남긴다 */
    for (let k = 1; k < s.runs.length; k++) {
      const gapStart = s.runs[k - 1].end
      const gapEnd = s.runs[k].start
      out += p.slice(gapStart, gapEnd).replace(W_RUN, (rr) => (wRunText(rr) ? '' : rr))
    }
  })
  return out + p.slice(pos)
}

/** 문서 부분(document/header/footer) 의 문단들: [{ start, end, xml }] (표 안 문단 포함) */
export function wParagraphs(xml) {
  const out = []
  const re = /<w:p(?=[\s>])(?:"[^"]*"|[^">])*>[\s\S]*?<\/w:p>|<w:p\s*\/>/g
  for (const m of xml.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, xml: m[0] })
  return out
}

/** 부분 xml 의 모든 하이라이트 구간 글자 (순서대로) */
export function wPartSegments(xml) {
  return wParagraphs(xml).flatMap((p) => wSegments(p.xml).map((s) => s.text))
}

/**
 * 부분 xml 의 하이라이트 구간을 순서대로 values 로 바꾼다 (values[k] 가 undefined 면 그대로).
 * keepHi=false 면 바꾼 구간과 나머지 하이라이트를 모두 지운다.
 */
export function wReplacePart(xml, values, keepHi) {
  let k = 0
  let out = ''
  let pos = 0
  for (const p of wParagraphs(xml)) {
    const n = wSegments(p.xml).length
    if (!n) continue
    out += xml.slice(pos, p.start) + wReplaceSegments(p.xml, values.slice(k, k + n), keepHi)
    pos = p.end
    k += n
  }
  out += xml.slice(pos)
  return keepHi ? out : out.replace(/<w:highlight w:val="yellow"\/>/g, '')
}

/** 메모(comment) 표시와 메모 파일 연결을 지운다 (마스터 작성용 메모가 기관에 가지 않게) */
export function wStripComments(files) {
  const out = new Map(files)
  for (const [name, data] of out) {
    if (!/^word\/(document|header\d*|footer\d*)\.xml$/.test(name)) continue
    const x = data
      .toString('utf8')
      .replace(/<w:commentRangeStart\b[^>]*\/>|<w:commentRangeEnd\b[^>]*\/>/g, '')
      .replace(/<w:r(?=[\s>])(?:"[^"]*"|[^">])*>(?:(?!<\/w:r>)[\s\S])*?<w:commentReference\b[^>]*\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g, '')
    out.set(name, Buffer.from(x, 'utf8'))
  }
  const drop = [...out.keys()].filter((n) => /^word\/comments(Extended|Ids|Extensible)?\.xml$/.test(n) || n === 'word/people.xml')
  for (const n of drop) out.delete(n)
  const rels = out.get('word/_rels/document.xml.rels')
  if (rels) out.set('word/_rels/document.xml.rels', Buffer.from(rels.toString('utf8').replace(/<Relationship\b[^>]*Target="(?:comments(?:Extended|Ids|Extensible)?|people)\.xml"[^>]*\/>/g, ''), 'utf8'))
  const ct = out.get('[Content_Types].xml')
  if (ct) out.set('[Content_Types].xml', Buffer.from(ct.toString('utf8').replace(/<Override\b[^>]*PartName="\/word\/(?:comments(?:Extended|Ids|Extensible)?|people)\.xml"[^>]*\/>/g, ''), 'utf8'))
  return out
}

/* ---------- PPT ---------- */

const A_RUN = /<a:r>[\s\S]*?<\/a:r>/g
const A_HI = /<a:highlight>[\s\S]*?<\/a:highlight>/
const aRunText = (r) => unxml((r.match(/<a:t>([^<]*)<\/a:t>|<a:t\/>/) || ['', ''])[1] || '')
const aRunHi = (r) => A_HI.test((r.match(/<a:rPr\b[^>]*\/>|<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/) || [''])[0])

export function aSegments(p) {
  const segs = []
  let cur = null
  for (const m of p.matchAll(A_RUN)) {
    const r = m[0]
    const text = aRunText(r)
    if (!text) continue
    if (aRunHi(r)) {
      if (!cur) segs.push((cur = { text: '', runs: [] }))
      cur.text += text
      cur.runs.push({ start: m.index, end: m.index + r.length })
    } else cur = null
  }
  return segs
}

function aReplaceSegments(p, values, keepHi) {
  const segs = aSegments(p)
  let out = ''
  let pos = 0
  segs.forEach((s, i) => {
    const v = values[i]
    if (v === undefined) return
    const first = s.runs[0]
    out += p.slice(pos, first.start)
    let r = p.slice(first.start, first.end).replace(/<a:t>[^<]*<\/a:t>|<a:t\/>/, `<a:t>${esc(v)}</a:t>`)
    if (!keepHi) r = r.replace(A_HI, '')
    out += r
    pos = s.runs[s.runs.length - 1].end
  })
  return out + p.slice(pos)
}

export function aParagraphs(xml) {
  const out = []
  for (const m of xml.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)) out.push({ start: m.index, end: m.index + m[0].length, xml: m[0] })
  return out
}

export function aPartSegments(xml) {
  return aParagraphs(xml).flatMap((p) => aSegments(p.xml).map((s) => s.text))
}

export function aReplacePart(xml, values, keepHi) {
  let k = 0
  let out = ''
  let pos = 0
  for (const p of aParagraphs(xml)) {
    const n = aSegments(p.xml).length
    if (!n) continue
    out += xml.slice(pos, p.start) + aReplaceSegments(p.xml, values.slice(k, k + n), keepHi)
    pos = p.end
    k += n
  }
  out += xml.slice(pos)
  return keepHi ? out : out.replace(/<a:highlight>[\s\S]*?<\/a:highlight>/g, '')
}

/* ---------- 엑셀 ---------- */

const RED = /<color rgb="FFFF0000"\/>/i
const isRedFont = (f) => RED.test(f)

/** 엑셀 서식 정보: 빨간 글꼴 xf, 노란 채우기 xf */
export function xStyles(styles) {
  const fontsBlock = styles.match(/<fonts\b[\s\S]*?<\/fonts>/)[0]
  const fonts = fontsBlock.match(/<font>[\s\S]*?<\/font>|<font\/>/g) || []
  const fillsBlock = styles.match(/<fills\b[\s\S]*?<\/fills>/)[0]
  const fills = fillsBlock.match(/<fill>[\s\S]*?<\/fill>/g) || []
  const xfsBlock = styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)[0]
  const xfs = xfsBlock.match(/<xf\b(?:"[^"]*"|[^">])*?(?:\/>|>[\s\S]*?<\/xf>)/g)
  return {
    fonts,
    fills,
    xfs,
    red: xfs.map((x) => isRedFont(fonts[+(x.match(/fontId="(\d+)"/) || [0, 0])[1]] || '')),
    yellow: xfs.map((x) => /fgColor rgb="FFFFFF00"/i.test(fills[+(x.match(/fillId="(\d+)"/) || [0, 0])[1]] || '')),
  }
}

/** 공유 문자열 하나(si)의 빨간 구간: 서식 run 이 있으면 빨간 run 연속 구간, 없으면 없음 */
export function xSiSegments(si) {
  const runs = [...si.matchAll(/<r>[\s\S]*?<\/r>/g)]
  const segs = []
  let cur = null
  for (const m of runs) {
    const r = m[0]
    const t = unxml((r.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/) || ['', ''])[1])
    if (!t) continue
    if (RED.test((r.match(/<rPr>[\s\S]*?<\/rPr>/) || [''])[0])) {
      if (!cur) segs.push((cur = { text: '', runs: [] }))
      cur.text += t
      cur.runs.push({ start: m.index, end: m.index + r.length })
    } else cur = null
  }
  return segs
}

export const xSiText = (si) => (si.match(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>/g) || []).map((t) => unxml(t.replace(/<[^>]+>/g, ''))).join('')

/** si 의 빨간 구간들을 values 로, clean 이면 빨간색도 지운다 */
export function xReplaceSi(si, values, clean) {
  const segs = xSiSegments(si)
  let out = ''
  let pos = 0
  segs.forEach((s, i) => {
    const v = values[i]
    if (v === undefined) return
    const first = s.runs[0]
    out += si.slice(pos, first.start)
    out += si.slice(first.start, first.end).replace(/<t(?:\s[^>]*)?>[\s\S]*?<\/t>/, `<t xml:space="preserve">${esc(v)}</t>`)
    pos = s.runs[s.runs.length - 1].end
  })
  out += si.slice(pos)
  return clean ? out.replace(/<color rgb="FFFF0000"\/>/gi, '') : out
}

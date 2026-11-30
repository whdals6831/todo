#!/usr/bin/env node
// 첨부 파일 글자 보기 (자동 작업이 값을 찾을 때). docx·pptx·xlsx(xlsm)·msg 는 글자를, 그 밖의 파일은 이름만.
//   node peek.mjs <파일> [찾을 말,찾을 말]
// PDF·사진은 Claude 가 Read 로 직접 본다.
import { readMsg } from './lib/msg.mjs'
import { readZip, unxml } from './lib/zip.mjs'

const [, , path, needle = ''] = process.argv
const strip = (x) => unxml(x.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, ' / ').replace(/<[^>]+>/g, '')).trim()
const show = (label, t) => {
  if (!t) return
  if (needle && !needle.split(',').some((n) => t.includes(n))) return
  console.log(`[${label}] ${t.slice(0, 400)}`)
}

/** 변경 내용 추적에서 지운 글자(옮기기 전 글자 포함)와 글상자의 중복 사본은 뺀다 — 지금 문서에 보이는 글자만 */
const current = (x) =>
  x
    .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '')
    .replace(/<w:delText\b[^>]*>[^<]*<\/w:delText>|<w:delInstrText\b[^>]*>[^<]*<\/w:delInstrText>/g, '')
    .replace(/<w:moveFrom\b[^>]*\/>/g, '')
    .replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '')

if (/\.(docx|docm)$/i.test(path)) {
  const z = readZip(path)
  for (const part of z.names.filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n)))
    (current(z.text(part)).match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).forEach((p, i) => show(`${part.replace('word/', '')} ${i + 1}`, strip(p)))
} else if (/\.pptx$/i.test(path)) {
  const z = readZip(path)
  for (const part of z.names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)))
    (z.text(part).match(/<a:p>[\s\S]*?<\/a:p>/g) || []).forEach((p) => show(part.match(/slide\d+/)[0], strip(p)))
} else if (/\.(xlsx|xlsm)$/i.test(path)) {
  const z = readZip(path)
  const ss = (z.text('xl/sharedStrings.xml') || '').match(/<si>[\s\S]*?<\/si>/g)?.map(strip) || []
  const wb = z.text('xl/workbook.xml')
  const rels = z.text('xl/_rels/workbook.xml.rels')
  for (const [, name, rid] of wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const target = (rels.match(new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${rid}"`)))[1]
    const xml = z.text('xl/' + target.replace(/^\/?xl\//, ''))
    for (const row of xml.match(/<row [^>]*>[\s\S]*?<\/row>/g) || []) {
      const cells = (row.match(/<c r="[A-Z]+\d+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []).map((c) => {
        const ref = c.match(/r="([A-Z]+\d+)"/)[1]
        const t = (c.match(/ t="(\w+)"/) || [0, ''])[1]
        const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [0, ''])[1]
        const val = t === 's' ? ss[+v] : t === 'inlineStr' ? strip(c) : unxml(v)
        return val ? `${ref}=${val}` : ''
      })
      show(unxml(name), cells.filter(Boolean).join(' | '))
    }
  }
} else if (/\.msg$/i.test(path)) {
  const m = readMsg(path)
  const who = (p) => p.map((x) => (x.email && x.name !== x.email ? `${x.name} <${x.email}>` : x.email || `${x.name} (주소 모름)`)).join(' ; ') || '(없음)'
  show('제목', m.subject)
  show('받는 사람', who(m.to))
  show('참조', who(m.cc))
  m.body.split(/\r?\n/).forEach((l, i) => show(`본문 ${i + 1}`, l.trim()))
} else console.log('글자를 꺼낼 수 없는 파일입니다 (PDF·사진은 Read 로 보세요): ' + path)

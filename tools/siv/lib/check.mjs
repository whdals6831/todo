// 결과물에 이전 기관(마스터 기준) 정보가 남았는지 전체 검색
import { readFileSync } from 'node:fs'
import { readZip, unxml } from './zip.mjs'

/**
 * 숫자만 있는 검색어는 앞뒤가 숫자가 아닐 때만 (꼬리말의 "2021" 년도가 "021" 로 걸리지 않게).
 * 대상자 번호 뒷자리("039-021")도 기관 번호가 아니라 뺀다
 */
function termRe(t) {
  const e = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return /^\d+$/.test(t) ? new RegExp(`(?<!\\d)(?<!\\d-)${e}(?!\\d)`, 'g') : new RegExp(e, 'g')
}

/** 본문 부분은 run 사이를 붙이고(한 단어가 여러 run 으로 나뉘므로), 그 밖의 부분(속성·서식)은 칸마다 띄운다 */
const CONTENT = /^(word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)|ppt\/(slides|notesSlides|slideLayouts|slideMasters)\/[^/]+|xl\/(sharedStrings|worksheets\/[^/]+))\.xml$/
const strip = (x, content) =>
  unxml(x.replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>|<br\s*\/?>/gi, '\n').replace(/<\/w:p>|<\/a:p>|<\/si>|<\/p>|<\/c>/g, '\n').replace(/<[^>]+>/g, content ? '' : ' '))

/** Office 파일(Buffer) 안의 xml 글자를 부분별로 */
function officeTexts(buf) {
  const z = readZip(buf)
  return z.names.filter((n) => /\.(xml|rels)$/.test(n)).map((n) => [n, strip(z.text(n), CONTENT.test(n))])
}

/**
 * sources: [{ label, path }] (zip·docx·pptx·xlsx) 와 [{ label, text }] (메일 본문 등)
 * terms: 마스터 기준 검색어. newValues: 새 기관 값 (검색어가 새 값에도 들어 있으면 "겹침"으로 따로)
 */
export function findLeftovers(sources, terms, newValues) {
  const hits = []
  const overlap = []
  const newText = JSON.stringify(newValues)
  const scan = (label, part, text) => {
    for (const t of terms) {
      const re = termRe(t)
      for (const m of text.matchAll(re)) {
        const ctx = text.slice(Math.max(0, m.index - 30), m.index + t.length + 30).replace(/\s+/g, ' ')
        const row = { file: label, part, term: t, context: ctx }
        if (termRe(t).test(newText)) overlap.push(row)
        else hits.push(row)
      }
    }
  }
  for (const s of sources) {
    if (s.text !== undefined) {
      scan(s.label, '', s.text)
      continue
    }
    const name = s.path.replace(/^.*[\\/]/, '')
    scan(name, '파일 이름', name)
    const buf = readFileSync(s.path)
    if (/\.zip$/i.test(name)) {
      const z = readZip(buf)
      for (const [inner, data] of z.all()) {
        scan(name + ' › ' + inner, '파일 이름', inner)
        if (/\.(docx|pptx|xlsx)$/i.test(inner)) for (const [part, text] of officeTexts(data)) scan(name + ' › ' + inner, part, text)
      }
    } else if (/\.(docx|pptx|xlsx)$/i.test(name)) for (const [part, text] of officeTexts(buf)) scan(name, part, text)
  }
  return { hits, overlap }
}

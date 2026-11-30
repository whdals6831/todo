#!/usr/bin/env node
// 마스터의 바뀌는 칸(워드·PPT 노란 표시, 엑셀 빨간 글씨, CL 노란 표시)을 문서별로 보여 준다.
// 새 마스터의 기준 기관 값(master.json 의 basis)을 정할 때 쓴다.
//   node master-info.mjs --root "<Document>"   (또는 --zip <마스터 zip>)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as X from './lib/ooxml.mjs'
import { CHECKLIST_RULES, DOC_RULES, docKind } from './lib/rules.mjs'
import { readZip } from './lib/zip.mjs'

const arg = (k) => {
  const i = process.argv.indexOf('--' + k)
  return i > 0 ? process.argv[i + 1] : undefined
}
const root = arg('root')
const info = root ? JSON.parse(readFileSync(join(root, 'master', 'master.json'), 'utf8')) : null
const zipPath = arg('zip') || join(root, 'master', info.file)
const outer = readZip(zipPath)
for (const name of outer.names) {
  const base = name.replace(/^.*\//, '')
  const kind = docKind(base)
  if (!kind) continue
  const z = readZip(outer.get(name))
  console.log(`\n### ${base}  (${kind})`)
  if (kind === 'checklist') {
    const sheet = z.text('xl/worksheets/sheet1.xml')
    const sis = z.text('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) || []
    for (const ref of Object.keys(CHECKLIST_RULES)) {
      const c = sheet.match(new RegExp(`<c r="${ref}"[^>]*?(?:\\/>|>[\\s\\S]*?<\\/c>)`))?.[0] || ''
      const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [0, ''])[1]
      const si = / t="s"/.test(c) ? sis[+v] : null
      const segs = si ? X.xSiSegments(si).map((s) => s.text) : []
      console.log(`  ${ref}: ${si ? (segs.length ? segs.join(' / ') : '(칸 전체) ' + X.xSiText(si)) : v}`)
    }
    continue
  }
  const parts = z.names.filter((n) => /^(word\/(document|header\d*|footer\d*)|ppt\/slides\/slide\d+)\.xml$/.test(n))
  for (const p of parts) {
    const segs = p.startsWith('ppt') ? X.aPartSegments(z.text(p)) : X.wPartSegments(z.text(p))
    if (segs.length) console.log(`  ${p}${DOC_RULES[kind]?.[p] ? '' : ' (규칙 없음)'}: ${segs.join(' / ')}`)
  }
}

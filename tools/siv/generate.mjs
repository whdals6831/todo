#!/usr/bin/env node
// 엔플론시아 SIV 자료 만들기
//   node generate.mjs --master <마스터 zip> --basis <master.json> --values <values.json> --out <결과 폴더>
// 마스터 원본은 읽기만 한다. 결과 폴더의 "최종본"(표시 없음)에 zip·체크리스트를 쓴다.
// 노란 표시가 있는 낱개 문서는 최종본과 이름이 같아 헷갈리므로 파일로 쓰지 않고 build.mjs 에 바로 넘긴다.
// 통합 워드(최종본·검토용, lib/merge.mjs)와 CL .msg(cl-draft.ps1)는 build.mjs 가 이어서 만든다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readZip, writeZip, unxml, esc } from './lib/zip.mjs'
import { stripHighlights } from './lib/marks.mjs'
import * as X from './lib/ooxml.mjs'
import * as R from './lib/rules.mjs'

const arg = (k) => {
  const i = process.argv.indexOf('--' + k)
  return i > 0 ? process.argv[i + 1] : undefined
}

export function generate({ masterZip, basis, values: v, outDir }) {
  const work = join(outDir, '_작업')
  const finalDir = join(outDir, '최종본')
  const reviewDir = join(outDir, '검토용 (노란 표시)')
  for (const d of [work, finalDir, reviewDir]) mkdirSync(d, { recursive: true })
  const merge = []
  const report = { changes: [], warnings: [], files: {}, review: [], missing: R.missingFields(v).map((k) => R.FIELD_LABEL[k]) }
  const note = (doc, field, value) => report.changes.push({ doc: R.DOC_TITLE[doc] || doc, field, value })

  const outer = readZip(masterZip)
  const material = []
  let checklist = null
  let clMsg = null
  for (const name of outer.names) {
    const base = name.replace(/^.*\//, '')
    if (!base) continue
    if (/\.msg$/i.test(base) && /Confirmation Letter/i.test(base)) clMsg = name
    else if (R.docKind(base) === 'checklist') checklist = name
    else if (/\.(docx|pptx)$/i.test(base) && /SIV Material|^1_/i.test(name)) material.push(name)
  }
  if (material.length !== 14) report.warnings.push(`SIV Material 파일이 14개가 아니라 ${material.length}개입니다`)

  /* ---- SIV Material ---- */
  const zipFiles = []
  for (const name of material) {
    const base = name.replace(/^.*\//, '')
    const kind = R.docKind(base)
    const newName = R.renameFile(base, basis, v)
    const buf = outer.get(name)
    if (!kind) {
      report.warnings.push(`알 수 없는 문서라 이름만 바꿨습니다: ${base}`)
      zipFiles.push([newName, buf])
      continue
    }
    if (R.SIGN_ONLY.has(kind)) {
      zipFiles.push([newName, buf])
      note(kind, '파일 이름', newName)
      continue
    }
    const { clean, review } = kind === 'ppt' ? processPptx(buf, kind, basis, v, report, note) : processDocx(buf, kind, basis, v, report, note)
    zipFiles.push([newName, clean])
    if (kind !== 'ppt') {
      report.review.push({ kind, title: R.DOC_TITLE[kind], name: newName })
      merge.push({ name: newName, clean: stripHighlights(clean), review })
    }
  }
  /* 번호 순서대로 (00 → 11, PPT) */
  /* 최종본: 서명만 받는 문서까지 색에 상관없이 하이라이트를 모두 지운다 */
  for (const f of zipFiles) f[1] = stripHighlights(f[1])
  zipFiles.sort((a, b) => a[0].localeCompare(b[0], 'ko'))
  for (const list of [report.review, merge]) list.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  const tag = `${v.no}.${v.name}_${R.dot(v.sivDate)}`
  const zipPath = join(finalDir, `엔플론시아PMS_SIV Material_${tag}.zip`)
  writeZip(zipFiles, zipPath)
  report.files.material = zipPath
  report.files.materialList = zipFiles.map(([n]) => n)
  report.files.final = join(finalDir, `엔플론시아PMS_SIV Material_통합_${tag}.docx`)
  report.files.review = join(reviewDir, `[검토용] 엔플론시아PMS_SIV Material_${tag}.docx`)

  /* ---- Pre-checklist ---- */
  if (checklist) {
    const base = checklist.replace(/^.*\//, '')
    const newName = R.renameFile(base, basis, v)
    const out = processChecklist(outer.get(checklist), basis, v, report, note)
    const p = join(finalDir, newName)
    writeFileSync(p, out)
    report.files.checklist = p
  } else report.warnings.push('마스터에 Pre-checklist 가 없습니다')

  /* ---- CL ---- */
  if (clMsg) {
    const tpl = join(work, 'CL 마스터.msg')
    writeFileSync(tpl, outer.get(clMsg))
    report.files.clTemplate = tpl
    report.files.clSubject = R.clSubject(v)
    report.files.clTo = v.email || ''
    report.files.cl = join(finalDir, R.renameFile(clMsg.replace(/^.*\//, ''), basis, v))
    if (!v.email) report.warnings.push('CL 받는 사람 메일 주소가 없어 비워 두었습니다')
  } else report.warnings.push('마스터에 CL 메일이 없습니다')

  writeFileSync(join(work, 'report.json'), JSON.stringify(report, null, 2))
  /* 합칠 낱개 문서 (report.json 에는 넣지 않는다) */
  Object.defineProperty(report, 'merge', { value: merge, enumerable: false })
  return report
}

/* 마스터 글자와 규칙(마스터 기준 값)이 다르면 경고 */
function compare(doc, part, actual, expected, report) {
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim()
  if (actual.length !== expected.length) {
    report.warnings.push(`${R.DOC_TITLE[doc]} (${part}): 마스터의 표시 칸이 ${actual.length}개인데 규칙은 ${expected.length}개입니다 — 마스터가 바뀌었는지 확인 필요`)
    return false
  }
  let same = true
  actual.forEach((a, i) => {
    if (norm(a) !== norm(expected[i])) {
      report.warnings.push(`${R.DOC_TITLE[doc]} (${part}) ${i + 1}번째 칸: 마스터 "${a}" ≠ 규칙 "${expected[i]}"`)
      same = false
    }
  })
  return same
}

function processDocx(buf, kind, basis, v, report, note) {
  const z = readZip(buf)
  const files = new Map([...z.all()])
  const clean = new Map(files)
  const review = new Map(files)
  const rules = R.DOC_RULES[kind] || {}
  const parts = [...files.keys()].filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))
  for (const part of parts) {
    let xml = files.get(part).toString('utf8')
    if (kind === 'enroll' && part === 'word/document.xml') {
      const r = enrollRows(xml, basis, v, report)
      note(kind, 'Subject No.', r.summary)
      clean.set(part, Buffer.from(X.wReplacePart(r.xml, [], false), 'utf8'))
      review.set(part, Buffer.from(r.xml, 'utf8'))
      continue
    }
    const actual = X.wPartSegments(xml)
    const fn = rules[part]
    if (!fn) {
      if (actual.length) report.warnings.push(`${R.DOC_TITLE[kind]} (${part}): 규칙에 없는 표시 칸 ${actual.length}개 — 그대로 두었습니다 (${actual.join(' / ')})`)
      continue
    }
    compare(kind, part, actual, fn(basis).map((x) => x.value), report)
    const vals = fn(v)
    vals.forEach((x) => note(kind, x.field, x.value))
    review.set(part, Buffer.from(X.wReplacePart(xml, vals.map((x) => x.value), true), 'utf8'))
    clean.set(part, Buffer.from(X.wReplacePart(xml, vals.map((x) => x.value), false), 'utf8'))
  }
  /* 이력서 "전자우편" 칸은 마스터에 표시가 없지만, PI 메일 주소를 알면 넣는다 (사용자 요청) */
  if (kind === 'cv' && v.email) {
    const part = 'word/document.xml'
    const filled = [clean, review].map((m, i) => fillCvEmail(m.get(part).toString('utf8'), String(v.email).trim(), i === 1))
    if (filled.every(Boolean)) {
      clean.set(part, Buffer.from(filled[0], 'utf8'))
      review.set(part, Buffer.from(filled[1], 'utf8'))
      note(kind, '전자우편', String(v.email).trim())
    } else report.warnings.push('03 이력서에서 빈 "전자우편:" 칸을 찾지 못했습니다 — 마스터가 바뀌었는지 확인 필요')
  }
  /* 깨끗한 본: 규칙 없는 부분의 하이라이트(문단 기호 등 보이지 않는 것 포함)도 지운다 */
  for (const part of parts) clean.set(part, Buffer.from(clean.get(part).toString('utf8').replace(/<w:highlight w:val="yellow"\/>/g, ''), 'utf8'))
  const cleanFiles = X.wStripComments(clean)
  const reviewFiles = X.wStripComments(review)
  return { clean: writeZip([...cleanFiles]), review: writeZip([...reviewFiles]) }
}

/**
 * 이력서의 "전자우편:" 뒤에 메일 주소를 같은 글꼴로 넣는다. hi 면 노란 표시를 단다 (검토용).
 * "전자우편:" 만 적힌 빈 칸이 정확히 하나일 때만 넣고, 아니면 null
 */
function fillCvEmail(xml, email, hi) {
  const label = (p) => unxml(p.xml.replace(/<[^>]+>/g, '')).replace(/\s+/g, '')
  const found = X.wParagraphs(xml).filter((p) => /^전자우편[:：]$/.test(label(p)))
  if (found.length !== 1) return null
  const [{ start, end, xml: p }] = found
  const rpr = (p.match(/<w:r(?=[\s>])[^>]*>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)/) || [])[1] || '<w:rPr></w:rPr>'
  const mark = '<w:highlight w:val="yellow"/>'
  /* rPr 안의 순서: highlight 는 sz·szCs 뒤, u·shd·lang 등의 앞 */
  const marked = rpr.replace(/(?=<w:(?:u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)\b|<\/w:rPr>)/, mark)
  const run = `<w:r>${hi ? marked : rpr}<w:t xml:space="preserve">${esc(email)}</w:t></w:r>`
  return xml.slice(0, start) + p.replace(/<\/w:p>$/, run + '</w:p>') + xml.slice(end)
}

/**
 * Enrollment log: Subject No. 줄을 계약례 수에 맞춘다.
 *  - 계약례 ≤ 표 줄 수: 앞에서부터 계약례만큼 번호, 나머지 줄은 번호를 비운다 (1쪽 표 모양 그대로, 2쪽은 서명 페이지)
 *  - 계약례 > 표 줄 수: 마지막 줄을 복사해 계약례만큼 늘린다 (서명 페이지는 구역 나누기로 따로)
 * 반환 xml 은 하이라이트를 남긴 것 (깨끗한 본은 호출한 쪽에서 지운다)
 */
function enrollRows(xml, basis, v, report) {
  const [bs, be] = [xml.indexOf('<w:body>') + 8, xml.lastIndexOf('</w:body>')]
  const tblSpan = X.childSpans(xml, bs, be).find(([t]) => t === 'w:tbl')
  if (!tblSpan) {
    report.warnings.push('Enrollment log 에서 표를 찾지 못했습니다')
    return { xml, summary: '표 없음' }
  }
  const [, ts, te] = tblSpan
  const [is, ie] = X.innerRange(xml, ts, te)
  const rows = X.childSpans(xml, is, ie).filter(([t]) => t === 'w:tr')
  const dataRows = rows.filter(([, s, e]) => X.wPartSegments(xml.slice(s, e)).some((t) => /^\s*\d+-\d{3}\s*$/.test(t)))
  const nRows = dataRows.length
  /* 마스터 확인: 기준 번호가 001부터 차례로인지 */
  const actual = dataRows.map(([, s, e]) => X.wPartSegments(xml.slice(s, e))[0])
  const expected = actual.map((_, i) => R.subjectNo(basis, i + 1))
  compare('enroll', 'Subject No.', actual, expected, report)
  const cases = Number.parseInt(v.cases, 10)
  /* 계약례를 모르면 짐작하지 않고 번호를 모두 비운다 */
  const n = Number.isFinite(cases) && cases > 0 ? cases : 0
  const rowXml = (s, e, i) => X.wReplacePart(xml.slice(s, e), [i <= n ? R.subjectNo(v, i) : ''], true)
  let tbl = ''
  let pos = is
  dataRows.forEach(([, s, e], k) => {
    tbl += xml.slice(pos, s) + rowXml(s, e, k + 1)
    pos = e
  })
  if (n > nRows) {
    const [, ls, le] = dataRows[nRows - 1]
    /* 복사한 줄은 문단 id·책갈피를 빼서 겹치지 않게 */
    const tplRow = xml.slice(ls, le).replace(/\s(?:w14:paraId|w14:textId|w:rsidR|w:rsidTr)="[^"]*"/g, '').replace(/<w:bookmark(?:Start|End)\b[^>]*\/>/g, '')
    for (let i = nRows + 1; i <= n; i++) tbl += X.wReplacePart(tplRow, [R.subjectNo(v, i)], true)
  }
  tbl += xml.slice(pos, ie)
  const out = xml.slice(0, is) + tbl + xml.slice(ie)
  const summary = Number.isFinite(cases) && cases > 0
    ? `${R.subjectNo(v, 1)} ~ ${R.subjectNo(v, n)} (${n}줄${n < nRows ? `, 나머지 ${nRows - n}줄은 빈칸` : n > nRows ? `, ${n - nRows}줄 늘림` : ''})`
    : `계약례를 몰라 번호를 비워 두었습니다 (${nRows}줄)`
  return { xml: out, summary }
}

function processPptx(buf, kind, basis, v, report, note) {
  const z = readZip(buf)
  const files = new Map([...z.all()])
  const clean = new Map(files)
  const review = new Map(files)
  const rules = R.DOC_RULES.ppt
  for (const part of [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    const xml = files.get(part).toString('utf8')
    const actual = X.aPartSegments(xml)
    const fn = rules[part]
    if (!fn) {
      if (actual.length) report.warnings.push(`SIV PPT (${part}): 규칙에 없는 표시 칸 — 그대로 두었습니다 (${actual.join(' / ')})`)
      continue
    }
    compare(kind, part, actual, fn(basis).map((x) => x.value), report)
    const vals = fn(v)
    vals.forEach((x) => note(kind, x.field, x.value))
    clean.set(part, Buffer.from(X.aReplacePart(xml, vals.map((x) => x.value), false), 'utf8'))
    review.set(part, Buffer.from(X.aReplacePart(xml, vals.map((x) => x.value), true), 'utf8'))
  }
  /* 깨끗한 본: 슬라이드·레이아웃·마스터에 남은 하이라이트(빈 문단 끝 표시 등)도 지운다 */
  for (const part of [...clean.keys()].filter((n) => /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(n))) {
    const x = clean.get(part).toString('utf8')
    if (x.includes('<a:highlight>')) clean.set(part, Buffer.from(x.replace(/<a:highlight>[\s\S]*?<\/a:highlight>/g, ''), 'utf8'))
  }
  return { clean: writeZip([...clean]), review: writeZip([...review]) }
}

/**
 * Pre-checklist: 빨간 글씨 칸만 바꾸고 빨간색을 지운다. 31행 노란 칸(서명 Date)은 비워 두고 노란색만 지운다.
 * 바꾼 칸은 새 공유 문자열을 추가해 가리킨다 (다른 칸이 같은 문자열을 써도 영향 없게).
 */
function processChecklist(buf, basis, v, report, note) {
  const z = readZip(buf)
  const files = new Map([...z.all()])
  const sheetPart = 'xl/worksheets/sheet1.xml'
  let sheet = files.get(sheetPart).toString('utf8')
  let sst = files.get('xl/sharedStrings.xml').toString('utf8')
  let styles = files.get('xl/styles.xml').toString('utf8')
  const st = X.xStyles(styles)
  const sis = sst.match(/<si>[\s\S]*?<\/si>/g) || []
  const added = []
  const addSi = (si) => sis.length + added.push(si) - 1
  const cellRe = (ref) => new RegExp(`<c r="${ref}"(?:"[^"]*"|[^">])*?(?:\\/>|>[\\s\\S]*?<\\/c>)`)

  for (const [ref, rule] of Object.entries(R.CHECKLIST_RULES)) {
    const m = sheet.match(cellRe(ref))
    if (!m) {
      report.warnings.push(`Pre-checklist ${ref} 칸이 없습니다`)
      continue
    }
    const c = m[0]
    const t = (c.match(/ t="(\w+)"/) || [0, ''])[1]
    const val = (c.match(/<v>([\s\S]*?)<\/v>/) || [0, ''])[1]
    let nc = c
    if (rule.date) {
      const exp = R.serial(rule.date(basis))
      if (val !== exp) report.warnings.push(`Pre-checklist ${ref}: 마스터 날짜 ${val} ≠ 기준 ${exp}`)
      const ser = R.serial(rule.date(v))
      if (ser) nc = c.replace(/<v>[\s\S]*?<\/v>/, `<v>${ser}</v>`)
      else nc = c.replace(/ t="\w+"/, '').replace(/<v>[\s\S]*?<\/v>/, '').replace(/^<c r="([A-Z]+\d+)"/, `<c r="$1" t="s"`).replace(/(\/>|<\/c>)$/, (e) => (e === '/>' ? `><v>${addSi(`<si><t>${R.MISSING}</t></si>`)}</v></c>` : `<v>${addSi(`<si><t>${R.MISSING}</t></si>`)}</v></c>`))
      note('checklist', `${ref} ${rule.field}`, R.dash(rule.date(v)))
    } else if (t === 's') {
      const si = sis[+val]
      if (rule.whole) {
        const exp = rule.whole(basis)
        if (X.xSiText(si).replace(/\r/g, '') !== exp) report.warnings.push(`Pre-checklist ${ref}: 마스터 "${X.xSiText(si)}" ≠ 기준 "${exp}"`)
        /* 마스터가 칸 안 줄바꿈을 \r\n 으로 썼으면 그대로 */
        const text = /\r\n/.test(X.xSiText(si)) ? rule.whole(v).replace(/\r?\n/g, '\r\n') : rule.whole(v)
        nc = c.replace(/<v>[\s\S]*?<\/v>/, `<v>${addSi(`<si><t xml:space="preserve">${esc(text)}</t></si>`)}</v>`)
        note('checklist', `${ref} ${rule.field}`, text)
      } else {
        const actual = X.xSiSegments(si).map((s) => s.text)
        const exp = rule.segs(basis)
        if (actual.length !== exp.length || actual.some((a, i) => a.replace(/\r/g, '') !== exp[i]))
          report.warnings.push(`Pre-checklist ${ref}: 마스터 빨간 구간 "${actual.join(' / ')}" ≠ 기준 "${exp.join(' / ')}"`)
        const vals = rule.segs(v)
        nc = c.replace(/<v>[\s\S]*?<\/v>/, `<v>${addSi(X.xReplaceSi(si, vals, true))}</v>`)
        note('checklist', `${ref} ${rule.field}`, vals.join(' / '))
      }
    } else if (rule.whole) {
      /* 빈 빨간 칸에 값 넣기 */
      const text = rule.whole(v)
      nc = c.replace(/ t="\w+"/, '').replace(/^<c r="([A-Z]+\d+)"/, `<c r="$1" t="s"`).replace(/\/>$|>[\s\S]*<\/c>$/, `><v>${addSi(`<si><t xml:space="preserve">${esc(text)}</t></si>`)}</v></c>`)
      note('checklist', `${ref} ${rule.field}`, text)
    }
    sheet = sheet.replace(c, nc)
  }

  /* 빨간 글씨 → 기본색, 노란 채우기 → 없음 (새 글꼴·서식을 추가해 그 칸들만 바꾼다) */
  const fontsBlock = styles.match(/<fonts\b[\s\S]*?<\/fonts>/)[0]
  const xfsBlock = styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)[0]
  const newFonts = []
  const newXfs = []
  const fontMap = new Map()
  const xfMap = new Map()
  const plainFont = (fid) => {
    if (!fontMap.has(fid)) fontMap.set(fid, st.fonts.length + newFonts.push(st.fonts[fid].replace(/<color rgb="FFFF0000"\/>/i, '')) - 1)
    return fontMap.get(fid)
  }
  const mapXf = (s) => {
    if (xfMap.has(s)) return xfMap.get(s)
    let x = st.xfs[s]
    if (st.red[s]) x = x.replace(/fontId="(\d+)"/, (_, f) => `fontId="${plainFont(+f)}"`)
    if (st.yellow[s]) x = x.replace(/fillId="\d+"/, 'fillId="0"').replace(/\sapplyFill="1"/, '')
    const id = st.xfs.length + newXfs.push(x) - 1
    xfMap.set(s, id)
    return id
  }
  sheet = sheet.replace(/<c r="([A-Z]+\d+)"((?:"[^"]*"|[^">])*?) s="(\d+)"/g, (all, ref, mid, s) => {
    const k = +s
    if (!st.red[k] && !st.yellow[k]) return all
    return `<c r="${ref}"${mid} s="${mapXf(k)}"`
  })
  /*
   * 공유 문자열을 쓰는 것만 남기고 다시 번호를 매긴다 — 바꾸기 전 문자열(이전 기관 정보)이 파일 안에 남지 않게.
   * 서식 섞인 문자열의 빨간 run 도 기본색으로
   */
  const pool = [...sis, ...added]
  const used = new Map()
  let refs = 0
  sheet = sheet.replace(/(<c r="[A-Z]+\d+"(?:"[^"]*"|[^">])*? t="s"(?:"[^"]*"|[^">])*>\s*<v>)(\d+)(<\/v>)/g, (_, a, n, b) => {
    refs++
    if (!used.has(+n)) used.set(+n, used.size)
    return a + used.get(+n) + b
  })
  const allSi = [...used.keys()].map((i) => pool[i].replace(/<color rgb="FFFF0000"\/>/gi, ''))
  if (newFonts.length) styles = styles.replace(fontsBlock, fontsBlock.replace(/count="\d+"/, `count="${st.fonts.length + newFonts.length}"`).replace('</fonts>', newFonts.join('') + '</fonts>'))
  if (newXfs.length) styles = styles.replace(xfsBlock, xfsBlock.replace(/count="\d+"/, `count="${st.xfs.length + newXfs.length}"`).replace('</cellXfs>', newXfs.join('') + '</cellXfs>'))
  const head = sst.slice(0, sst.indexOf('<si>') >= 0 ? sst.indexOf('<si>') : sst.indexOf('</sst>'))
  sst = head.replace(/count="\d+"/, `count="${refs}"`).replace(/uniqueCount="\d+"/, `uniqueCount="${allSi.length}"`) + allSi.join('') + '</sst>'
  files.set(sheetPart, Buffer.from(sheet, 'utf8'))
  files.set('xl/sharedStrings.xml', Buffer.from(sst, 'utf8'))
  files.set('xl/styles.xml', Buffer.from(styles, 'utf8'))
  /* 이전 계산 결과 캐시가 있으면 지운다 */
  files.delete('xl/calcChain.xml')
  return writeZip([...files])
}

/**
 * CL 메일 본문(html): 노란 표시 구간을 새 값으로 바꾸고 노란 표시를 지운다.
 * 글자 조각마다 그 위를 감싼 태그 중 노란 표시가 있는지 보고, 이어진 노란 글자를 한 구간으로 본다.
 */
export function processClHtml(html, basis, v, report) {
  const tokens = html.split(/(<[^>]+>)/)
  const stack = []
  const segs = []
  let cur = null
  const isHi = (tag) => /mso-highlight:\s*yellow|background:\s*yellow/i.test(tag)
  const voidTag = /^<(br|img|hr|meta|link|input|o:p\s*\/|v:[^>]*\/)\b/i
  tokens.forEach((tk, i) => {
    if (!tk) return
    if (tk.startsWith('<')) {
      /* 문단·칸·줄바꿈이 바뀌면 구간을 끊는다 (표의 기관명 칸과 PI 칸이 붙지 않게) */
      if (/^<\/?(p|td|tr|br|div|li|table)\b/i.test(tk)) cur = null
      if (tk.startsWith('</')) stack.pop()
      else if (!tk.startsWith('<!') && !tk.endsWith('/>') && !voidTag.test(tk)) stack.push(isHi(tk))
      return
    }
    const text = unxml(tk.replace(/&nbsp;/g, ' '))
    if (!text.trim()) return
    if (stack.some(Boolean)) {
      if (!cur) segs.push((cur = { text: '', idx: [] }))
      cur.text += text
      cur.idx.push(i)
    } else cur = null
  })
  const rules = R.clRules(v)
  const exp = R.clRules(basis).map((x) => x.value.replace(/\n/g, ' '))
  const norm = (s) => s.replace(/\s+/g, ' ').trim()
  if (segs.length !== exp.length || segs.some((s, i) => norm(s.text) !== norm(exp[i])))
    report.warnings.push(`CL 메일: 마스터 표시 구간 "${segs.map((s) => norm(s.text)).join(' / ')}" ≠ 기준 "${exp.join(' / ')}"`)
  segs.forEach((s, k) => {
    const r = rules[k]
    if (!r) return
    s.idx.forEach((ti, j) => {
      tokens[ti] = j === 0 ? r.value.split('\n').map(esc).join('<br>') : ''
    })
    report.changes.push({ doc: 'CL 메일', field: r.field, value: r.value.replace(/\n/g, ', ') })
  })
  return tokens.join('').replace(/background:\s*yellow;?\s*mso-highlight:\s*yellow;?/gi, '').replace(/mso-highlight:\s*yellow;?/gi, '')
}

/* 명령줄에서 부를 때 */
if (process.argv[1] && process.argv[1].endsWith('generate.mjs')) {
  const masterZip = arg('master')
  const basis = JSON.parse(readFileSync(arg('basis'), 'utf8'))
  const values = JSON.parse(readFileSync(arg('values'), 'utf8'))
  const outDir = arg('out')
  mkdirSync(outDir, { recursive: true })
  const report = generate({ masterZip, basis, values, outDir })
  console.log(JSON.stringify({ warnings: report.warnings, missing: report.missing, files: report.files }, null, 2))
}

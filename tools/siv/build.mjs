#!/usr/bin/env node
// 기관 하나의 SIV 자료를 만들고 검사한 뒤 status.json 을 쓴다 (Document 탭이 읽는다).
//   node build.mjs --site-dir "<Document>\기관\039. ○○의원(PI ○○○)" [--root "<Document>"]
// site-dir 에는 values.json 이 있어야 한다 (자동 작업이 첨부 파일·To Do·검색으로 채운 값).
// 메일은 보내지 않고, 결재·eTMF·중앙문화사에는 아무것도 하지 않는다. 파일만 만든다.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generate, processClHtml } from './generate.mjs'
import { mergeDocx } from './lib/merge.mjs'
import { findLeftovers } from './lib/check.mjs'
import { findMarks, htmlHasMarks } from './lib/marks.mjs'
import { FIELD_LABEL, missingFields } from './lib/rules.mjs'
import { readZip } from './lib/zip.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (k) => {
  const i = process.argv.indexOf('--' + k)
  return i > 0 ? process.argv[i + 1] : undefined
}
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''))
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2), 'utf8')

/** PowerShell 스크립트 실행. 5분 안에 끝나지 않으면 그때 새로 뜬 창 없는 Office 를 닫는다 (결과 파일이 없으면 부른 쪽이 실패로 본다) */
function ps(script, args) {
  const before = new Set(hiddenOfficePids())
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'ps', script), ...args], { encoding: 'utf8', timeout: 5 * 60 * 1000 })
  if (r.error) for (const pid of hiddenOfficePids()) if (!before.has(pid)) spawnSync('taskkill', ['/PID', pid, '/F'])
  return r
}
const readResult = (p, what) => (existsSync(p) ? readJson(p) : { ok: false, error: what + ' 시간 초과' })

export function build(siteDir, root) {
  const master = readJson(join(root, 'master', 'master.json'))
  const masterZip = join(root, 'master', master.file)
  const input = readJson(join(siteDir, 'values.json'))
  const v = input.values
  /* Revision Reason 은 사용자가 따로 알려 준 내용이 없으면 항상 NA (사용자가 정함) */
  if (!String(v.icfRevReason ?? '').trim()) v.icfRevReason = 'NA'
  /* 메일 주소 모양이 이상하면(점·@ 빠짐 등) CL 받는 사람에 넣지 않고 묻는다 */
  const badEmail = v.email && !/^[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}$/.test(String(v.email).trim()) ? String(v.email) : ''
  v.email = badEmail ? '' : String(v.email ?? '').trim()
  const outDir = join(siteDir, '결과')
  /* 이전 결과는 지우지 않고 옮겨 둔다 (직접 고친 파일이 있을 수 있다) */
  if (existsSync(outDir)) {
    mkdirSync(join(siteDir, '이전 결과'), { recursive: true })
    renameSync(outDir, join(siteDir, '이전 결과', new Date().toISOString().replace(/[:.]/g, '-')))
  }
  mkdirSync(outDir, { recursive: true })
  const work = join(outDir, '_작업')

  const report = generate({ masterZip, basis: master.basis, values: v, outDir })

  /* CL 초안 */
  let clText = ''
  let clHtml = ''
  if (report.files.clTemplate) {
    const htmlIn = join(work, 'cl_master.html')
    const metaIn = join(work, 'cl_meta.json')
    const res = join(work, 'cl_master.json')
    const res2 = join(work, 'cl_result.json')
    /* 마스터 본문은 Outlook 으로 꺼낸다 (-ReadOnly: 읽기만) */
    ps('cl-draft.ps1', ['-Template', report.files.clTemplate, '-Result', res, '-ReadOnly'])
    const master0 = readResult(res, "CL 마스터 열기")
    if (!master0.ok) report.warnings.push('CL 마스터를 열지 못했습니다: ' + master0.error)
    else {
      const html = processClHtml(master0.html, master.basis, v, report)
      writeFileSync(htmlIn, html, 'utf8')
      writeJson(metaIn, { subject: report.files.clSubject, to: report.files.clTo })
      ps('cl-draft.ps1', ['-Template', report.files.clTemplate, '-Html', htmlIn, '-Meta', metaIn, '-Out', report.files.cl, '-Result', res2])
      const r = readResult(res2, "CL 초안 만들기")
      if (!r.ok) report.warnings.push('CL 초안을 만들지 못했습니다: ' + r.error)
      else {
        clText = [r.subject, r.to, r.cc, r.body].join('\n')
        clHtml = r.html
      }
    }
  }

  /* 통합 워드: 최종본(표시 없음)과 검토용(바꾼 곳 노란색) */
  const merged = { ok: false, error: '' }
  try {
    writeFileSync(report.files.final, mergeDocx(report.merge.map((r) => r.clean)))
    writeFileSync(report.files.review, mergeDocx(report.merge.map((r) => r.review)))
    merged.ok = true
  } catch (e) {
    merged.error = e instanceof Error ? e.message : String(e)
  }
  if (!merged.ok) report.warnings.push('통합 워드를 만들지 못했습니다: ' + merged.error)

  /* 열어 보기 검사: 모든 파일을 Office 로 열어 PDF 로 저장해 본다 */
  const unzipDir = join(work, '열어보기')
  mkdirSync(unzipDir, { recursive: true })
  const toRender = [report.files.checklist, ...(merged.ok ? [report.files.final, report.files.review] : [])].filter(Boolean)
  {
    /* zip 안 파일은 꺼내서 */
    const z = readZip(report.files.material)
    for (const [n, data] of z.all()) {
      const p = join(unzipDir, n)
      writeFileSync(p, data)
      toRender.push(p)
    }
  }
  const pdfDir = join(work, 'pdf')
  mkdirSync(pdfDir, { recursive: true })
  const rendered = toRender.map((f, i) => renderOne(f, join(pdfDir, f.replace(/^.*[\\/]/, '').replace(/\.\w+$/, '.pdf')), join(work, `render_${i}.json`)))
  const renderFail = rendered.filter((x) => !x.ok)

  /* 합친 쪽수 = 낱개 문서 쪽수의 합. 다르면 합치면서 모양이 밀린 것이다 */
  const base = (p) => basename(p)
  const pagesOf = (name) => rendered.find((x) => x.file === name)?.pages || 0
  const wantPages = report.review.reduce((n, r) => n + pagesOf(r.name), 0)
  const gotPages = [report.files.final, report.files.review].map((p) => pagesOf(base(p)))
  const shifted = merged.ok && (!wantPages || gotPages.some((n) => n !== wantPages))
  if (shifted) report.warnings.push(`통합 워드(최종본·검토용)가 ${gotPages.join('·')}쪽인데 낱개 문서의 합은 ${wantPages}쪽입니다 — 모양이 밀렸는지 확인 필요`)

  /* 표시가 없어 바꾸지 않지만 기관에 따라 달라지는 곳 */
  const questions = [...(input.questions || [])]
  if (v.dept !== master.basis.dept)
    questions.push(`03 이력서의 "진료과/직위: ${master.basis.dept} / 원장"은 노란 표시가 없어 그대로 두었습니다. 이 기관 진료과${v.dept ? '(' + v.dept + ')' : ''}에 맞는지 확인해 주세요`)

  if (!(Number.parseInt(v.cases, 10) > 0))
    questions.push('계약례를 몰라 Enrollment log(ISF 7.1 Screening·Enrollment log, 7.2 Identification log 공용)의 Subject No. 를 비워 두었어요. 계약례를 적거나 계약서를 넣고 다시 만들면 번호가 채워져요')
  if (badEmail) questions.push(`PI 메일 주소 "${badEmail}" 의 모양이 이상해요(점이나 @ 가 빠졌는지 봐 주세요). CL 받는 사람과 이력서에는 넣지 않았어요`)

  /* 최종본에 하이라이트·빨간 글씨·노란 칸이 하나라도 남으면 전달하지 않는다 */
  const finals = [report.files.material, report.files.checklist, merged.ok && report.files.final].filter(Boolean)
  const marks = findMarks(finals)
  if (htmlHasMarks(clHtml)) marks.push({ file: 'CL 초안', mark: '노란 표시' })
  for (const m of marks.slice(0, 20)) report.warnings.push(`최종본에 표시가 남았습니다: ${m.file} · ${m.mark}`)

  /* 이전 기관 정보 검색 */
  const sources = [
    { label: 'SIV Material zip', path: report.files.material },
    report.files.checklist && { label: 'Pre-checklist', path: report.files.checklist },
    merged.ok && { label: '최종본 통합 워드', path: report.files.final },
    merged.ok && { label: '검토용 통합 워드', path: report.files.review },
    clText && { label: 'CL 초안', text: clText },
  ].filter(Boolean)
  const left = findLeftovers(sources, master.searchTerms, v)

  const missing = missingFields(v)
  for (const o of left.overlap) report.warnings.push(`새 값에도 들어 있는 검색어라 직접 확인 필요: ${o.file} · "${o.term}" · …${o.context}…`)
  const complete = merged.ok && report.files.checklist && clText && report.files.materialList.length === 14
  const mismatch = report.warnings.some((w) => /≠|규칙은|규칙에 없는|알 수 없는 문서|찾지 못했습니다|칸이 없습니다/.test(w))
  const ok = !renderFail.length && !left.hits.length && complete && !mismatch && !shifted && !marks.length
  const status = {
    project: input.project || 'MSD - 엔플론시아',
    site: input.site,
    visitId: input.visitId || '',
    visitDate: v.sivDate,
    visitTime: v.sivTime || '',
    builtAt: new Date().toISOString(),
    master: master.file,
    state: !ok ? 'blocked' : missing.length || questions.length ? 'needs-info' : 'ready',
    outDir,
    items: [
      { key: 'material', type: '최종본 · SIV Material zip', path: report.files.material },
      merged.ok && { key: 'final', type: '최종본 · 통합 워드', path: report.files.final },
      report.files.checklist && { key: 'checklist', type: '최종본 · Pre-checklist', path: report.files.checklist },
      clText && { key: 'cl', type: '최종본 · CL 초안', path: report.files.cl },
      merged.ok && { key: 'review', type: '검토용 · 통합 워드 (노란 표시, 올리지 않음)', path: report.files.review },
    ].filter(Boolean),
    values: Object.fromEntries(Object.keys(FIELD_LABEL).map((k) => [FIELD_LABEL[k], Array.isArray(v[k]) ? v[k].join(', ') : v[k] ?? ''])),
    sources: input.sources || {},
    changes: report.changes,
    missing: missing.map((k) => FIELD_LABEL[k]),
    assumed: (input.assumed || []).map((k) => FIELD_LABEL[k] || k),
    questions,
    warnings: report.warnings,
    checks: {
      render: rendered.map((x) => ({ file: x.file, ok: x.ok, pages: x.pages, error: x.error, pdf: x.pdf })),
      marks: marks.slice(0, 50),
      leftovers: left.hits.slice(0, 50),
      overlap: left.overlap.slice(0, 20),
    },
  }
  writeJson(join(siteDir, 'status.json'), status)
  writeFileSync(join(outDir, '바꾼 값·채우지 못한 값.txt'), summaryText(status), 'utf8')
  return status
}

/** 창 없이 떠 있는 Word·Excel 의 PID. PowerPoint 는 사용자 창과 한 프로세스라 강제로 닫지 않는다 */
function hiddenOfficePids() {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process WINWORD,EXCEL -ErrorAction SilentlyContinue | Where-Object { -not $_.MainWindowTitle } | ForEach-Object { $_.Id }'], { encoding: 'utf8' })
  return (r.stdout || '').split(/\s+/).filter(Boolean)
}

/**
 * 파일 하나를 Office 로 열어 PDF 로 저장해 본다. 2분 안에 끝나지 않으면(대화 상자 등으로 멈춤)
 * 그때 새로 뜬 창 없는 Office 만 닫고 실패로 적는다
 */
function renderOne(file, pdf, resPath) {
  const before = new Set(hiddenOfficePids())
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'ps', 'render-one.ps1'), '-File', file, '-Pdf', pdf, '-Result', resPath], { encoding: 'utf8', timeout: 120000 })
  const name = file.replace(/^.*[\\/]/, '')
  if (r.error || !existsSync(resPath)) {
    for (const pid of hiddenOfficePids()) if (!before.has(pid)) spawnSync('taskkill', ['/PID', pid, '/F'])
    return { file: name, pdf, ok: false, pages: 0, error: r.error ? 'Office 가 2분 안에 열지 못함' : '결과 없음' }
  }
  return { file: name, pdf, ...readJson(resPath) }
}

/** 사람이 읽는 짧은 목록 */
export function summaryText(s) {
  const L = []
  L.push(`${s.site} · SIV ${s.visitDate} ${s.visitTime}`)
  L.push('')
  L.push('[바꾼 값]')
  for (const [k, val] of Object.entries(s.values)) if (val !== '' && val != null) L.push(`- ${k}: ${val}${s.sources[k] ? `  (출처: ${s.sources[k]})` : ''}`)
  L.push('')
  L.push('[채우지 못한 값]')
  if (!s.missing.length) L.push('- 없음')
  for (const k of s.missing) L.push(`- ${k}`)
  if (s.assumed.length) {
    L.push('')
    L.push('[임시로 넣은 값 — 확인 필요]')
    for (const k of s.assumed) L.push(`- ${k}`)
  }
  if (s.questions.length) {
    L.push('')
    L.push('[여쭤볼 것]')
    for (const q of s.questions) L.push(`- ${q}`)
  }
  if (s.warnings.length || s.checks.leftovers.length || s.checks.render.some((x) => !x.ok)) {
    L.push('')
    L.push('[검사]')
    for (const w of s.warnings) L.push(`- ${w}`)
    for (const r of s.checks.render.filter((x) => !x.ok)) L.push(`- 열리지 않음: ${r.file} (${r.error})`)
    for (const h of s.checks.leftovers) L.push(`- 이전 기관 정보 남음: ${h.file} · "${h.term}" · …${h.context}…`)
  }
  return L.join('\r\n')
}

if (process.argv[1] && process.argv[1].endsWith('build.mjs')) {
  const siteDir = resolve(arg('site-dir'))
  const root = resolve(arg('root') || join(siteDir, '..', '..'))
  const s = build(siteDir, root)
  console.log(JSON.stringify({ state: s.state, missing: s.missing, warnings: s.warnings, render: s.checks.render.filter((x) => !x.ok), leftovers: s.checks.leftovers.length }, null, 2))
}

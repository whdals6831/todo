#!/usr/bin/env node
// 자동 작업의 할 일 목록: 어떤 기관을 (다시) 만들지, 마스터에 새 파일이 있는지.
//   node plan.mjs --root "<Document>" --visits "<visits.json>"
// visits.json: To Do 에서 읽은 다가오는 엔플론시아 SIV 외근 [{ id, date, time, site, memo }]
// 결과(JSON): { masterNew: [...], sites: [{ site, folder, visit, action, why }] }
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { siteFolderName, sameSite } from './lib/site.mjs'

const arg = (k) => {
  const i = process.argv.indexOf('--' + k)
  return i > 0 ? process.argv[i + 1] : undefined
}
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')) : null)

export function plan(root, visits) {
  const master = readJson(join(root, 'master', 'master.json'))
  const newDir = join(root, 'master', '새 파일')
  const masterNew = existsSync(newDir) ? readdirSync(newDir).filter((n) => statSync(join(newDir, n)).isFile()) : []
  const siteRoot = join(root, '기관')
  const folders = existsSync(siteRoot) ? readdirSync(siteRoot).filter((n) => statSync(join(siteRoot, n)).isDirectory()) : []
  const out = []
  const seen = new Set()
  const decide = (folder, visit) => {
    const dir = join(siteRoot, folder)
    const req = readJson(join(dir, 'request.json'))
    const st = readJson(join(dir, 'status.json'))
    const conf = readJson(join(dir, 'confirm.json'))
    const site = visit?.site || req?.site || st?.site || folder
    const attached = existsSync(join(dir, '첨부')) ? readdirSync(join(dir, '첨부')) : []
    const newestAttach = Math.max(0, ...attached.map((n) => statSync(join(dir, '첨부', n)).mtimeMs))
    let action = 'skip'
    let why = '최신'
    if (!visit && !st) [action, why] = ['wait', 'To Do 에 SIV 일정이 없어 기다림 (일정을 등록하면 만든다)']
    else if (!visit) [action, why] = ['skip', 'SIV 일정이 지났거나 없음']
    else if (!st) [action, why] = ['build', '처음 만듦']
    else if (st.visitDate !== visit.date || (st.visitTime || '') !== (visit.time || '')) [action, why] = ['build', `SIV 일정이 바뀜 (${st.visitDate} ${st.visitTime || ''} → ${visit.date} ${visit.time || ''})`]
    else if (req && req.updatedAt > st.builtAt) [action, why] = ['build', '새 첨부·답이 있음']
    else if (newestAttach > Date.parse(st.builtAt)) [action, why] = ['build', '첨부 폴더에 새 파일이 있음']
    else if (master && st.master !== master.file) [action, why] = ['build', '마스터가 바뀜']
    else if (masterNew.length) [action, why] = ['build', '마스터에 새 파일이 있음 (마스터를 합친 뒤 다시 만든다)']
    const allOk = st && conf && conf.builtAt === st.builtAt && st.items.every((it) => conf.items?.[it.key])
    if (action === 'build' && allOk && why === '마스터가 바뀜') [action, why] = ['skip', '이미 확인 완료 — 마스터가 바뀌었지만 다시 만들지 않음']
    out.push({ site, folder, dir, visit: visit || null, action, why, attached, answers: req?.answers || {}, notes: req?.notes || [] })
  }
  for (const v of visits) {
    const folder = folders.find((f) => sameSite(f, v.site)) || siteFolderName(v.site)
    seen.add(folder)
    decide(folder, v)
  }
  for (const f of folders) if (!seen.has(f)) decide(f, null)
  return { master: master?.file || null, masterNew, sites: out }
}

if (process.argv[1] && process.argv[1].endsWith('plan.mjs')) {
  const root = arg('root')
  const visits = readJson(arg('visits')) || []
  const result = plan(root, visits)
  /* --only <target.json>: "지금 만들기"를 누른 기관 하나만. SIV 일정이 있으면 바뀐 것이 없어도 다시 만든다 */
  const only = arg('only')
  if (only) {
    const folder = readJson(only)?.folder
    const site = result.sites.find((x) => x.folder === folder)
    if (site?.visit) [site.action, site.why] = ['build', '지금 만들기 버튼을 누름']
    result.sites = [site || { site: folder, folder, action: 'skip', why: 'To Do 에서 이 기관의 다가오는 SIV 일정을 찾지 못했어요.' }]
    writeFileSync(join(root, '_job', 'target_plan.json'), JSON.stringify(result, null, 2), 'utf8')
  }
  console.log(JSON.stringify(result, null, 2))
}

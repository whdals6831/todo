#!/usr/bin/env node
// 눈으로 확인할 쪽을 그림(PNG)으로: Enrollment log 1쪽, 07 Training 1쪽, PPT 1·9쪽, Pre-checklist, 통합 워드(최종본·검토용) 앞쪽
//   node snap.mjs --site-dir "<기관 폴더>"
// build.mjs 가 만든 PDF(status.json checks.render)를 쓴다. 그림 경로를 한 줄씩 출력한다.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const arg = (k) => {
  const i = process.argv.indexOf('--' + k)
  return i > 0 ? process.argv[i + 1] : undefined
}
const siteDir = arg('site-dir')
const st = JSON.parse(readFileSync(join(siteDir, 'status.json'), 'utf8'))
const outDir = join(st.outDir, '_작업', 'png')
mkdirSync(outDir, { recursive: true })
const want = [
  [/Enrollment log/i, '1', 'enroll'],
  [/^07\./, '1', 'training'],
  [/SIV PPT/i, '1,9', 'ppt'],
  [/pre-Checklist/i, '1', 'checklist'],
  [/SIV Material_통합_/, '1,2', 'final'],
  [/^\[검토용\]/, '1', 'review'],
]
for (const [re, pages, tag] of want) {
  const r = st.checks.render.find((x) => re.test(x.file) && x.ok && x.pdf)
  if (!r || !existsSync(r.pdf)) continue
  const tmp = join(outDir, '_' + tag)
  mkdirSync(tmp, { recursive: true })
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'ps', 'pdf2png.ps1'), '-Pdf', r.pdf, '-OutDir', tmp, '-Pages', pages, '-Width', '1200'], { encoding: 'utf8', timeout: 120000 })
  /* 한글 파일 이름을 짧은 영문 이름으로 */
  for (const f of readdirSync(tmp)) {
    const p = /_p(\d+)\.png$/.exec(f)
    if (!p) continue
    const dest = join(outDir, `${tag}_p${p[1]}.png`)
    renameSync(join(tmp, f), dest)
    console.log(dest)
  }
}

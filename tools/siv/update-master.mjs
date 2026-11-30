#!/usr/bin/env node
// Document 탭에서 올린 새 마스터 파일(master/새 파일)을 마스터에 합친다.
//   node update-master.mjs --root "<Document>"
//  - zip 을 올렸으면 마스터 전체를 그 zip 으로 바꾼다
//  - docx·pptx·xlsx·msg 를 올렸으면 마스터 zip 안의 같은 문서만 바꾼 새 zip 을 만든다
// 바뀌기 전 마스터와 올린 파일은 master/이전 으로 옮긴다 (지우지 않는다).
// 합친 뒤 기준 값(master.json 의 basis)으로 규칙을 검사해 경고를 master.json 에 남긴다.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generate } from './generate.mjs'
import { docKind } from './lib/rules.mjs'
import { readZip, writeZip } from './lib/zip.mjs'

const arg = (k) => {
  const i = process.argv.indexOf('--' + k)
  return i > 0 ? process.argv[i + 1] : undefined
}
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)

/** 마스터 zip 안 파일의 종류 (같은 종류끼리 바꾼다) */
function kindOf(name) {
  const base = name.replace(/^.*[\\/]/, '')
  if (/\.msg$/i.test(base)) return /Confirmation/i.test(base) ? 'cl' : /Follow-?up/i.test(base) ? 'ful' : null
  return docKind(base)
}

export function updateMaster(root) {
  const mdir = join(root, 'master')
  const newDir = join(mdir, '새 파일')
  const oldDir = join(mdir, '이전')
  const info = JSON.parse(readFileSync(join(mdir, 'master.json'), 'utf8'))
  const incoming = existsSync(newDir) ? readdirSync(newDir).filter((n) => statSync(join(newDir, n)).isFile()) : []
  if (!incoming.length) return { changed: false, message: '새 파일 없음' }
  mkdirSync(oldDir, { recursive: true })
  const stamp = today()
  const result = { changed: true, replaced: [], skipped: [], file: '', warnings: [] }

  const zips = incoming.filter((n) => /\.zip$/i.test(n))
  let newZipName
  if (zips.length) {
    /* 가장 최근에 올린 zip 하나로 마스터 전체를 바꾼다 */
    zips.sort((a, b) => statSync(join(newDir, b)).mtimeMs - statSync(join(newDir, a)).mtimeMs)
    newZipName = zips[0]
    copyFileSync(join(newDir, newZipName), join(mdir, newZipName))
    result.replaced.push('마스터 전체 → ' + newZipName)
    for (const z of zips.slice(1)) result.skipped.push(z + ' (zip 이 여러 개라 가장 최근 것만 썼어요)')
  } else {
    const cur = readZip(join(mdir, info.file))
    const files = [...cur.all()]
    for (const n of incoming) {
      const k = kindOf(n)
      const i = k ? files.findIndex(([name]) => kindOf(name) === k) : -1
      if (i < 0) {
        result.skipped.push(n + ' (마스터에서 같은 문서를 찾지 못함)')
        continue
      }
      const folder = files[i][0].replace(/[^/]*$/, '')
      result.replaced.push(files[i][0].replace(/^.*\//, '') + ' → ' + n)
      files[i] = [folder + n, readFileSync(join(newDir, n))]
    }
    if (!result.replaced.length) return { ...result, changed: false }
    newZipName = info.file.replace(/(_수정 \d{4}-\d{2}-\d{2})?\.zip$/i, '') + `_수정 ${stamp}.zip`
    writeZip(files, join(mdir, newZipName))
  }

  /* 바뀌기 전 마스터·올린 파일은 이전 으로 */
  if (info.file !== newZipName && existsSync(join(mdir, info.file))) renameSync(join(mdir, info.file), join(oldDir, `${stamp}_${info.file}`))
  writeFileSync(join(oldDir, `${stamp}_master.json`), JSON.stringify(info, null, 2))
  const usedDir = join(oldDir, `${stamp}_올린 파일`)
  mkdirSync(usedDir, { recursive: true })
  for (const n of incoming) renameSync(join(newDir, n), join(usedDir, n))

  /* 기준 값으로 규칙 검사 (기준 기관이 다른 마스터면 경고가 난다 → 자동 작업이 basis 를 고친다) */
  const tmp = join(tmpdir(), 'siv-master-check-' + Date.now())
  mkdirSync(tmp, { recursive: true })
  try {
    const rep = generate({ masterZip: join(mdir, newZipName), basis: info.basis, values: info.basis, outDir: tmp })
    result.warnings = rep.warnings
  } catch (e) {
    result.warnings = ['새 마스터를 읽지 못했습니다: ' + (e instanceof Error ? e.message : String(e))]
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  const next = { ...info, file: newZipName, addedAt: stamp, previous: info.file, warnings: result.warnings, needsBasis: result.warnings.length > 0 }
  writeFileSync(join(mdir, 'master.json'), JSON.stringify(next, null, 2))
  result.file = newZipName
  return result
}

if (process.argv[1] && process.argv[1].endsWith('update-master.mjs')) console.log(JSON.stringify(updateMaster(arg('root')), null, 2))

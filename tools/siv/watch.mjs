#!/usr/bin/env node
// Document 탭의 "지금 만들기" 버튼 요청을 기다렸다가 그 기관 자료만 만든다 (PC 에 로그인하면 창 없이 켜진다).
//   node watch.mjs [--root "<Document>"] [--runner "<시험용 실행 파일.mjs>"]
// 주고받는 파일 (모두 <Document>/_job 안)
//   요청/<기관 폴더 이름>.json   버튼을 누르면 탭이 쓴다 { requestedAt }. 시작하면 여기서 지운다
//   진행/<기관 폴더 이름>.json   여기서 쓴다 { state: running|done|failed, requestedAt, startedAt, finishedAt, message }
//   watcher.json                 켜져 있다는 표시 { at }
// 요청 파일의 내용은 실행에 쓰지 않는다. 파일 이름(기관 폴더)만 확인해서 쓴다.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { siteFolderName } from './lib/site.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const POLL_MS = 3000
const BEAT_MS = 15000
/** 기관 하나에 이 시간을 넘기면 멈춘 것으로 본다 */
const LIMIT_MS = 60 * 60 * 1000
/** run-daily.ps1 이 "이미 다른 작업이 돌고 있음"일 때 돌려주는 값 */
export const BUSY_CODE = 2

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}
/** 탭이 쓰다 만 파일을 읽지 않도록 다른 이름으로 쓴 뒤 바꾼다 */
const writeJson = (p, o) => {
  writeFileSync(p + '.tmp', JSON.stringify(o, null, 2), 'utf8')
  renameSync(p + '.tmp', p)
}

/** 요청 파일 이름이 기관 폴더 이름으로 맞는 것인가 (다른 폴더를 가리키는 이름은 받지 않는다) */
export const validFolder = (name) => !!name && name.length < 150 && basename(name) === name && siteFolderName(name) === name && !name.startsWith('.')

/** 기다리는 요청을 먼저 누른 순서로 */
export function pendingRequests(job) {
  const dir = join(job, '요청')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .map((n) => ({ folder: n.slice(0, -5), file: join(dir, n), requestedAt: readJson(join(dir, n))?.requestedAt || '' }))
    .filter((r) => r.requestedAt)
    .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))
}

/** 실행이 끝난 뒤 결과: 자료가 이번에 새로 만들어졌으면 done, 아니면 failed 와 이유 */
export function outcome(root, folder, startedAt) {
  const st = readJson(join(root, '기관', folder, 'status.json'))
  if (st?.builtAt && st.builtAt >= startedAt) {
    if (st.state === 'blocked') return { state: 'done', message: '만들었지만 검사에 걸려 전달을 보류했어요.' }
    return { state: 'done', message: st.missing?.length ? `다 만들었어요. 아직 채우지 못한 값이 ${st.missing.length}개 있어요.` : '다 만들었어요. 확인해 주세요.' }
  }
  const job = join(root, '_job')
  const said = readJson(join(job, 'target_result.json'))
  if (said?.message) return { state: 'failed', message: String(said.message).slice(0, 300) }
  const site = readJson(join(job, 'target_plan.json'))?.sites?.[0]
  if (site && site.action !== 'build') return { state: 'failed', message: `만들지 못했어요. ${site.why}` }
  return { state: 'failed', message: '만들지 못했어요. 다시 눌러 보고, 또 안 되면 Document 폴더의 _job 기록을 Claude 에게 보여 주세요.' }
}

/** 실행하고 끝날 때까지 기다린다 → 종료 값 (시간이 넘으면 -1) */
function runJob(root, runner) {
  return new Promise((resolve) => {
    const target = join(root, '_job', 'target.json')
    const child = runner
      ? spawn(process.execPath, [runner, root, target], { windowsHide: true, stdio: 'ignore' })
      : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'run-daily.ps1'), '-Root', root, '-Target'], { windowsHide: true, stdio: 'ignore' })
    const timer = setTimeout(() => {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
      resolve(-1)
    }, LIMIT_MS)
    child.on('error', () => {
      clearTimeout(timer)
      resolve(1)
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      resolve(code ?? 1)
    })
  })
}

/** 요청 하나를 처리한다. 다른 작업이 돌고 있으면 요청을 그대로 두고 "busy" */
export async function handle(root, req, runner) {
  const job = join(root, '_job')
  const prog = join(job, '진행', req.folder + '.json')
  if (!validFolder(req.folder)) {
    rmSync(req.file, { force: true })
    return 'invalid'
  }
  const startedAt = new Date().toISOString()
  for (const f of ['target_result.json', 'target_plan.json']) rmSync(join(job, f), { force: true })
  writeJson(join(job, 'target.json'), { folder: req.folder })
  /* 진행 표시를 먼저 쓰고 요청을 지운다 (탭에서 버튼이 잠깐 풀리지 않게) */
  const before = readJson(prog)
  writeJson(prog, { state: 'running', requestedAt: req.requestedAt, startedAt })
  const original = readFileSync(req.file)
  rmSync(req.file, { force: true })
  const code = await runJob(root, runner)
  if (code === BUSY_CODE) {
    /* 아침 작업 등이 돌고 있다 → 요청을 되돌려 놓고 차례를 기다린다 */
    writeFileSync(req.file, original)
    if (before) writeJson(prog, before)
    else rmSync(prog, { force: true })
    return 'busy'
  }
  const r = code === -1 ? { state: 'failed', message: '한 시간이 넘어 멈췄어요. 다시 눌러 주세요.' } : outcome(root, req.folder, startedAt)
  writeJson(prog, { ...r, requestedAt: req.requestedAt, startedAt, finishedAt: new Date().toISOString() })
  return r.state
}

/** 지난번에 만드는 도중 꺼졌으면(PC 종료 등) 계속 "만드는 중"으로 보이지 않게 */
export function clearInterrupted(job) {
  const dir = join(job, '진행')
  for (const n of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const p = readJson(join(dir, n))
    if (p?.state === 'running') writeJson(join(dir, n), { ...p, state: 'failed', finishedAt: new Date().toISOString(), message: '만드는 도중에 PC 가 꺼졌거나 멈췄어요. 다시 눌러 주세요.' })
  }
}

async function main() {
  const arg = (k) => {
    const i = process.argv.indexOf('--' + k)
    return i > 0 ? process.argv[i + 1] : undefined
  }
  const root = arg('root') || 'C:\\Users\\1-26-104\\Desktop\\Claude\\Document'
  const runner = arg('runner')
  const job = join(root, '_job')
  for (const d of ['요청', '진행']) mkdirSync(join(job, d), { recursive: true })
  const beatFile = join(job, 'watcher.json')

  /* 하나만 켜 둔다 */
  const old = readJson(beatFile)
  if (old?.pid && old.pid !== process.pid && Date.now() - Date.parse(old.at) < BEAT_MS * 3) {
    try {
      process.kill(old.pid, 0)
      return
    } catch {
      /* 이미 꺼진 것 */
    }
  }
  const beat = () => {
    try {
      writeJson(beatFile, { at: new Date().toISOString(), pid: process.pid })
    } catch {
      /* 탭이 읽는 순간과 겹침: 다음 번에 다시 쓴다 */
    }
  }
  clearInterrupted(job)
  beat()
  setInterval(beat, BEAT_MS)
  for (;;) {
    let wait = POLL_MS
    try {
      const req = pendingRequests(job)[0]
      if (req && (await handle(root, req, runner)) === 'busy') wait = 20000
    } catch {
      wait = 10000
    }
    await new Promise((r) => setTimeout(r, wait))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()

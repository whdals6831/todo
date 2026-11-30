# Morning job: run Claude Code headless with only the tools the job needs (see job.md, job-settings.json).
# Started by Windows Task Scheduler every morning, by the "make now" .cmd in the Document folder,
# or with -Target by watch.mjs (the "make now" button of one site; the folder name is in _job/target.json).
# It only writes files under the Document folder. It never sends mail or changes To Do.
# dontAsk mode: anything not listed under "allow" in job-settings.json is denied.
# Exit code 2: another run is in progress.
param([string]$Root = 'C:\Users\1-26-104\Desktop\Claude\Document', [switch]$Target)
$ErrorActionPreference = 'Continue'
$tools = Split-Path -Parent $MyInvocation.MyCommand.Path
$jobDir = Join-Path $Root '_job'
New-Item -ItemType Directory -Force -Path $jobDir | Out-Null
$log = Join-Path $jobDir ('run_' + (Get-Date -Format 'yyyy-MM-dd_HHmmss') + '.log')

# One run at a time. The file is kept open (no sharing) while running, so Windows releases it
# by itself even if this process is killed or the PC is turned off.
$lockStream = $null
try {
  $lockStream = [IO.File]::Open((Join-Path $jobDir 'running.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
} catch {
  Write-Output 'already running'
  exit 2
}

try {
  $claude = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
  $jobMd = (Join-Path $tools 'job.md').Replace('\', '/')
  $prompt = "Read the instruction file $jobMd with the Read tool and carry it out exactly, step by step. Today is " + (Get-Date -Format 'yyyy-MM-dd') + '.'
  if ($Target) { $prompt += ' This is a TARGET run: follow the TARGET section and build only the one site in _job/target.json.' }
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  # A build takes about 5 minutes per site
  $env:BASH_DEFAULT_TIMEOUT_MS = '1200000'
  $env:BASH_MAX_TIMEOUT_MS = '1200000'
  Set-Location $Root
  $out = & $claude -p $prompt --settings (Join-Path $tools 'job-settings.json') --permission-mode dontAsk --output-format text 2>&1
  $out | Out-File -FilePath $log -Encoding utf8
} finally {
  $lockStream.Close()
}
exit 0

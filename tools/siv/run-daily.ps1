# Morning job: run Claude Code headless with only the tools the job needs (see job.md, job-settings.json).
# Started by Windows Task Scheduler every morning, or by the "make now" .cmd in the Document folder.
# It only writes files under the Document folder. It never sends mail or changes To Do.
# dontAsk mode: anything not listed under "allow" in job-settings.json is denied.
param([string]$Root = 'C:\Users\1-26-104\Desktop\Claude\Document')
$ErrorActionPreference = 'Continue'
$tools = Split-Path -Parent $MyInvocation.MyCommand.Path
$jobDir = Join-Path $Root '_job'
New-Item -ItemType Directory -Force -Path $jobDir | Out-Null
$log = Join-Path $jobDir ('run_' + (Get-Date -Format 'yyyy-MM-dd_HHmm') + '.log')

# One run at a time
$lock = Join-Path $jobDir 'running.lock'
if ((Test-Path $lock) -and ((Get-Date) - (Get-Item $lock).LastWriteTime).TotalHours -lt 3) {
  'already running' | Out-File -FilePath $log -Encoding utf8
  exit 0
}
Set-Content -Path $lock -Value (Get-Date -Format o)

try {
  $claude = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
  $jobMd = (Join-Path $tools 'job.md').Replace('\', '/')
  $prompt = "Read the instruction file $jobMd with the Read tool and carry it out exactly, step by step. Today is " + (Get-Date -Format 'yyyy-MM-dd') + '.'
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
  # A build takes about 5 minutes per site
  $env:BASH_DEFAULT_TIMEOUT_MS = '1200000'
  $env:BASH_MAX_TIMEOUT_MS = '1200000'
  Set-Location $Root
  $out = & $claude -p $prompt --settings (Join-Path $tools 'job-settings.json') --permission-mode dontAsk --output-format text 2>&1
  $out | Out-File -FilePath $log -Encoding utf8
} finally {
  Remove-Item -Path $lock -Force -ErrorAction SilentlyContinue
}

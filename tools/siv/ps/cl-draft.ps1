# Make the CL draft from the master .msg (never sends).
# Subject, To and HTML body are replaced; CC and embedded images stay. Saved as a .msg file only.
# Then the saved file is opened again and its text is written out for the leftover check.
# Args: -Template <master msg> -Html <utf8 html file> -Meta <json: { subject, to }> -Out <msg> -Result <json>
#       -ReadOnly : only read the template (subject, to, cc, body, html) into -Result
param([string]$Template, [string]$Html, [string]$Meta, [string]$Out, [string]$Result, [switch]$ReadOnly)
$ErrorActionPreference = 'Stop'
$res = @{ ok = $false; error = ''; subject = ''; to = ''; cc = ''; body = ''; html = '' }
function Read-Item($it) {
  $res.subject = $it.Subject
  $res.to = $it.To
  $res.cc = $it.CC
  $res.body = $it.Body
  $res.html = $it.HTMLBody
}
try {
  $ol = New-Object -ComObject Outlook.Application
  $item = $ol.CreateItemFromTemplate($Template)
  if ($ReadOnly) {
    Read-Item $item
    $item.Close(1)
  } else {
    $m = Get-Content -LiteralPath $Meta -Raw -Encoding UTF8 | ConvertFrom-Json
    $item.Subject = $m.subject
    # Remove every To recipient of the master (the old site's PI), then add the new one if known. CC stays.
    for ($i = $item.Recipients.Count; $i -ge 1; $i--) {
      $r = $item.Recipients.Item($i)
      if ($r.Type -eq 1) { $r.Delete() }
    }
    if ($m.to) { $nr = $item.Recipients.Add($m.to); $nr.Type = 1 }
    $item.HTMLBody = Get-Content -LiteralPath $Html -Raw -Encoding UTF8
    if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Force }
    $item.SaveAs($Out, 9)   # olMSGUnicode
    $item.Close(1)          # olDiscard: nothing goes to Drafts or Outbox
    $back = $ol.Session.OpenSharedItem($Out)
    Read-Item $back
    $back.Close(1)
  }
  $res.ok = $true
} catch {
  $res.error = $_.Exception.Message
}
[IO.File]::WriteAllText($Result, ($res | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))

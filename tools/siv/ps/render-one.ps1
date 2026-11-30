# Open one Office file read-only and save it as PDF (render check). Run with a timeout from Node.
# Args: -File <docx|pptx|xlsx> -Pdf <pdf path> -Result <json file>
param([string]$File, [string]$Pdf, [string]$Result)
$ErrorActionPreference = 'Stop'
$row = @{ ok = $false; error = ''; pages = 0 }
$app = $null
$keepOpen = $false
try {
  switch -regex ($File) {
    '\.docx$' {
      $app = New-Object -ComObject Word.Application
      $app.Visible = $false
      $app.DisplayAlerts = 0
      $app.Options.UpdateLinksAtOpen = $false
      # FileName, ConfirmConversions, ReadOnly, AddToRecentFiles, PasswordDocument, PasswordTemplate, Revert,
      # WritePasswordDocument, WritePasswordTemplate, Format, Encoding, Visible, OpenAndRepair, DocumentDirection, NoEncodingDialog
      $d = $app.Documents.Open($File, $false, $true, $false, '', '', $false, '', '', 0, 0, $false, $false, 0, $true)
      $row.pages = $d.ComputeStatistics(2)
      $d.ExportAsFixedFormat($Pdf, 17)
      $d.Close(0)
    }
    '\.pptx$' {
      # PowerPoint is single-instance: this may attach to the user's own window, so never quit it then
      $keepOpen = [bool](Get-Process POWERPNT -ErrorAction SilentlyContinue)
      $app = New-Object -ComObject PowerPoint.Application
      $p = $app.Presentations.Open($File, -1, 0, 0)
      $row.pages = $p.Slides.Count
      $p.SaveAs($Pdf, 32)
      $p.Close()
    }
    '\.xlsx$' {
      $app = New-Object -ComObject Excel.Application
      $app.Visible = $false
      $app.DisplayAlerts = $false
      $wb = $app.Workbooks.Open($File, 0, $true)
      $wb.ExportAsFixedFormat(0, $Pdf)
      $row.pages = 1
      $wb.Close($false)
    }
  }
  $row.ok = $true
} catch {
  $row.error = $_.Exception.Message
} finally {
  if ($app -and $File -match '.pptx$' -and -not $keepOpen) { try { $keepOpen = $app.Presentations.Count -gt 0 } catch { $keepOpen = $true } }
  if ($app -and -not $keepOpen) { try { $app.Quit() | Out-Null } catch {} }
}
[IO.File]::WriteAllText($Result, ($row | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))

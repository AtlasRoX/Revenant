# Times one cold /api/lookup on a local dev server (route compiled first, so only the lookup is measured).
# Usage: pwsh scripts/time-lookup.ps1 [-Url geocities.com] [-Port 3111]
param([string]$Url = "geocities.com", [int]$Port = 3111)

$log = Join-Path $env:TEMP "revenant-time-lookup.log"
$p = Start-Process -FilePath "npx.cmd" -ArgumentList "next", "dev", "-p", "$Port" -PassThru -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError "$log.err"
try {
  $up = $false
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Milliseconds 1000
    try { Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 5 | Out-Null; $up = $true; break } catch {}
  }
  if (-not $up) { "server did not start"; exit 1 }
  # Compile the route with a request that never reaches the Archive (400).
  try { Invoke-WebRequest -Uri "http://localhost:$Port/api/lookup" -UseBasicParsing -TimeoutSec 60 | Out-Null } catch {}
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-WebRequest -Uri "http://localhost:$Port/api/lookup?url=$Url" -UseBasicParsing -TimeoutSec 60
  $ms = $sw.ElapsedMilliseconds
  "status: $($r.StatusCode)  time: $ms ms"
  $r.Content
}
finally {
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "$Port" -and $_.Name -match "node" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}

# Times one cold /api/lookup on a local dev server (route compiled first, so only the lookup is measured).
# Usage: pwsh scripts/time-lookup.ps1 [-Url geocities.com] [-Port 3111]
#        pwsh scripts/time-lookup.ps1 -NoCache   (blanks DATABASE_URL so the Wayback cache is off)
#        pwsh scripts/time-lookup.ps1 -Repeat 2  (second call shows the cache)
param([string]$Url = "geocities.com", [int]$Port = 3111, [switch]$NoCache, [int]$Repeat = 1, [int]$PauseSeconds = 8)

# Process env wins over .env.local in Next.js, so an empty value disables the cache.
if ($NoCache) { $env:DATABASE_URL = "" }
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
  for ($n = 1; $n -le $Repeat; $n++) {
    if ($n -gt 1) { Start-Sleep -Seconds $PauseSeconds } # let after() cache writes finish
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-WebRequest -Uri "http://localhost:$Port/api/lookup?url=$Url" -UseBasicParsing -TimeoutSec 60
    $ms = $sw.ElapsedMilliseconds
    "call ${n}: status $($r.StatusCode)  time $ms ms"
    if ($n -eq $Repeat) { $r.Content }
  }
  "--- server log lines about the cache or limiter:"
  Get-Content $log, "$log.err" -ErrorAction SilentlyContinue | Select-String -Pattern "wayback|rate-limit|background|env\]" | Select-Object -First 8 | ForEach-Object { $_.Line }
}
finally {
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "$Port" -and $_.Name -match "node" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}

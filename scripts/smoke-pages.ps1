# Server-renders the UI routes on a local dev server and checks status codes and key markup.
# No Archive traffic: the tomb page fetches /api/lookup only in the browser.
param([int]$Port = 3112)

$p = Start-Process -FilePath "npx.cmd" -ArgumentList "next", "dev", "-p", "$Port" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$env:TEMP\revenant-smoke.log" -RedirectStandardError "$env:TEMP\revenant-smoke.err"
try {
  for ($i = 0; $i -lt 90; $i++) { Start-Sleep -Milliseconds 1000; try { Invoke-WebRequest "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 10 | Out-Null; break } catch {} }
  $checks = @(
    @{ path = "/"; status = 200; must = @('role="search"', 'Website address', 'Find its grave', 'Skip to content', '<html lang="en"') },
    @{ path = "/tomb/geocities.com"; status = 200; must = @('geocities.com', 'aria-busy="true"') },
    # With Partial Prerendering the 200 status is sent before notFound() runs inside <Suspense>,
    # so invalid slugs stream the not-found state with status 200 and noindex.
    @{ path = "/tomb/localhost"; status = 200; must = @('No grave at this address', 'content="noindex"') },
    @{ path = "/tomb/~not-base64!"; status = 200; must = @('No grave at this address', 'content="noindex"') }
  )
  foreach ($c in $checks) {
    try { $r = Invoke-WebRequest "http://localhost:$Port$($c.path)" -UseBasicParsing -TimeoutSec 60; $code = $r.StatusCode; $html = $r.Content }
    catch { $code = [int]$_.Exception.Response.StatusCode; $html = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() }
    $missing = $c.must | Where-Object { -not $html.Contains($_) }
    $ok = ($code -eq $c.status) -and -not $missing
    "{0}  {1,-22} status={2} {3}" -f $(if ($ok) { "PASS" } else { "FAIL" }), $c.path, $code, $(if ($missing) { "missing: " + ($missing -join ", ") } else { "" })
  }
}
finally {
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "$Port" -and $_.Name -match "node" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}

# Server-renders the UI routes on a local dev server and checks status codes and key markup.
# No Archive traffic: the tomb page fetches /api/lookup only in the browser.
param([int]$Port = 3112)

$p = Start-Process -FilePath "npx.cmd" -ArgumentList "next", "dev", "-p", "$Port" -PassThru -WindowStyle Hidden -RedirectStandardOutput "$env:TEMP\revenant-smoke.log" -RedirectStandardError "$env:TEMP\revenant-smoke.err"
try {
  for ($i = 0; $i -lt 90; $i++) { Start-Sleep -Milliseconds 1000; try { Invoke-WebRequest "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 10 | Out-Null; break } catch {} }
  $checks = @(
    @{ path = "/"; status = 200; must = @('role="search"', 'Website address', 'Find its grave', 'Skip to content', '<html lang="en"') },
    @{ path = "/tomb/geocities.com"; status = 200; must = @('geocities.com', 'aria-busy="true"') },
    # proxy.ts rewrites invalid slugs before rendering, so they get a real 404 (not PPR's streamed 200).
    @{ path = "/tomb/localhost"; status = 404; must = @('No grave at this address', 'noindex') },
    @{ path = "/tomb/~not-base64!"; status = 404; must = @('No grave at this address', 'noindex') },
    @{ path = "/no/such/page"; status = 404; must = @('No grave at this address') }
  )
  foreach ($c in $checks) {
    # PowerShell 7: -SkipHttpErrorCheck returns 4xx/5xx responses instead of throwing.
    $r = Invoke-WebRequest "http://localhost:$Port$($c.path)" -UseBasicParsing -TimeoutSec 60 -SkipHttpErrorCheck
    $code = [int]$r.StatusCode; $html = [string]$r.Content
    $missing = $c.must | Where-Object { -not $html.Contains($_) }
    $ok = ($code -eq $c.status) -and -not $missing
    "{0}  {1,-22} status={2} {3}" -f $(if ($ok) { "PASS" } else { "FAIL" }), $c.path, $code, $(if ($missing) { "missing: " + ($missing -join ", ") } else { "" })
  }
}
finally {
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "$Port" -and $_.Name -match "node" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}

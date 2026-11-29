# Wayback fixtures

| File | Source | Notes |
|---|---|---|
| `cdx-gap-years.json` | Hand-written in the real CDX JSON shape (`output=json`, first row = header) | 2004, 2005 ×3, 2008 ×2 (one `text/plain`). Gap years 2006–2007. Prime is 2005. |
| `cdx-header-only.json` | Hand-written | What CDX returns when a URL has no captures. |
| `cdx-malformed.json` | Hand-written | One valid row, then a short timestamp, a missing column, a numeric timestamp, a non-array, `null`, an extra column (kept) and an impossible month (dropped). |
| `cdx-reordered.json` | Hand-written | Columns in a different order, to prove parsing goes by the header. |

Real recordings made with the fetch MCP (`.kiro/steering/mcp-usage.md`) are added below with their request URL and date. Never re-fetch a fixture that already exists.

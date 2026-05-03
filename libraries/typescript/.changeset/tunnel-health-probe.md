---
"@mcp-use/cli": patch
"@mcp-use/inspector": patch
---

feat(tunnel): add reachability probe after tunnel URL is reported

After the bore tunnel URL appears in stdout, both `mcp-use dev --tunnel`
and the inspector now perform a one-shot HEAD probe against the public
URL with a 3-second timeout. Any HTTP response (1xx–5xx) counts as
reachable: bore proxies TCP, so even a 404 from the upstream local
server proves the tunnel path is live. Network-level failures
(`ECONNREFUSED`, abort, DNS, TLS) are the only deterministic
"not reachable" signal.

The probe is non-blocking — the existing URL-in-stdout readiness signal
still drives `resolve()`. On failure the CLI logs a warning; the
inspector additionally exposes the result via
`getTunnelStatus().reachable: boolean | null` for UI consumption (`null`
while in flight, then resolved to the probe result).

Refs #1322

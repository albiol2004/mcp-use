---
"@mcp-use/cli": patch
"@mcp-use/inspector": patch
---

perf(tunnel): boot dev tunnel directly via node, skipping `npx --yes`

`mcp-use dev --tunnel` and the inspector's "Start Tunnel" button were
spawning the bore tunnel via `npx --yes @mcp-use/tunnel <port>` on every
start. End-to-end measurement (real bore tunnel, time from spawn to URL
appearance, 3-run median): `npx --yes` adds ~3.5s of overhead per
invocation; on a fresh machine with no cached package that climbs to
~8s (full 13.7 MB fetch before bore even begins).

`@mcp-use/tunnel` is now a real dependency of both packages and
dispatched directly via `node <resolved tunnel.js>`. Same benchmark on
the new path: 1.0s median, a 70% reduction (-2.5s). First-install
users save ~8s.

If resolution fails (broken install, unusual workspace state) the code
falls back to the previous `npx --yes` invocation and logs a warning,
so the change is strictly non-regressive.

Closes #1322

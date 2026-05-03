/**
 * Tunnel reachability probe.
 *
 * Used by `mcp-use dev --tunnel` / `mcp-use start --tunnel` to verify that
 * the public bore tunnel URL is actually serving traffic, in addition to the
 * existing readiness signal (URL appearing in stdout).
 *
 * Lives in its own file so the test suite can import it without triggering
 * `program.parse()` in src/index.ts.
 */

export const TUNNEL_HEALTH_PROBE_TIMEOUT_MS = 3_000;

/**
 * Send one HEAD request to `url` with a hard timeout.
 *
 * Returns true if any HTTP response (1xx–5xx) comes back. Bore proxies TCP,
 * so any status code from the upstream local server proves the tunnel path
 * is live. Returns false on network errors, timeout, DNS failure, or TLS
 * handshake failure — those are the deterministic "not reachable" signals.
 */
export async function probeTunnelReachability(
  url: string,
  timeoutMs: number = TUNNEL_HEALTH_PROBE_TIMEOUT_MS
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, { method: "HEAD", signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

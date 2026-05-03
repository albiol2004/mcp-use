import { describe, it, expect } from "vitest";
import { createServer, type Server } from "node:http";
import { probeTunnelReachability } from "../src/utils/tunnel-health.js";

/**
 * Exercises the tunnel reachability probe (#1322 health check).
 *
 * Bore proxies TCP, so once the public edge has any path back to the local
 * server, *any* HTTP response — including 4xx/5xx — proves the tunnel is
 * live. Only network-level failures (ECONNREFUSED, abort, DNS, TLS) count
 * as "not reachable".
 */
describe("probeTunnelReachability", () => {
  it("returns true when the URL responds to HEAD with any HTTP status", async () => {
    const server = await new Promise<Server>((resolve) => {
      const s = createServer((_req, res) => {
        // Even 404 should count — bore proxies TCP, any HTTP response proves
        // the tunnel path is live.
        res.statusCode = 404;
        res.end();
      });
      s.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const port = (server.address() as { port: number }).port;
      const reachable = await probeTunnelReachability(
        `http://127.0.0.1:${port}`
      );
      expect(reachable).toBe(true);
    } finally {
      server.close();
    }
  });

  it("returns false when the URL refuses connections", async () => {
    // Bind+immediately-close to claim and release a port. Probing it after
    // close gives a deterministic ECONNREFUSED.
    const server = await new Promise<Server>((resolve) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (server.address() as { port: number }).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));

    const reachable = await probeTunnelReachability(
      `http://127.0.0.1:${port}`,
      2000
    );
    expect(reachable).toBe(false);
  });

  it("returns false when the probe times out", async () => {
    // Listen but never write a response — the request hangs until we abort.
    const server = await new Promise<Server>((resolve) => {
      const s = createServer(() => {
        /* hang forever */
      });
      s.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const port = (server.address() as { port: number }).port;
      const start = Date.now();
      const reachable = await probeTunnelReachability(
        `http://127.0.0.1:${port}`,
        300
      );
      const elapsed = Date.now() - start;
      expect(reachable).toBe(false);
      // Should abort within ~timeout, not hang for the default 3s.
      expect(elapsed).toBeLessThan(1500);
    } finally {
      server.closeAllConnections?.();
      server.close();
    }
  });
});

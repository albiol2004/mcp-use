import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

/**
 * Verifies the dev tunnel boot path works without `npx --yes`.
 *
 * Bug context: GitHub issue #1322 — first-time `--tunnel` startup was paying
 * an `npx --yes @mcp-use/tunnel` cold-start cost (full package fetch on
 * disk-cache miss, ~8s in measurement). The fix is to make `@mcp-use/tunnel`
 * a real dependency and dispatch its entry directly via `node`.
 *
 * These tests assert the load-bearing parts of that fix — that the package
 * resolves to a real entry file, and that `node <entry> --help` returns
 * quickly enough to exclude the cold-start path.
 */
describe("Tunnel resolution (#1322)", () => {
  const require = createRequire(import.meta.url);

  it("resolves @mcp-use/tunnel/tunnel.js as a real package entry", () => {
    const entry = require.resolve("@mcp-use/tunnel/tunnel.js");
    expect(entry).toMatch(/@mcp-use[\/\\]tunnel[\/\\]tunnel\.js$/);
  });

  it("runs the resolved entry directly under node without npx", async () => {
    const entry = require.resolve("@mcp-use/tunnel/tunnel.js");
    const start = Date.now();

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(process.execPath, [entry, "--help"], {
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      });

      let stdout = "";
      proc.stdout?.on("data", (d) => {
        stdout += d.toString();
      });
      proc.on("error", reject);
      proc.on("close", (code) => {
        try {
          expect(code).toBe(0);
          // Sanity-check the resolved binary is actually @mcp-use/tunnel,
          // not some unrelated script that happens to support --help.
          expect(stdout).toContain("mc-use Tunnel");
          resolve();
        } catch (err) {
          reject(err);
        }
      });

      setTimeout(() => {
        proc.kill();
        reject(new Error("Tunnel --help did not return within 5s"));
      }, 5000);
    });

    // Direct node dispatch should complete well under 1s on a warm cache.
    // npx --yes typically takes 1-8s. Use 2s as a generous ceiling — if this
    // ever fails, something has put us back on the slow path.
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(2000);
  });
});

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const TUNNEL_URL_REGEX = /https?:\/\/([a-z0-9-]+\.[a-z0-9.-]+)/i;
const SETUP_TIMEOUT_MS = 30_000;
const HEALTH_PROBE_TIMEOUT_MS = 3_000;

/**
 * Send one HEAD request to `url` with a hard timeout. Resolves to true if any
 * HTTP response (1xx–5xx) comes back — the tunnel is considered reachable as
 * long as bore is forwarding TCP. Resolves to false on network errors,
 * timeout, DNS failure, or TLS handshake failure.
 *
 * Why "any response counts": @mcp-use/tunnel uses bore (TCP forwarding). Once
 * bore is connected to the upstream local server, it proxies whatever the
 * local server returns — even a 404 / 405 / 500 proves the path is live.
 * Network-level failures are the only deterministic "not reachable" signal.
 */
export async function probeReachability(
  url: string,
  timeoutMs: number = HEALTH_PROBE_TIMEOUT_MS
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

// Resolve the bundled @mcp-use/tunnel entry so we can run it directly via
// `node`, skipping the ~1–8s `npx --yes` spawn/download cost on every start.
// Falls back to npx if resolution fails (e.g. broken install).
function resolveTunnelEntry(): string | null {
  try {
    const require = createRequire(import.meta.url);
    return require.resolve("@mcp-use/tunnel/tunnel.js");
  } catch {
    return null;
  }
}

interface TunnelState {
  url: string;
  subdomain: string;
  process: ChildProcess;
  // null = probe not yet completed; true/false = result of last HEAD probe.
  reachable: boolean | null;
}

let serverPort: number | null = null;
let activeTunnel: TunnelState | null = null;

export function setServerPort(port: number) {
  serverPort = port;
}

export function getTunnelStatus(): {
  url: string | null;
  subdomain: string | null;
} {
  if (!activeTunnel) {
    return { url: null, subdomain: null };
  }
  return { url: activeTunnel.url, subdomain: activeTunnel.subdomain };
}

function readSubdomainFromManifest(): string | undefined {
  const projectPath = process.env.MCP_USE_PROJECT_PATH || process.cwd();
  try {
    const raw = readFileSync(
      join(projectPath, "dist", "mcp-use.json"),
      "utf-8"
    );
    const manifest = JSON.parse(raw);
    return manifest?.tunnel?.subdomain || undefined;
  } catch {
    return undefined;
  }
}

export async function startTunnel(
  subdomain?: string
): Promise<{ url: string; subdomain: string }> {
  if (activeTunnel) {
    return { url: activeTunnel.url, subdomain: activeTunnel.subdomain };
  }

  if (!serverPort) {
    throw new Error("Server port not set. Cannot start tunnel.");
  }

  const resolvedSubdomain = subdomain ?? readSubdomainFromManifest();
  const port = serverPort;

  return new Promise((resolve, reject) => {
    console.log(`[Tunnel] Starting tunnel for port ${port}...`);

    const tunnelArgs = ["--yes", "@mcp-use/tunnel", String(port)];
    if (resolvedSubdomain) {
      tunnelArgs.push("--subdomain", resolvedSubdomain);
      console.log(`[Tunnel] Reusing subdomain: ${resolvedSubdomain}`);
    }
    const proc = spawn("npx", tunnelArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
    });

    let resolved = false;

    const setupTimeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        try {
          proc.kill("SIGTERM");
        } catch {
          /* ignore */
        }
        reject(new Error("Tunnel setup timed out after 30s"));
      }
    }, SETUP_TIMEOUT_MS);

    proc.stdout?.on("data", (data: Buffer) => {
      const text = data.toString();
      const isShutdownMessage =
        text.includes("Shutting down") || text.includes("🛑");
      if (!isShutdownMessage) {
        process.stdout.write(`[Tunnel] ${text}`);
      }

      const urlMatch = text.match(TUNNEL_URL_REGEX);
      if (urlMatch && !resolved) {
        const url = urlMatch[0];
        const fullDomain = urlMatch[1];
        const subdomainMatch = fullDomain.match(/^([a-z0-9-]+)\./i);
        const extractedSubdomain = subdomainMatch
          ? subdomainMatch[1]
          : fullDomain.split(".")[0];

        resolved = true;
        clearTimeout(setupTimeout);

        activeTunnel = {
          url,
          subdomain: extractedSubdomain,
          process: proc,
          reachable: null,
        };

        proc.on("exit", () => {
          if (activeTunnel?.process === proc) {
            console.log("[Tunnel] Process exited, clearing state");
            activeTunnel = null;
          }
        });

        console.log(`[Tunnel] Established: ${url}`);
        resolve({ url, subdomain: extractedSubdomain });
      }
    });

    proc.stderr?.on("data", (data: Buffer) => {
      const text = data.toString();
      if (
        !text.includes("INFO") &&
        !text.includes("bore_cli") &&
        !text.includes("Shutting down")
      ) {
        process.stderr.write(`[Tunnel] ${text}`);
      }
    });

    proc.on("error", (error) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(setupTimeout);
        reject(new Error(`Failed to start tunnel: ${error.message}`));
      }
    });

    proc.on("exit", (code) => {
      if (!resolved && code !== 0) {
        resolved = true;
        clearTimeout(setupTimeout);
        reject(new Error(`Tunnel process exited with code ${code}`));
      }
    });
  });
}

export function stopTunnel(): boolean {
  if (!activeTunnel) {
    return false;
  }

  try {
    activeTunnel.process.kill("SIGTERM");
  } catch {
    /* ignore */
  }

  activeTunnel = null;
  console.log("[Tunnel] Stopped");
  return true;
}

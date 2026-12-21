import http from "node:http";
import type { KeeperHealthResponse } from "@qms/core";

function isAllowedLocalOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1"
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function startHealthServer(
  host: string,
  port: number,
  getHealth: () => KeeperHealthResponse
): http.Server {
  const server = http.createServer((req, res) => {
    const allowedOrigin = isAllowedLocalOrigin(req.headers.origin);
    if (allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      const payload = JSON.stringify(getHealth());
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(payload);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "Not Found" }));
  });

  // A health-endpoint failure (e.g. EADDRINUSE) must not crash the keeper loop.
  server.on("error", (err) => {
    console.error(`[keeper] health endpoint failed on ${host}:${port}: ${(err as Error).message}`);
  });

  server.listen(port, host, () => {
    console.log(`[keeper] health endpoint listening on http://${host}:${port}/health`);
  });

  return server;
}

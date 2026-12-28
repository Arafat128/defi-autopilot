import crypto from "node:crypto";
import http from "node:http";
import type { KeeperHealthResponse, KeeperRunRecord } from "@qms/core";

export interface HealthServerOptions {
  triggerSecret?: string | null;
  onTrigger?: () => Promise<KeeperRunRecord[]>;
}

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

const ALLOWED_ORIGINS = new Set([
  "https://qms-recurring-dashboard.vercel.app",
  "https://qms-recurring-agent.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

const SECURITY_HEADERS = {
  "Content-Security-Policy": "frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

export function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

function applyCors(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(key, value);
  }
  if (!originAllowed(origin)) {
    sendJson(res, 403, { ok: false, error: "origin not allowed" });
    return false;
  }
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Keeper-Trigger-Secret");
  return true;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(body));
}

function secretMatches(provided: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function extractTriggerSecret(req: http.IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === "string") {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
  }
  const header = req.headers["x-keeper-trigger-secret"];
  if (typeof header === "string" && header.trim()) return header.trim();
  return null;
}

export function startHealthServer(
  host: string,
  port: number,
  getHealth: () => KeeperHealthResponse,
  options: HealthServerOptions = {}
): http.Server {
  const triggerSecret = options.triggerSecret?.trim() || null;

  const server = http.createServer((req, res) => {
    void handle(req, res).catch((err) => {
      console.error("[keeper] health endpoint request failed: " + (err as Error).message);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: "Internal error" });
      else res.end();
    });
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!applyCors(req, res)) return;

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

    if (req.method === "GET" && (pathname === "/health" || pathname === "/")) {
      sendJson(res, 200, getHealth());
      return;
    }

    if (req.method === "POST" && pathname === "/trigger") {
      if (!triggerSecret) {
        sendJson(res, 503, { ok: false, error: "Trigger secret not configured" });
        return;
      }
      const provided = extractTriggerSecret(req);
      if (!provided || !secretMatches(provided, triggerSecret)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const runs = options.onTrigger ? await options.onTrigger() : [];
      sendJson(res, 200, { ok: true, triggeredAt: new Date().toISOString(), runsCount: runs.length, runs });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not Found" });
  }

  // A health-endpoint failure (e.g. EADDRINUSE) must not crash the keeper loop.
  server.on("error", (err) => {
    console.error("[keeper] health endpoint failed on " + host + ":" + port + ": " + (err as Error).message);
  });

  server.listen(port, host, () => {
    console.log("[keeper] health endpoint listening on http://" + host + ":" + port + "/health");
  });

  return server;
}

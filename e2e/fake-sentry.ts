/**
 * F-005 plan D-4: a fake Sentry ingest server for the E2E tests. Both SDKs (server and browser)
 * send their envelopes here through a DSN like `http://public@127.0.0.1:3199/1`, so the tests
 * exercise the real path (SDK → beforeSend → network) without a Sentry account.
 *
 * - `POST /api/<project>/envelope/` stores the events of an envelope.
 * - `GET /events` returns every stored event; `GET /health` answers 200.
 * - An envelope that mentions `F-005-DOWN` gets a 500, to test that the shop survives a Sentry
 *   outage (spec: edge cases).
 *
 * Started by Playwright (`webServer`), run with `tsx e2e/fake-sentry.ts`.
 */
import { createServer, type IncomingMessage } from "node:http";
import { gunzipSync } from "node:zlib";

export const FAKE_SENTRY_PORT = Number(process.env.FAKE_SENTRY_PORT ?? 3199);

const events: unknown[] = [];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "*",
};

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks);
  return (request.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString("utf8");
}

/** Envelope: a header line, then pairs of item header and payload lines. */
function eventsOf(envelope: string): unknown[] {
  const lines = envelope.split("\n").filter(Boolean);
  const found: unknown[] = [];
  for (let index = 1; index + 1 < lines.length; index += 2) {
    const header = JSON.parse(lines[index]!) as { type?: string };
    if (header.type === "event") found.push(JSON.parse(lines[index + 1]!));
  }
  return found;
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS).end();
    } else if (request.method === "POST" && /^\/api\/\d+\/envelope\/?$/.test(url.pathname)) {
      const body = await bodyOf(request);
      if (body.includes("F-005-DOWN")) {
        response.writeHead(500, CORS).end();
        return;
      }
      events.push(...eventsOf(body));
      response.writeHead(200, { ...CORS, "content-type": "application/json" }).end("{}");
    } else if (url.pathname === "/events") {
      response.writeHead(200, { ...CORS, "content-type": "application/json" });
      response.end(JSON.stringify(events));
    } else if (url.pathname === "/health") {
      response.writeHead(200, CORS).end("ok");
    } else {
      response.writeHead(404, CORS).end();
    }
  })().catch(() => response.writeHead(500, CORS).end());
});

server.listen(FAKE_SENTRY_PORT, "127.0.0.1");

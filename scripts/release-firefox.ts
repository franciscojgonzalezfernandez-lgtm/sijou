/**
 * F-071 CA-4: the shop in the Firefox customers have, with the seasonal animation on. Playwright
 * drives its own build of Firefox, whose tabs crash on that animation (plan D-3), so its E2E tests
 * run without motion; this makes sure the released browser copes with it.
 *
 * Opens each page several times through geckodriver, checks that the animation runs and the tab
 * survives it, and follows a link. Needs `firefox` and `geckodriver` in PATH and the shop running.
 *
 *   BASE_URL=http://localhost:3100 tsx scripts/release-firefox.ts
 */
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const DRIVER = "http://127.0.0.1:4455";
const PATHS = [
  "/en",
  "/de/kontakt",
  "/es/cuidado-facial",
  "/es/productos/crema-facial-de-lavanda",
  "/en/products",
];
const ROUNDS = 4;

async function webdriver<T>(method: "GET" | "POST" | "DELETE", path: string, body?: object) {
  const response = await fetch(DRIVER + path, {
    method,
    ...(body && {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const { value } = (await response.json()) as { value: T };
  if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(value).slice(0, 300)}`);
  return value;
}

interface Session {
  sessionId: string;
  capabilities: { browserVersion: string };
}

async function main() {
  const driver = spawn("geckodriver", ["--port", "4455"], { stdio: "ignore" });
  let session = "";
  try {
    for (let i = 0; i < 50; i += 1) {
      const up = await fetch(`${DRIVER}/status`).then(
        (r) => r.ok,
        () => false,
      );
      if (up) break;
      await sleep(200);
    }
    const created = await webdriver<Session>("POST", "/session", {
      capabilities: {
        alwaysMatch: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"] } },
      },
    });
    session = `/session/${created.sessionId}`;
    const run = <T>(script: string) =>
      webdriver<T>("POST", `${session}/execute/sync`, { script, args: [] });

    for (const path of PATHS) {
      for (let round = 0; round < ROUNDS; round += 1) {
        await webdriver("POST", `${session}/url`, { url: BASE + path });
        // The animation starts once the page is idle.
        let state: string | null = null;
        for (let i = 0; i < 50 && state !== "running"; i += 1) {
          await sleep(200);
          state = await run(
            "return document.querySelector('canvas[data-state]')?.dataset.state ?? null",
          );
        }
        if (state !== "running") throw new Error(`${path}: the animation is ${state ?? "missing"}`);
        await sleep(1000);
        const title = await run<string>("return document.querySelector('h1')?.textContent ?? ''");
        if (!title) throw new Error(`${path}: no heading`);
      }
      console.log(`${path}: ${ROUNDS} times, animation running`);
    }

    await webdriver("POST", `${session}/url`, { url: `${BASE}/de` });
    await sleep(1500);
    await run("document.querySelector('nav a[href=\"/de/produkte\"]').click()");
    await sleep(2500);
    const path = await run<string>("return location.pathname");
    if (path !== "/de/produkte") throw new Error(`the menu link led to ${path}`);
    console.log(`Firefox ${created.capabilities.browserVersion}: no crashes`);
  } finally {
    if (session) await webdriver("DELETE", session).catch(() => {});
    driver.kill();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

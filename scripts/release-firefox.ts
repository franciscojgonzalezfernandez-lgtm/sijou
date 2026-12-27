/**
 * F-071 CA-4: the shop in the Firefox customers have, with the seasonal animation on. Playwright
 * drives its own build of Firefox, whose tabs crash in the shop (plan D-3), so this speaks to the
 * released browser through geckodriver.
 *
 * Opens each kind of page several times, checks that the animation runs and the tab survives it,
 * and then shops: menu, search, product, cart, contact form and language. Needs `firefox` and
 * `geckodriver` in PATH, and the shop running with the demo data (`pnpm demo`).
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

    const open = (path: string) => webdriver("POST", `${session}/url`, { url: BASE + path });
    const until = async (what: string, script: string) => {
      for (let i = 0; i < 40; i += 1) {
        // While the browser changes page, a script has nowhere to run.
        if (await run<boolean>(`return Boolean(${script})`).catch(() => false)) return;
        await sleep(250);
      }
      throw new Error(
        `${what}: not after 10 seconds, at ${await run<string>("return location.href")}`,
      );
    };
    /** The first visible element, scrolled to and used as a person would (click, keys). */
    const find = async (css: string, text = "") => {
      const script = `return [...document.querySelectorAll(${JSON.stringify(css)})].find((e) =>
        e.checkVisibility() && e.textContent.includes(${JSON.stringify(text)}))`;
      await until(`${css} ${text}`, `(() => { ${script} })()`);
      return `${session}/element/${Object.values(await run<Record<string, string>>(script))[0]}`;
    };
    const click = async (css: string, text?: string) =>
      webdriver("POST", `${await find(css, text)}/click`, {});
    const type = async (css: string, text: string) => {
      const element = await find(css);
      await webdriver("POST", `${element}/clear`, {});
      await webdriver("POST", `${element}/value`, { text });
    };

    await open("/de");
    await click('nav a[href="/de/produkte"]');
    await until("the menu link", "location.pathname === '/de/produkte'");
    console.log("menu: done");

    await open("/en/search");
    await type("main input[type=search]", "lavender\uE007");
    await until("the search", "location.search.includes('lavender')");
    await click('main a[href="/en/products/demo-lavender-cream"]');
    await until("the result", "location.pathname === '/en/products/demo-lavender-cream'");
    console.log("search: done");

    await type("main input[type=number]", "2");
    await click("main button", "Add to cart");
    await until(
      "the count",
      "document.querySelector('header a[href=\"/en/cart\"]').textContent.includes('2')",
    );
    await open("/en/cart");
    await until("the line", "document.querySelector('main a[href^=\"/en/products/\"]')");
    console.log("cart: done");

    await open("/en/contact");
    await sleep(4000); // The form takes anything faster for a bot.
    await click("main button", "Send message");
    await until("the errors", "document.activeElement?.getAttribute('aria-invalid') === 'true'");
    console.log("contact form: done");

    await click('footer a[href="/es/contacto"]');
    await until("the language", "document.documentElement.lang === 'es'");
    console.log("language: done");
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

import { defineConfig, devices } from "@playwright/test";

// Local runs read the seeded test admin from .env.local (CI passes it as secrets).
if (!process.env.CI) {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // No .env.local: admin specs skip themselves.
  }
}

const PORT = Number(process.env.PORT ?? 3100);
const baseURL = process.env.BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/admin-session.ts",
  // Removes what the specs created, so the shared preview database does not grow (ADR-15).
  globalTeardown: "./e2e/cleanup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    // Against Vercel previews: pass deployment protection and hide the Vercel toolbar.
    extraHTTPHeaders: process.env.VERCEL_AUTOMATION_BYPASS_SECRET
      ? {
          "x-vercel-protection-bypass": process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
          "x-vercel-skip-toolbar": "1",
        }
      : {},
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "mobile-chrome", use: { ...devices["Pixel 7"] } },
    { name: "mobile-safari", use: { ...devices["iPhone 14"] } },
    { name: "desktop-chrome", use: { ...devices["Desktop Chrome"] } },
    // F-071 D-3: the weekly run of the shop on the other desktop engines (browsers.yml), off by
    // default so neither a pull request nor a local run pays for it.
    ...(process.env.E2E_BROWSERS === "extra"
      ? [
          {
            // Every tab of Playwright's Firefox 159 dies (signal 11) with the seasonal animation on
            // and none without it, so here the shop runs without motion, and the tests about motion
            // stay in the other browsers. scripts/release-firefox.ts checks the animation in the
            // released Firefox.
            name: "desktop-firefox",
            use: {
              ...devices["Desktop Firefox"],
              contextOptions: {
                reducedMotion: process.env.CRASH_MOTION
                  ? ("no-preference" as const)
                  : ("reduce" as const),
              },
              // TEMPORARY, for the crash experiment.
              launchOptions: {
                firefoxUserPrefs: JSON.parse(process.env.CRASH_PREFS ?? "{}") as Record<
                  string,
                  boolean
                >,
              },
            },
            testIgnore: /(breeze|season)\.spec\.ts/,
            grepInvert: /the banner rotates/,
          },
          { name: "desktop-safari", use: { ...devices["Desktop Safari"] } },
        ]
      : []),
  ],
  // Without BASE_URL we serve a production build locally (F-001 temporary deviation until F-002).
  webServer: process.env.BASE_URL
    ? undefined
    : [
        {
          command: `pnpm start --port ${PORT}`,
          url: baseURL,
          reuseExistingServer: false,
          timeout: 120_000,
        },
        // F-005 plan D-4: the fake Sentry the build's SENTRY_DSN points at (e2e/fake-sentry.ts).
        ...(process.env.OBSERVABILITY_TEST === "on"
          ? [
              {
                command: "pnpm exec tsx e2e/fake-sentry.ts",
                url: `http://127.0.0.1:${process.env.FAKE_SENTRY_PORT ?? 3199}/health`,
                reuseExistingServer: false,
                timeout: 30_000,
              },
            ]
          : []),
      ],
});

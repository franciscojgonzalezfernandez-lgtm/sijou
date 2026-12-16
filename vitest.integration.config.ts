import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Tests against a migrated Postgres (F-013 plan D-5). Needs DATABASE_URL. */
export default defineConfig({
  resolve: {
    alias: {
      "@payload-config": fileURLToPath(new URL("./src/payload.config.ts", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // next-intl imports `next/navigation` without an extension, which only a bundler resolves.
    // Better Auth's Next.js plugin imports `next/headers.js`: inlined, the tests' mock reaches it.
    server: { deps: { inline: ["next-intl", "better-auth"] } },
    include: ["src/**/*.integration.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    // F-024: the home page and the announcement bar are single rows that the demo and the home
    // tests both write; files run one after another so they never race.
    fileParallelism: false,
  },
});

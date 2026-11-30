/**
 * F-002 CA-2: runs a command while holding a Postgres advisory lock on DATABASE_URL, so builds
 * that share a database (every preview uses the `preview` branch) migrate and seed one at a time.
 * Usage: `tsx scripts/db-lock.ts <command> [args…]`.
 */
import { spawn } from "node:child_process";

import { Client } from "pg";

import { withExplicitSslMode } from "../src/db-url";

/** Advisory lock key for database setup during builds. */
const BUILD_LOCK = 2002;

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Usage: tsx scripts/db-lock.ts <command> [args…]");

const client = new Client({
  connectionString: withExplicitSslMode(process.env.DATABASE_URL ?? ""),
});
await client.connect();
console.log("Waiting for the database setup lock…");
await client.query("SELECT pg_advisory_lock($1)", [BUILD_LOCK]);

const code = await new Promise<number>((resolve) => {
  spawn(command, args, { stdio: "inherit" }).on("exit", (status) => resolve(status ?? 1));
});

await client.query("SELECT pg_advisory_unlock($1)", [BUILD_LOCK]);
await client.end();
process.exit(code);

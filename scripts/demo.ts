/**
 * F-008: loads the demo catalogue (`pnpm demo`) or removes it (`pnpm demo --remove`).
 * Loading needs DEMO_DATA=on (D-2), so a missing variable never puts demo data anywhere.
 */
import { getPayload } from "payload";
import type { Pool } from "pg";

import { demoCatalog } from "../src/domain/demo/catalog";
import { catalogErrors, missingStates } from "../src/domain/demo/coverage";
import { removeDemo, seedDemo } from "../src/lib/demo";
import config from "../src/payload.config";

const remove = process.argv.includes("--remove");
/** Advisory lock key for the demo writer (F-008). */
const DEMO_LOCK = 8008;

if (!remove && process.env.DEMO_DATA !== "on") {
  throw new Error("Refusing to load demo data: DEMO_DATA is not 'on'.");
}

const problems = [...catalogErrors(demoCatalog), ...missingStates(demoCatalog)];
if (!remove && problems.length > 0) {
  throw new Error(`The demo catalogue is incomplete: ${problems.join(", ")}`);
}

const payload = await getPayload({ config });

// Two deployments of the same branch can build at once against the same database (a push and
// a branch update). One session-level advisory lock on a dedicated connection makes them take
// turns; the second then finds everything in place and changes nothing.
const lock = await (payload.db as unknown as { pool: Pool }).pool.connect();
await lock.query("SELECT pg_advisory_lock($1)", [DEMO_LOCK]);

if (remove) {
  const report = await removeDemo(payload);
  payload.logger.info(
    `Demo removed: ${report.deleted.length} deleted, ${report.archived.length} archived, ${report.hidden.length} hidden`,
  );
} else {
  const report = await seedDemo(payload, demoCatalog);
  payload.logger.info(
    `Demo ready: ${report.created.length} created, ${report.updated.length} restored, ${report.stock} stock changes`,
  );
  for (const line of report.updated) payload.logger.info(`Demo restored ${line}`);
}

await lock.query("SELECT pg_advisory_unlock($1)", [DEMO_LOCK]);
lock.release();
process.exit(0);

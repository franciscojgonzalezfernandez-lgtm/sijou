/**
 * F-008: loads the demo catalogue (`pnpm demo`) or removes it (`pnpm demo --remove`).
 * Loading needs DEMO_DATA=on (D-2), so a missing variable never puts demo data anywhere.
 */
import { getPayload } from "payload";

import { demoCatalog } from "../src/domain/demo/catalog";
import { catalogErrors, missingStates } from "../src/domain/demo/coverage";
import { removeDemo, seedDemo } from "../src/lib/demo";
import config from "../src/payload.config";

const remove = process.argv.includes("--remove");

if (!remove && process.env.DEMO_DATA !== "on") {
  throw new Error("Refusing to load demo data: DEMO_DATA is not 'on'.");
}

const problems = [...catalogErrors(demoCatalog), ...missingStates(demoCatalog)];
if (!remove && problems.length > 0) {
  throw new Error(`The demo catalogue is incomplete: ${problems.join(", ")}`);
}

const payload = await getPayload({ config });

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

process.exit(0);

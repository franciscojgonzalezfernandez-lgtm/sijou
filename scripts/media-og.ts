/**
 * F-025 D-6: gives photos uploaded before F-025 their 1200×630 `og` size (`pnpm media:og`).
 * Idempotent: photos that already have it are skipped. Each one is uploaded again over itself,
 * so Payload regenerates every size from the original.
 */
import { getPayload } from "payload";

import { OG_SIZE_NAME } from "../src/domain/products/images";
import config from "../src/payload.config";

const payload = await getPayload({ config });
const site = process.env.NEXT_PUBLIC_SITE_URL;
const { docs } = await payload.find({
  collection: "media",
  depth: 0,
  pagination: false,
  where: { [`sizes.${OG_SIZE_NAME}.url`]: { exists: false } },
});

let done = 0;
for (const doc of docs) {
  if (!doc.url || !doc.filename || !doc.mimeType?.startsWith("image/")) continue;
  const response = await fetch(new URL(doc.url, site));
  if (!response.ok) {
    payload.logger.warn(`Skipped media ${doc.id}: ${response.status} fetching the original`);
    continue;
  }
  const data = Buffer.from(await response.arrayBuffer());
  await payload.update({
    collection: "media",
    id: doc.id,
    data: {},
    file: { data, mimetype: doc.mimeType, name: doc.filename, size: data.length },
    overwriteExistingFiles: true,
  });
  done += 1;
}

payload.logger.info(`Open Graph size added to ${done} of ${docs.length} photos without it`);
process.exit(0);

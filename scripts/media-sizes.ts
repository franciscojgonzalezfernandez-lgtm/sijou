/**
 * Gives photos uploaded before a size existed that size (`pnpm media:sizes`): the 1200×630 `og`
 * crop (F-025 D-6) and the square `email` JPEG of the order emails (F-041 D-10). Idempotent:
 * photos that already have both are skipped. Each one is uploaded again over itself, so Payload
 * regenerates every size from the original.
 */
import { getPayload } from "payload";

import { EMAIL_SIZE_NAME, OG_SIZE_NAME } from "../src/domain/products/images";
import config from "../src/payload.config";

const payload = await getPayload({ config });
const site = process.env.NEXT_PUBLIC_SITE_URL;
const { docs } = await payload.find({
  collection: "media",
  depth: 0,
  pagination: false,
  where: {
    or: [OG_SIZE_NAME, EMAIL_SIZE_NAME].map((size) => ({
      [`sizes.${size}.url`]: { exists: false },
    })),
  },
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

payload.logger.info(`Missing sizes added to ${done} of ${docs.length} photos without them`);
process.exit(0);

import { revalidateTag } from "next/cache";
import { after } from "next/server";

/**
 * How long a shop page may take to render and still be caught by the second expiry. Well under
 * the shortest `maxDuration` of the routes that write (30 s, the Stripe webhook).
 */
export const SETTLE_MS = 10_000;

/**
 * Expires a storefront cache tag after an admin write, a no-op outside Next.js (scripts,
 * integration tests).
 *
 * Next applies the first expiry when the request ends, once the write is committed. That is not
 * enough: Next dates a rendered page when it finishes, not when it read its data. A visit that
 * read the old rows before the commit and finishes after the expiry stores an old page that looks
 * new, and it stays until the next save (a published page missing from the footer, F-071). So the
 * tag is expired again when those visits are over. It runs after the response: the admin does not
 * wait for it.
 */
export function expireTag(tag: string): void {
  try {
    revalidateTag(tag, { expire: 0 });
  } catch {
    return; // Not running inside Next.js: nothing cached to expire.
  }
  try {
    after(async () => {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      revalidateTag(tag, { expire: 0 });
    });
  } catch {
    // Outside a request (an after-callback, a build step): the first expiry is all there is.
  }
}

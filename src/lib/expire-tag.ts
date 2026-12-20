import { revalidateTag } from "next/cache";
import { after } from "next/server";

/**
 * Expires a storefront cache tag after an admin write, a no-op outside Next.js (scripts,
 * integration tests).
 *
 * Payload runs `afterChange` hooks before it commits the write's transaction. Expiring only there
 * leaves a gap: a shop request arriving before the commit refills the cache with the old rows,
 * and that entry then looks newer than the expiry and stays until the next save (a published page
 * missing from the footer). So the tag is expired at once, for the common case, and once more
 * after the response, when the transaction is committed.
 */
export function expireTag(tag: string): void {
  try {
    revalidateTag(tag, { expire: 0 });
  } catch {
    return; // Not running inside Next.js: nothing cached to expire.
  }
  try {
    after(() => revalidateTag(tag, { expire: 0 }));
  } catch {
    // Outside a request (an after-callback, a build step): the first expiry is all there is.
  }
}
